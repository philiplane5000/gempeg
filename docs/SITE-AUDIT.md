# Image audit: www.gia.edu (2026-12-15)

This snapshot is the evidence behind the presets in [WEB-DEFAULTS.md](WEB-DEFAULTS.md). It records one run on one day, and carousel content changes often. The last section explains how to run it again.

## Summary

- On the homepage, Lighthouse 13.8 flags **838 KiB** of avoidable image bytes on mobile and **724 KiB** on desktop. Mobile LCP is **10.3 s** (simulated slow 4G) and desktop LCP is 2.9 s.
- About three quarters of the flagged bytes come from format and compression. The rest come from files larger than their slot.
- Re-encoding every raster image on the homepage with the presets (sharp 0.35.6, WebP quality 80) took them from **1,198 KiB to 209 KiB on mobile** and from **1,260 KiB to 214 KiB on desktop**. Both are 83% smaller, with no visible loss at 1:1.
- Some of the problems are in the page code, not the files. Images are sent with `Cache-Control: no-store`, all four hero slides load at high priority, and no image uses `srcset`. See [Beyond this tool](#beyond-this-tool).

## Method

- **Lighthouse 13.8.0** ran on the homepage with only the performance category, once with the default mobile settings (412×823 at DPR 1.75, simulated slow 4G) and once with `--preset=desktop` (1350×940 at DPR 1).
- **Headless Chrome** measured three pages at six viewports, using the local install and `tools/site-audit/`:
  - Pages: `/`, `/gia-news-research/differences-between-pearl-types` and `/gems-gemology`.
  - Viewports: 412×823@1.75 (Lighthouse mobile), 393×852@3 (phone), 820×1180@2 (tablet), 1350×940@1 (Lighthouse desktop), 1440×900@2 (retina laptop) and 1920×1080@1.
  - Each page was scrolled to the bottom so lazy images loaded. Then every image's rendered box, `object-fit` and download size were recorded.
- **Pixels needed** means the width the image is drawn at × DPR. With `object-fit: cover` the drawn width can be larger than the box, because the image is scaled up to fill the box's height.
- **sharp 0.35.6** re-encoded every same-site raster image that Lighthouse loaded on the homepage.
- **Code reading** covered gia-web-frontend on `develop` at `7da19a4`.

## Lighthouse (homepage)

|                                  | Mobile                                   | Desktop                                   |
| -------------------------------- | ---------------------------------------- | ----------------------------------------- |
| Performance score                | 61                                       | 68                                        |
| FCP / LCP                        | 5.4 s / 10.3 s                           | 2.8 s / 2.9 s                             |
| LCP element                      | first hero slide (`EM-1305_640x550…jpg`) | first hero slide (`EM-1305_1920x550…jpg`) |
| Image requests / bytes           | 24 / 1,390 KiB of 3,025 KiB              | 32 / 1,489 KiB of 3,124 KiB               |
| "Improve image delivery" savings | **838 KiB** (LCP −700 ms)                | **724 KiB**                               |
| … format or compression\*        | 682 KiB                                  | 644 KiB                                   |
| … larger than displayed\*        | 254 KiB                                  | 189 KiB                                   |

\* These are sums of Lighthouse's per-image sub-items. An image can appear in both, so the two rows add up to more than the total.

## What each slot needs

Each cell gives the rendered box in CSS px, then the file width in px that box needs.

| Slot (example file)                                                      | File today                         | 412@1.75      | 393@3           | 820@2           | 1350@1           | 1440@2           | 1920@1           |
| ------------------------------------------------------------------------ | ---------------------------------- | ------------- | --------------- | --------------- | ---------------- | ---------------- | ---------------- |
| Hero banner, desktop source (`EM-1305_1920x550…jpg`), cover              | 1920×550 JPEG, 321 KiB             | not shown     | not shown       | 820×600 → 4,189 | 1350×495 → 1,728 | 1440×495 → 3,456 | 1920×495 → 1,920 |
| Hero banner, mobile source (`EM-1305_640x550…jpg`), cover                | 640×550 JPEG, 235 KiB              | 412×400 → 815 | 393×400 → 1,396 | not shown       | not shown        | not shown        | not shown        |
| G&G publication banner (`FA26-GG-Hero-1280X650.jpg`)                     | 2815×1435 JPEG, 375 KiB            | 376×192 → 658 | 357×182 → 1,071 | 820×653 → 2,562 | 1280×653 → 1,281 | 1280×653 → 2,562 | 1280×653 → 1,281 |
| Article body image (`1440x810---Difference-Between-Pearl-Types-*.webp`)  | 1440×810 WebP, 46–372 KiB          | 376×212 → 658 | 357×201 → 1,071 | 511×287 → 1,021 | 636×358 → 636    | 636×358 → 1,272  | 636×358 → 636    |
| Homepage article card (`636x358---Difference-Between-Pearl-Types-1.png`) | 216–636 px JPEG/PNG, up to 126 KiB | 285×160 → 499 | 271×152 → 812   | 584×329 → 1,168 | 320×180 → 320    | 320×180 → 640    | 320×180 → 320    |
| "You may also like" card (`GIA-Diamond-Side-View_216x122_YMAL-3.jpg`)    | 216×122 JPEG/PNG, up to 43 KiB     | 378×214 → 662 | 359×203 → 1,077 | 376×212 → 752   | 218×123 → 218    | 218×123 → 436    | 218×123 → 218    |
| G&G grid card (`FA26-MW-Banner-338547-320px.jpg`)                        | 320×180 JPEG, 45–54 KiB            | 316×178 → 553 | 297×167 → 891   | 352×198 → 704   | 223×125 → 223    | 223×125 → 446    | 223×125 → 223    |
| Featured-gems icon (`fancy-color-diamond.png`)                           | 73×70 PNG, 9–14 KiB                | 73×70 → 128   | 73×70 → 219     | 73×70 → 146     | 73×70 → 73       | 73×70 → 146      | 73×70 → 73       |

What the table shows:

- **Desktop hero.** The 1920 px file is right for 1x desktops, because the banner is a fixed 495 px tall and the image is scaled to fill that height. Matching a 2x laptop would take a 3,500 px file. The `hero` preset stays at 1920.
- **Mobile hero.** The 640 px files are smaller than phones need (815–1,396 px) and still weigh up to 235 KiB. A 960 px file (`hero-mobile`) covers 2x screens.
- **Article images.** The body column is 636 px wide, but the files are 1440 px, some of them nearly lossless WebP. `content` at 1280 covers 2x screens.
- **Cards.** Cards range from 218 to 320 px wide on desktop and 271 to 378 px on phones. `card` at 640 covers 2x desktops and Lighthouse mobile, and many card files today are 1x or smaller.

## Re-encode test

The test used sharp 0.35.6 on the Mac where this audit was run (Apple silicon). WebP was encoded at quality 80, effort 6 with `smartSubsample`, and AVIF at quality 50, effort 4. Nothing is ever upscaled, so files smaller than their preset keep their size.

| Image                                                     | Before  | Preset → WebP                      | AVIF   | WebP encode |
| --------------------------------------------------------- | ------- | ---------------------------------- | ------ | ----------- |
| Desktop hero `EM-1305_1920x550…jpg`                       | 321 KiB | `hero` 1920×550: **37 KiB**        | 23 KiB | 87 ms       |
| Mobile hero `EM-1305_640x550…jpg`                         | 235 KiB | 640×550 (not upscaled): **32 KiB** | 19 KiB | 46 ms       |
| G&G mobile hero `fa26-gg-banner-1334x1146.jpg`            | 301 KiB | `hero-mobile` 960×825: **68 KiB**  | 35 KiB | 89 ms       |
| G&G banner `FA26-GG-Hero-1280X650.jpg` (really 2815×1435) | 375 KiB | `hero` 1920×979: **103 KiB**       | 56 KiB | 197 ms      |
| Article image `…-Pearl-Types-6.webp`                      | 372 KiB | `content` 1280×720: **21 KiB**     | 12 KiB | 85 ms       |
| Card `enumerating-diamond-cuts…636x358-(1).png`           | 126 KiB | `card` 636×358: **17 KiB**         | 9 KiB  | 22 ms       |
| Card `GIA-Diamond-Side-View_216x122_YMAL-3.jpg`           | 22 KiB  | 216×122: **3 KiB**                 | 2 KiB  | 4 ms        |
| Icon `fancy-color-diamond.png` (transparent)              | 14 KiB  | `original` 73×70: **4 KiB**        | 2 KiB  | 136 ms      |

- **Visual check.** The desktop hero (gear detail and logo text) and a jewelry close-up were compared at 1:1 against the originals. WebP at quality 80 showed no visible loss. Only the film grain in the photo's dark background softened slightly.
- **Whole homepage.** Every same-site raster image was re-encoded with the matching preset, as listed in `examples/gia-homepage.txt`. Mobile went from **1,198 KiB to 209 KiB** (20 images) and desktop from **1,260 KiB to 214 KiB** (26 images). SVGs were left out: `gia-logo.svg` is 89 KiB and `gia-logo-full.svg` is 33 KiB.

## Beyond this tool

These are fixes for gia-web-frontend, in rough order of impact on LCP and page weight.

1. **Images can't be cached.** In `apps/web/next.config.mjs`, `headers()` sends `Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate` for `/:path*`. That includes `/dam/**`, and `curl` confirmed the header on a hero JPEG. Every visit downloads every image again, and no CDN can cache them. Give `/dam/**` a long `max-age`, plus `immutable` if asset URLs are versioned.
2. **Every hero slide loads first.** `hero-banner/hero-banner-types/hero-baner-type-1.tsx` and `-type-2.tsx` hard-code `loading='eager'` and `fetchPriority='high'` on each banner. The homepage carousel has four, so on mobile 735 KiB of hero images compete for the first paint. Only the first slide should be eager and high priority.
3. **No image uses `srcset`.** `LazyMediaImage` already passes `srcSet` and `sizes` through, but the CMS data doesn't supply them. Each hero `<picture>` has one URL per breakpoint. Until this changes, each slot serves one size to every screen (see WEB-DEFAULTS.md).
4. **Mobile hero files are too small and too heavy.** They're 640 px wide where phones need 815–1,396, yet weigh 167–235 KiB. Higher-resolution masters (960 px or more) are needed.
5. **The tablet hero is badly cropped.** From 768 to 1023 px the desktop hero (3.49:1) fills an 820×600 box, so only the middle ~39% shows, at a fraction of the pixels needed. Consider using the mobile source up to 1023 px, or adding a tablet crop.
6. **The featured-gems background stretches on mobile.** A 1920×476 background covers a 412×1627 section, which scales it up about 3.4x. That section needs a portrait mobile background.
7. **Logos are oversized.** `gia-logo.svg` is 89 KiB and is downloaded twice (preload and `<img>`; possibly linked to `no-store`). Run it through SVGO and check it for embedded bitmaps. `gemkids-logo-white.png` is 750×241 but displays at 62×20, so it should be 124×40 or an SVG.
8. **Many images lack `width` and `height`.** Lighthouse's "unsized images" check flags them, which risks layout shift.
9. **The long-term fix is automation.** `next/image` is configured in `apps/web/next.config.mjs` but used by only four components. Routing DAM images through it, or through an image CDN, would serve WebP or AVIF with `srcset` automatically, and this CLI would only be needed for one-off assets.

## Running it again

`gempeg audit --render` (experimental) covers most of this: it renders the page at Lighthouse's mobile and desktop sizes, measures what gempeg saves on each image, ranks them and writes a list to convert (see the README). The scripts below still give the full six-viewport picture and the LCP element.

```sh
gempeg audit https://www.gia.edu/ --render --yes --list audit.txt --report audit.json
gempeg --list audit.txt --yes

# Rendered size vs file size at six viewports (local Chrome; set CHROME_PATH if it isn't in /Applications)
node tools/site-audit/measure-images.mjs results.json https://www.gia.edu/ https://www.gia.edu/gems-gemology
node tools/site-audit/analyze.mjs results.json

# Lighthouse, mobile then desktop
npx lighthouse@13 https://www.gia.edu/ --only-categories=performance --output=json --output-path=mobile.json
npx lighthouse@13 https://www.gia.edu/ --only-categories=performance --preset=desktop --output=json --output-path=desktop.json
```

To limit `measure-images.mjs` to some viewports, set `ONLY`, for example `ONLY=lh-mobile,lh-desktop`.
