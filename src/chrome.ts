// Loads pages in the locally installed Chrome, headless, and reports each image it draws. No
// dependencies: it speaks the Chrome DevTools Protocol over Node's built-in WebSocket (DECISIONS.md D14).
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Sighting } from './discover.ts';

/** Lighthouse's emulated devices, so needed widths match what its "Improve image delivery" check uses. */
export const VIEWPORTS = {
  mobile: { width: 412, height: 823, dpr: 1.75, mobile: true },
  desktop: { width: 1350, height: 940, dpr: 1, mobile: false },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;
export const VIEWPORT_NAMES = Object.keys(VIEWPORTS) as ViewportName[];

const CANDIDATES: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ],
};

/** `CHROME_PATH` if set, else the usual install location for this platform, else undefined. */
export function findChrome(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.CHROME_PATH) return env.CHROME_PATH;
  return (CANDIDATES[process.platform] ?? []).find((path) => existsSync(path));
}

export interface RenderOptions {
  chromePath: string;
  viewports: readonly ViewportName[];
  /** For each page and viewport, before it loads. */
  onStep?: (message: string) => void;
  /** How long to wait for a page's load event. Default 45 s. */
  timeoutMs?: number;
  /** Time after load for client-side code to add images. Default 2 s. */
  settleMs?: number;
}

export interface Rendered {
  /** Where the page ended up after redirects. */
  url: string;
  sightings: Sighting[];
}

/**
 * Runs in the page: scrolls to the bottom so lazy images load, waits for them, then lists every loaded
 * `<img>` (its `currentSrc`) and every CSS background image drawn on screen, with rendered boxes.
 */
const COLLECT = String.raw`(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const height = () => document.documentElement.scrollHeight;
  for (let y = 0, i = 0; y < height() && i < 80; i++) { y += Math.round(innerHeight * 0.75); scrollTo(0, y); await sleep(150); }
  await sleep(800);
  await Promise.all([...document.images].map((img) => img.complete ? null : new Promise((r) => {
    img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); setTimeout(r, 6000);
  })));
  scrollTo(0, 0); await sleep(300);
  const shown = (style, rect) => style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  const rows = [];
  for (const img of document.images) {
    const url = img.currentSrc || img.src;
    if (!url || img.naturalWidth === 0) continue;
    const rect = img.getBoundingClientRect(); const style = getComputedStyle(img);
    rows.push({ url, kind: 'img', box: shown(style, rect) ? { width: rect.width, height: rect.height } : null,
      fit: style.objectFit, responsive: img.hasAttribute('srcset') || img.parentElement?.tagName === 'PICTURE' });
  }
  for (const el of document.querySelectorAll('*')) {
    const style = getComputedStyle(el);
    if (!style.backgroundImage.includes('url(')) continue;
    const rect = el.getBoundingClientRect();
    if (!shown(style, rect)) continue;
    for (const m of style.backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
      rows.push({ url: new URL(m[1], location.href).href, kind: 'background', box: { width: rect.width, height: rect.height },
        fit: style.backgroundSize, responsive: false });
    }
  }
  return { url: location.href, rows };
})()`;

interface Row {
  url: string;
  kind: 'img' | 'background';
  box: { width: number; height: number } | null;
  fit: string;
  responsive: boolean;
}

