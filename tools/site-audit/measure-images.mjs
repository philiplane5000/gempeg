// Usage: node tools/site-audit/measure-images.mjs <out.json> <url> [<url> ...]
//   ONLY=lh-mobile,lh-desktop   limit the viewports (names below)
//   CHROME_PATH=/path/to/chrome  if Chrome isn't in /Applications (macOS default)
//
// Launches the locally installed Chrome headless with a throwaway profile, loads each URL at several
// viewports, scrolls to the bottom so lazy images load, and records each image's rendered box (CSS px),
// natural size (file px), object-fit and download size. Summarize the output with analyze.mjs.
// No dependencies: it speaks the Chrome DevTools Protocol over Node's built-in WebSocket.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [outFile, ...urls] = process.argv.slice(2);
if (!outFile || urls.length === 0) {
  console.error('usage: node tools/site-audit/measure-images.mjs <out.json> <url...>');
  process.exit(2);
}

const ALL_VIEWPORTS = [
  { name: 'lh-mobile', width: 412, height: 823, dpr: 1.75, mobile: true },
  { name: 'phone-3x', width: 393, height: 852, dpr: 3, mobile: true },
  { name: 'tablet-2x', width: 820, height: 1180, dpr: 2, mobile: true },
  { name: 'lh-desktop', width: 1350, height: 940, dpr: 1, mobile: false },
  { name: 'laptop-2x', width: 1440, height: 900, dpr: 2, mobile: false },
  { name: 'desktop-fhd', width: 1920, height: 1080, dpr: 1, mobile: false },
];

const VIEWPORTS = process.env.ONLY
  ? ALL_VIEWPORTS.filter((v) => process.env.ONLY.split(',').includes(v.name))
  : ALL_VIEWPORTS;

