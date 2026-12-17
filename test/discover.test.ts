import { describe, expect, it } from 'vitest';
import { drawnWidth, imagesInHtml, isThirdParty, mergeSightings, type Sighting } from '../src/discover.ts';
import { suggestPreset } from '../src/presets.ts';

const page = 'https://www.example.com/articles/one.html';

describe('imagesInHtml', () => {
  const urls = (html: string) => imagesInHtml(html, page).map((sighting) => sighting.url);

  it('finds img src and every srcset candidate, resolved against the page', () => {
    const found = imagesInHtml(
      `<img src="/dam/a.jpg" srcset="b-320.jpg 320w, https://cdn.example.com/b-640.jpg 640w" alt="">`,
      page,
    );
    expect(found.map((sighting) => sighting.url)).toEqual([
      'https://www.example.com/dam/a.jpg',
      'https://www.example.com/articles/b-320.jpg',
      'https://cdn.example.com/b-640.jpg',
    ]);
    expect(found.every((sighting) => sighting.kind === 'img' && sighting.responsive && sighting.page === page)).toBe(
      true,
    );
  });

  it('reads srcset URLs that contain commas, and candidates without descriptors', () => {
    expect(urls(`<img srcset="/img/w_320,q_80/a.jpg 1x,/img/w_640,q_80/a.jpg 2x">`)).toEqual([
      'https://www.example.com/img/w_320,q_80/a.jpg',
      'https://www.example.com/img/w_640,q_80/a.jpg',
    ]);
    expect(urls(`<img srcset="one.jpg, two.jpg 2x">`)).toEqual([
      'https://www.example.com/articles/one.jpg',
      'https://www.example.com/articles/two.jpg',
    ]);
  });

  it('finds lazy-loader attributes, picture sources, preloads and social images', () => {
    const html = `
      <link rel="preload" as="image" href="/hero.jpg" imagesrcset="/hero-960.jpg 960w">
      <link rel="stylesheet" href="/site.css">
      <meta property="og:image" content="https://www.example.com/share.png">
      <meta name="twitter:image" content="/tw.png">
      <picture><source type="image/webp" srcset="/p.webp"><img src="/p.jpg"></picture>
      <img data-src="/lazy.jpg" data-srcset="/lazy-2x.jpg 2x" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">`;
    const found = imagesInHtml(html, page);
    expect(found.map(({ url, kind }) => `${kind} ${new URL(url).pathname}`)).toEqual([
      'preload /hero.jpg',
      'preload /hero-960.jpg',
      'meta /share.png',
      'meta /tw.png',
      'img /p.webp',
      'img /p.jpg',
      'img /lazy.jpg',
      'img /lazy-2x.jpg',
    ]);
  });

  it('finds background images in style attributes and style blocks, but not fonts', () => {
    const html = `
      <div style="background-image: url(&quot;/bg/one.jpg&quot;)"></div>
      <section style='background: url(/bg/two.png) no-repeat'></section>
      <style>.a { background: url('/bg/three.webp') } @font-face { src: url(/fonts/x.woff2) }</style>`;
    expect(imagesInHtml(html, page).map(({ url, kind }) => `${kind} ${new URL(url).pathname}`)).toEqual([
      'background /bg/one.jpg',
      'background /bg/two.png',
      'background /bg/three.webp',
    ]);
  });

  it('skips comments, data URIs and non-http schemes, decodes entities and honours <base>', () => {
    const html = `
      <base href="https://static.example.com/assets/">
      <!-- <img src="old.jpg"> -->
      <img src="data:image/png;base64,iVBOR">
      <img src="ftp://example.com/a.jpg">
      <img src="photo.jpg?w=640&amp;q=80#top">`;
    expect(urls(html)).toEqual(['https://static.example.com/assets/photo.jpg?w=640&q=80']);
  });
});

describe('mergeSightings', () => {
  it('groups sightings by URL in first-seen order', () => {
    const sighting = (url: string, viewport: string): Sighting => ({ url, kind: 'img', page, viewport });
    const merged = mergeSightings([sighting('a', 'mobile'), sighting('b', 'mobile'), sighting('a', 'desktop')]);
    expect(merged.map((image) => [image.url, image.sightings.map((s) => s.viewport)])).toEqual([
      ['a', ['mobile', 'desktop']],
      ['b', ['mobile']],
    ]);
  });
});

describe('isThirdParty', () => {
  it('compares registrable domains', () => {
    expect(isThirdParty('https://gia.edu/a.jpg', 'https://www.gia.edu/')).toBe(false);
    expect(isThirdParty('https://images.gia.edu/a.jpg', 'https://shop.gia.edu/')).toBe(false);
    expect(isThirdParty('https://cdn.tracker.com/p.gif', 'https://www.gia.edu/')).toBe(true);
    expect(isThirdParty('https://www.example.co.uk/a.jpg', 'https://shop.example.co.uk/')).toBe(false);
    expect(isThirdParty('https://other.co.uk/a.jpg', 'https://example.co.uk/')).toBe(true);
    expect(isThirdParty('http://127.0.0.1:8080/a.jpg', 'http://127.0.0.1:8080/')).toBe(false);
  });
});

describe('drawnWidth', () => {
  const natural = { width: 1920, height: 550 };
  const at = (box: { width: number; height: number }, fit?: string, dpr = 1): Sighting => ({
    url: 'x',
    kind: 'img',
    page,
    box,
    fit,
    dpr,
  });

  it('is the box width times the DPR for a stretched image', () => {
    expect(drawnWidth(at({ width: 412, height: 118 }, 'fill', 1.75), natural)).toBe(721);
  });

  it('follows cover, contain and none', () => {
    // A 495 px tall banner covered by a 3.49:1 image draws it 1728 px wide.
    expect(drawnWidth(at({ width: 1350, height: 495 }, 'cover'), natural)).toBe(1728);
    expect(drawnWidth(at({ width: 1350, height: 495 }, 'contain'), natural)).toBe(1350);
    expect(drawnWidth(at({ width: 300, height: 300 }, 'none', 2), natural)).toBe(3840);
    expect(drawnWidth(at({ width: 412, height: 1627 }, 'cover', 1.75), natural)).toBe(9940);
  });

  it('is undefined when the image wasn\u2019t drawn', () => {
    expect(drawnWidth({ url: 'x', kind: 'img', page }, natural)).toBeUndefined();
    expect(drawnWidth(at({ width: 0, height: 0 }), natural)).toBeUndefined();
  });
});

describe('suggestPreset', () => {
  it('picks the narrowest preset that covers the width, and hero above that', () => {
    expect([100, 640, 641, 960, 1100, 1280, 1728, 5000].map(suggestPreset)).toEqual([
      'card',
      'card',
      'hero-mobile',
      'hero-mobile',
      'content',
      'content',
      'hero',
      'hero',
    ]);
  });
});