/** Loads each page at each viewport in a fresh headless Chrome, and returns what it drew. */
export async function renderPages(pages: string[], options: RenderOptions): Promise<Rendered[]> {
  const browser = await Browser.launch(options.chromePath);
  try {
    const results: Rendered[] = [];
    for (const page of pages) {
      const sightings: Sighting[] = [];
      let finalUrl = page;
      for (const name of options.viewports) {
        options.onStep?.(`Loading ${page} (${name})`);
        const { url, rows } = await browser.collect(page, VIEWPORTS[name], options);
        finalUrl = url;
        for (const row of rows) {
          if (!/^https?:/i.test(row.url)) continue; // data: and blob: images aren't files to optimize
          sightings.push({
            url: row.url.replace(/#.*$/, ''),
            kind: row.kind,
            page,
            viewport: name,
            dpr: VIEWPORTS[name].dpr,
            box: row.box ?? undefined,
            fit: row.fit,
            responsive: row.responsive,
          });
        }
      }
      results.push({ url: finalUrl, sightings });
    }
    return results;
  } finally {
    await browser.close();
  }
}

type Viewport = (typeof VIEWPORTS)[ViewportName];

/** A headless Chrome with a throwaway profile, driven over one DevTools WebSocket. */
class Browser {
  #nextId = 0;
  readonly #pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  readonly #listeners = new Set<(message: { method?: string; sessionId?: string }) => void>();
  readonly #chrome: ChildProcess;
  readonly #socket: WebSocket;
  readonly #profile: string;
  /** Chrome's version, for a user agent that matches the emulated device. */
  #version = '';

  private constructor(chrome: ChildProcess, socket: WebSocket, profile: string) {
    this.#chrome = chrome;
    this.#socket = socket;
    this.#profile = profile;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      const waiting = typeof message.id === 'number' ? this.#pending.get(message.id) : undefined;
      if (waiting !== undefined) {
        this.#pending.delete(message.id);
        if (message.error)
          waiting.reject(new Error(`Chrome: ${message.error.message ?? JSON.stringify(message.error)}`));
        else waiting.resolve(message.result);
      } else {
        for (const listener of this.#listeners) listener(message);
      }
    });
  }

  static async launch(chromePath: string): Promise<Browser> {
    const profile = await mkdtemp(join(tmpdir(), 'gempeg-chrome-'));
    const chrome = spawn(
      chromePath,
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
    try {
      const endpoint = await new Promise<string>((resolve, reject) => {
        let output = '';
        const timer = setTimeout(() => reject(new Error("Chrome didn't start within 20 s.")), 20_000);
        chrome.stderr?.on('data', (data) => {
          output += String(data);
          const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
          if (match?.[1]) {
            clearTimeout(timer);
            resolve(match[1]);
          }
        });
        chrome.on('error', (error) => {
          clearTimeout(timer);
          reject(
            new Error(`Can't start Chrome at ${chromePath}: ${error.message}. Set CHROME_PATH, or leave out --render.`),
          );
        });
        chrome.on('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`Chrome exited (code ${code}) before it was ready.`));
        });
      });
      const socket = new WebSocket(endpoint);
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', () => reject(new Error("Can't connect to Chrome.")), { once: true });
      });
      const browser = new Browser(chrome, socket, profile);
      const { product } = (await browser.#send('Browser.getVersion')) as { product: string };
      browser.#version = product.split('/')[1] ?? '';
      return browser;
    } catch (error) {
      chrome.kill();
      await rm(profile, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  async collect(
    url: string,
    viewport: Viewport,
    { timeoutMs = 45_000, settleMs = 2_000 }: Pick<RenderOptions, 'timeoutMs' | 'settleMs'>,
  ): Promise<{ url: string; rows: Row[] }> {
    const { targetId } = (await this.#send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
    const { sessionId } = (await this.#send('Target.attachToTarget', { targetId, flatten: true })) as {
      sessionId: string;
    };
    try {
      const send = (method: string, params: object = {}) => this.#send(method, params, sessionId);
      await send('Page.enable');
      await send('Network.enable');
      await send('Network.setCacheDisabled', { cacheDisabled: true });
      await send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: viewport.dpr,
        mobile: viewport.mobile,
      });
      await send(
        'Emulation.setTouchEmulationEnabled',
        viewport.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
      );
      await send('Emulation.setUserAgentOverride', { userAgent: this.#userAgent(viewport.mobile) });
      const loaded = this.#waitFor('Page.loadEventFired', sessionId, timeoutMs);
      const navigation = (await send('Page.navigate', { url })) as { errorText?: string };
      if (navigation.errorText) throw new Error(`${url}: Chrome couldn't load it (${navigation.errorText}).`);
      await loaded;
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      const { result, exceptionDetails } = (await send('Runtime.evaluate', {
        expression: COLLECT,
        awaitPromise: true,
        returnByValue: true,
      })) as { result: { value: { url: string; rows: Row[] } }; exceptionDetails?: { text?: string } };
      if (exceptionDetails) throw new Error(`${url}: the image scan failed in the page (${exceptionDetails.text}).`);
      return result.value;
    } finally {
      await this.#send('Target.closeTarget', { targetId }).catch(() => {});
    }
  }

  async close(): Promise<void> {
    await this.#send('Browser.close').catch(() => {});
    this.#socket.close();
    if (this.#chrome.exitCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          this.#chrome.kill();
          resolve(undefined);
        }, 2_000);
        this.#chrome.once('exit', () => {
          clearTimeout(timer);
          resolve(undefined);
        });
      });
    }
    await rm(this.#profile, { recursive: true, force: true }).catch(() => {});
  }

  #userAgent(mobile: boolean): string {
    return mobile
      ? `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${this.#version} Mobile Safari/537.36`
      : `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${this.#version} Safari/537.36`;
  }

  #send(method: string, params: object = {}, sessionId?: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = ++this.#nextId;
      this.#pending.set(id, { resolve, reject });
      this.#socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  #waitFor(method: string, sessionId: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const listener = (message: { method?: string; sessionId?: string }) => {
        if (message.method === method && message.sessionId === sessionId) {
          clearTimeout(timer);
          this.#listeners.delete(listener);
          resolve();
        }
      };
      const timer = setTimeout(() => {
        this.#listeners.delete(listener);
        reject(new Error(`The page didn't finish loading within ${timeoutMs / 1000} s.`));
      }, timeoutMs);
      this.#listeners.add(listener);
    });
  }
}