const COLLECT = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const lcp = await new Promise((res) => {
    let last = null;
    try {
      new PerformanceObserver((l) => { const e = l.getEntries(); last = e[e.length - 1]; })
        .observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {}
    setTimeout(() => res(last ? { url: last.url || null, size: last.size, startTime: Math.round(last.startTime), tag: last.element ? last.element.tagName : null } : null), 500);
  });
  const H = () => document.documentElement.scrollHeight;
  for (let y = 0, i = 0; y < H() && i < 80; i++) { y += Math.round(innerHeight * 0.75); scrollTo(0, y); await sleep(200); }
  await sleep(800);
  await Promise.all([...document.images].map((img) => img.complete ? null : new Promise((r) => {
    img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); setTimeout(r, 6000);
  })));
  scrollTo(0, 0); await sleep(300);
  const ctx = (el) => {
    const parts = [];
    for (let n = el.parentElement, i = 0; n && i < 8; i++, n = n.parentElement) {
      const c = typeof n.className === 'string' ? n.className.split(/\\s+/).filter((x) => /hero|carousel|card|banner|teaser|tile|grid|ymal|feature|footer|header|article|listing|media|gallery|swiper|slide/i.test(x)).slice(0, 2).join('.') : '';
      if (c) parts.push(c);
    }
    return parts.slice(0, 2).join(' < ');
  };
  const rows = [];
  for (const img of document.images) {
    const r = img.getBoundingClientRect(); const cs = getComputedStyle(img);
    rows.push({ type: 'img', src: img.currentSrc || img.src, natural: [img.naturalWidth, img.naturalHeight],
      box: [Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10], top: Math.round(r.top + scrollY),
      objectFit: cs.objectFit, hidden: cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0 || r.height === 0,
      loading: img.getAttribute('loading'), fetchPriority: img.getAttribute('fetchpriority'),
      hasSrcset: img.hasAttribute('srcset'), sizesAttr: img.getAttribute('sizes'), inPicture: img.parentElement?.tagName === 'PICTURE',
      alt: (img.alt || '').slice(0, 50), ctx: ctx(img) });
  }
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el); const bg = cs.backgroundImage;
    if (bg && bg !== 'none' && bg.includes('url(')) {
      const r = el.getBoundingClientRect(); const m = bg.match(/url\\(["']?([^"')]+)["']?\\)/);
      const src = m ? new URL(m[1], location.href).href : bg.slice(0, 120);
      const natural = await new Promise((res) => { const i = new Image(); i.onload = () => res([i.naturalWidth, i.naturalHeight]); i.onerror = () => res([0, 0]); i.src = src; setTimeout(() => res([0, 0]), 6000); });
      rows.push({ type: 'css-bg', src, natural, box: [Math.round(r.width), Math.round(r.height)], top: Math.round(r.top + scrollY), bgSize: cs.backgroundSize, ctx: ctx(el) });
    }
  }
  const resources = performance.getEntriesByType('resource')
    .filter((e) => e.initiatorType === 'img' || /\\.(jpe?g|png|webp|avif|gif|svg)(\\?|$)/i.test(e.name))
    .map((e) => ({ url: e.name, initiator: e.initiatorType, encoded: e.encodedBodySize, transfer: e.transferSize, contentType: e.contentType || null }));
  return { url: location.href, viewport: [innerWidth, innerHeight, devicePixelRatio], pageHeight: H(), lcp, rows, resources };
})()`;

const profile = mkdtempSync(join(dirname(outFile), 'chrome-profile-'));
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--hide-scrollbars',
    '--mute-audio',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);

const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) resolve(m[1]);
  });
  chrome.on('exit', (c) => reject(new Error(`chrome exited ${c}`)));
  setTimeout(() => reject(new Error('timed out waiting for DevTools')), 20000);
});

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let nextId = 0;
const pending = new Map();
const listeners = new Set();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  } else for (const l of listeners) l(msg);
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
const waitFor = (method, sessionId, timeout = 60000) =>
  new Promise((resolve, reject) => {
    const fn = (msg) => {
      if (msg.method === method && msg.sessionId === sessionId) {
        clearTimeout(t);
        listeners.delete(fn);
        resolve(msg.params);
      }
    };
    const t = setTimeout(() => {
      listeners.delete(fn);
      reject(new Error(`timeout waiting for ${method}`));
    }, timeout);
    listeners.add(fn);
  });

const { product } = await send('Browser.getVersion');
const version = product.split('/')[1];
const UA_DESKTOP = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
const UA_MOBILE = `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36`;

const results = [];
try {
  for (const url of urls) {
    for (const vp of VIEWPORTS) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      try {
        await send('Page.enable', {}, sessionId);
        await send('Network.enable', {}, sessionId);
        await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
        await send(
          'Emulation.setDeviceMetricsOverride',
          { width: vp.width, height: vp.height, deviceScaleFactor: vp.dpr, mobile: vp.mobile },
          sessionId,
        );
        await send(
          'Emulation.setTouchEmulationEnabled',
          vp.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
          sessionId,
        );
        await send('Emulation.setUserAgentOverride', { userAgent: vp.mobile ? UA_MOBILE : UA_DESKTOP }, sessionId);
        const loaded = waitFor('Page.loadEventFired', sessionId);
        await send('Page.navigate', { url }, sessionId);
        await loaded;
        await new Promise((r) => setTimeout(r, 2000)); // let client components hydrate
        const { result, exceptionDetails } = await send(
          'Runtime.evaluate',
          { expression: COLLECT, awaitPromise: true, returnByValue: true },
          sessionId,
        );
        if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails).slice(0, 500));
        results.push({ ...result.value, actual: result.value.viewport, page: url, viewport: vp });
        console.error(`ok  ${vp.name.padEnd(12)} ${url}  images=${result.value.rows.length}`);
      } catch (err) {
        results.push({ page: url, viewport: vp, error: String(err) });
        console.error(`ERR ${vp.name.padEnd(12)} ${url}  ${err}`);
      } finally {
        await send('Target.closeTarget', { targetId }).catch(() => {});
      }
    }
  }
} finally {
  writeFileSync(outFile, JSON.stringify(results, null, 1));
  await send('Browser.close').catch(() => {});
  ws.close();
  setTimeout(() => {
    if (chrome.exitCode === null) chrome.kill();
    rmSync(profile, { recursive: true, force: true });
  }, 1500);
}
