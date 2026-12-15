# GEMpeg

GEMpeg (Gem + JPEG) is a small command-line tool, run as `gpg`, that converts heavy JPG, PNG and WebP images into web-optimized files, WebP by default. It resizes each image to the width its slot on the page needs and strips metadata.

It was built to clear Lighthouse's "Improve image delivery" findings on www.gia.edu. The December 2026 audit found 838 KiB of avoidable image bytes on the mobile homepage, and re-encoding with this tool's presets cut the homepage's raster image bytes by 83% (see [docs/SITE-AUDIT.md](docs/SITE-AUDIT.md)).

> **Status:** planning is done and implementation hasn't started. [docs/PLAN.md](docs/PLAN.md) splits the build into sessions.

## Planned usage

```sh
# Interactive: press Enter to accept the recommended answers
gpg

# One file, scripted
gpg hero.jpg --preset hero --out ./optimized --yes

# A URL, as a card thumbnail
gpg https://www.gia.edu/dam/cards/GIA-Diamond-Side-View_216x122_YMAL-3.jpg --preset card --yes

# Every homepage image from the audit, each with its own preset
gpg --list examples/gia-homepage.txt --yes
```

Presets: `hero` (1920 px, the default), `hero-mobile` (960), `content` (1280), `card` (640) and `original`, or `--width <px>`. [docs/WEB-DEFAULTS.md](docs/WEB-DEFAULTS.md) explains each one.

`gpg` is also GnuPG's command, so the same tool is installed as `gempeg` too. On machines with GnuPG, use `gempeg` (see [docs/DECISIONS.md](docs/DECISIONS.md), D12).

## Requirements

- Node.js 24 or newer (26 LTS recommended)
- pnpm 12

## Docs

- [docs/PLAN.md](docs/PLAN.md): build sessions and progress
- [docs/DECISIONS.md](docs/DECISIONS.md): the libraries chosen and why
- [docs/WEB-DEFAULTS.md](docs/WEB-DEFAULTS.md): what "optimize for web" does, and the width presets
- [docs/SITE-AUDIT.md](docs/SITE-AUDIT.md): the www.gia.edu measurements the presets are based on
