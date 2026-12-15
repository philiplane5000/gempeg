# Web defaults

This file defines what "Optimize for web" does and which widths the presets use. The numbers come from the www.gia.edu measurements and the sharp test in [SITE-AUDIT.md](SITE-AUDIT.md). From session 2, `src/presets.ts` holds the same values. Change both together.

## Pipeline

Every conversion runs these steps in order:

1. Decode the input. JPEG, PNG, WebP, AVIF, GIF, TIFF and SVG are supported. An animated GIF or WebP keeps all its frames.
2. Rotate the image according to its EXIF orientation (`autoOrient()`). sharp drops metadata on output, so without this step portrait photos come out sideways.
3. Resize to the preset width with `withoutEnlargement`. Images are never upscaled, and the height keeps the aspect ratio.
4. Output in sRGB with EXIF, XMP and the ICC profile removed. This is sharp's default.
5. Encode with the settings for the chosen format (next section).
6. If the result isn't smaller than the input, keep it and print a warning.

## Format settings

| Format             | Settings                                 | Why                                                                                                                                                                                                                         |
| ------------------ | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WebP** (default) | quality 80, effort 6, `smartSubsample`   | Quality 80 looked identical to the originals at 1:1 on gem photography and on hero text. Effort 6 is the slowest setting and makes the smallest files, at under 0.2 s per image. `smartSubsample` keeps colour edges sharp. |
| AVIF               | quality 50, effort 4 (sharp's defaults)  | 35–45% smaller than WebP at quality 80 in the test, but about twice as slow to encode. Use it as a `<picture>` source with a WebP fallback.                                                                                 |
| JPEG               | quality 80, `mozjpeg`                    | For places that have to stay JPEG. Transparency is flattened onto white.                                                                                                                                                    |
| PNG                | palette (quantised), compression level 9 | For flat graphics that have to stay PNG.                                                                                                                                                                                    |

Answering **No** to "Optimize for web?" asks for the quality (90 unless changed) and whether to keep metadata (Yes unless changed). Kept metadata covers EXIF, XMP, IPTC and the ICC profile, and the image is still rotated upright first. On the command line, `--quality` and `--keep-metadata` answer these directly, so the question isn't asked.

## Width presets

Each preset is named after a slot on www.gia.edu and is sized for 2x screens: most phones and laptops are 2–3x, and photos gain little beyond 2x.

| Preset           | Width | Slot                                                                                                                              | Pixels the slot needs (measured)                           |
| ---------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `hero` (default) | 1920  | Full-width hero banner, desktop source (1920×550, shown 495 px tall with `object-fit: cover`)                                     | 1,728–1,920 on 1x desktops, 3,456 on a 2x laptop           |
| `hero-mobile`    | 960   | Hero banner mobile source, used up to 767 px (400 px tall, cover)                                                                 | 815 on Lighthouse mobile, 1,396 on a 3x phone              |
| `content`        | 1280  | Images in the article body (636 px column)                                                                                        | 636 at 1x, 1,272 at 2x, 658–1,071 on phones                |
| `card`           | 640   | 16:9 cards: homepage article carousel, "You may also like", Gems & Gemology grids (218–320 px wide on desktop, 271–378 on phones) | 218–320 at 1x, 436–640 at 2x, 499–662 on Lighthouse mobile |
| `original`       | none  | Already-sized files such as icons                                                                                                 | n/a                                                        |
| `--width <px>`   | yours | Anything else                                                                                                                     | the displayed CSS width × 2                                |

`hero` is also a safe default, because no slot on the site is wider than 1920 px, so it only ever shrinks oversized files. A 2x hero would need files about 3,500 px wide, which costs too many bytes for the gain.

### Choosing a custom width

- Start from the displayed CSS width, taken from DevTools or from the "displayed dimensions" in Lighthouse, and double it.
- With `object-fit: cover`, use the width the image is drawn at, not the box. When the box is shorter and wider than the image, the drawn width is the box height × the image's aspect ratio.
- If the source is already narrower than the target, it stays as it is. Ask for a larger master.

## Until the site uses `srcset`

Today each slot serves one file to everything from 1x desktops to 3x phones. Lighthouse's desktop run is 1x, so it will still mark a 2x file as larger than displayed when the difference is over 4 KiB. The presets cut bytes by more than 80% regardless. Those remaining flags go once the components render `srcset`, and session 6 generates these sets:

| Preset        | `srcset` widths                                          |
| ------------- | -------------------------------------------------------- |
| `hero`        | 960, 1280, 1920 (add 2560 for 2x laptops if bytes allow) |
| `hero-mobile` | 640, 960                                                 |
| `content`     | 640, 960, 1280                                           |
| `card`        | 320, 480, 640                                            |
