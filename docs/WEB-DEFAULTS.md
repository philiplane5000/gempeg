# Web defaults

This file defines what "Optimize for web" does and which widths the presets use. The numbers come from the www.gia.edu measurements and the sharp test in [SITE-AUDIT.md](SITE-AUDIT.md). From session 2, `src/presets.ts` holds the same values. Change both together.

## Pipeline

Every conversion runs these steps in order:

1. Decode the input. JPEG, PNG, WebP, AVIF, GIF, TIFF and SVG are supported. An animated GIF or WebP stays animated in WebP output (and in GIF output with `original`), with its timing. AVIF, JPEG and PNG keep the first frame, with a warning.
2. Rotate the image according to its EXIF orientation (`autoOrient()`). sharp drops metadata on output, so without this step portrait photos come out sideways.
3. Resize to the preset width with `withoutEnlargement`. Images are never upscaled, and the height keeps the aspect ratio.
4. Output in sRGB with EXIF, XMP and the ICC profile removed. This is sharp's default.
5. Encode with the settings for the chosen format (next section).
6. If the result isn't smaller than the input, keep it and print a warning.

## Format settings

| Format             | Settings                                                 | Why                                                                                                                                                                                                                         |
| ------------------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WebP** (default) | quality 80, effort 6, `smartSubsample`                   | Quality 80 looked identical to the originals at 1:1 on gem photography and on hero text. Effort 6 is the slowest setting and makes the smallest files, at under 0.2 s per image. `smartSubsample` keeps colour edges sharp. |
| AVIF               | quality 50, effort 4 (sharp's defaults)                  | 35–45% smaller than WebP at quality 80 (38% on the homepage hero set), but about twice as slow to encode. With `--srcset` it gets a WebP fallback, at WebP's own settings, and a `<picture>` snippet.                       |
| JPEG               | quality 80, `mozjpeg`                                    | For places that have to stay JPEG. Transparency is flattened onto white.                                                                                                                                                    |
| PNG                | 256-colour palette, compression level 9                  | For flat graphics that have to stay PNG. `--quality` sets the palette quality, and quality 100 writes full colour (lossless) instead.                                                                                       |
| `original`         | each input keeps its format, with that format's settings | JPEG, PNG, WebP and AVIF keep their format, and GIF stays GIF (sharp's defaults). The format comes from the file name or URL path. Anything else, such as TIFF, SVG or a URL without an extension, becomes WebP.            |

Answering **No** to "Optimize for web?" asks for the quality and whether to keep metadata (Yes unless changed). The quality starts 10 above the format's web default: 90 for WebP, JPEG and `original`, 60 for AVIF. PNG isn't asked, because No means full colour (quality 100). Kept metadata covers EXIF, XMP, IPTC and the ICC profile, and the image is still rotated upright first. On the command line, `--quality` and `--keep-metadata` answer these directly, so the question isn't asked.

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

## Responsive sets (`--srcset`)

Today each slot serves one file to everything from 1x desktops to 3x phones. Lighthouse's desktop run is 1x, so it will still mark a 2x file as larger than displayed when the difference is over 4 KiB. The presets cut bytes by more than 80% regardless. Those remaining flags go once the components render `srcset`. `--srcset` writes these sets as `<name>-<width>w.<ext>` and prints the markup:

| Preset           | `srcset` widths                                                  | `sizes`                           | `loading="lazy"` |
| ---------------- | ---------------------------------------------------------------- | --------------------------------- | ---------------- |
| `hero`           | 960, 1280, 1920 (add 2560 for 2x laptops if bytes allow)         | `100vw`                           | no               |
| `hero-mobile`    | 640, 960                                                         | `100vw`                           | no               |
| `content`        | 640, 960, 1280                                                   | `(max-width: 767px) 100vw, 636px` | yes              |
| `card`           | 320, 480, 640                                                    | `(max-width: 767px) 100vw, 320px` | yes              |
| `original`       | none: one file, with a warning                                   |                                   |                  |
| `--width <px>`   | ½, ¾ and the full width (1x, 1.5x and 2x of a slot half as wide) | `(max-width: W/2px) 100vw, W/2px` | no               |
| `--widths a,b,c` | exactly those                                                    | from `--preset` or `--width`      | as for those     |

- `sizes` is the slot's drawn width from the measurements in SITE-AUDIT.md, using the site's 767 px mobile breakpoint. Phones are given `100vw`, which slightly overstates cards and article images (they're 271–378 px wide in a 393–412 px viewport), so browsers err towards the sharper file. Check it against the component's CSS when a layout differs.
- Nothing is upscaled. Widths beyond the input are dropped and the input's own width takes their place, so a 636 px card makes 320, 480 and 636w. A set that loses widths, such as a 216 px card that can only make 216w, prints a warning: ask for a larger master.
- `loading="lazy"` goes on cards and article images, which usually start below the fold. Heroes stay eager. Only the first hero slide should get `fetchpriority="high"` (see SITE-AUDIT.md), so the snippet leaves that to the page.
- AVIF sets also write WebP files, and the snippet becomes a `<picture>` with an AVIF `<source>` and the WebP `<img>` as the fallback. The WebP files use WebP's web quality, because `--quality` is on AVIF's scale.
- File names in the snippet are relative to the output folder. Prefix them with the folder's URL once the files are uploaded.
