# Mimir Poker assets

Run the commands below from the repository root. The generators overwrite
their outputs. See [LICENSE](../../LICENSE)
for the project code and [NOTICE](../../NOTICE) for third-party credits.

## Artwork

The project maintainer identifies the source artwork for the mascot and
wordmark, [`mimir-logo.webp`](../../frontend/src/assets/brand/mimir-logo.webp),
as AI-generated and confirms permission to distribute the artwork and its
derivatives with Mimir Poker. The generator, prompt and reference materials
are unspecified. The script starts from the supplied raster and cannot
recreate the original.

Run `python3 frontend/scripts/brand/make_assets.py` with Pillow and the frontend
npm dependencies installed. It produces two groups of files.

* The raster supplies the PNG logo, cropped mascot, `build/icon.*` desktop icons
  and both Apple touch icons. The ICNS export needs macOS and `iconutil`.
* The separate hand-drawn [SVG mark](../../frontend/src/assets/brand/mimir-mark.svg)
  supplies the SVG and PNG favicons and the 512 px mark via `@resvg/resvg-js`.
  Keep the inline drawing in [MimirMark.tsx](../../frontend/src/components/brand/MimirMark.tsx)
  in sync by hand.

The player guide uses an original [card and chips illustration](../../frontend/landing/public/docs/cards.svg)
with the Mimir spade and a [Connections screenshot](../../frontend/landing/public/docs/quick-en.png)
from a fresh isolated profile with the fictional 700-hand example.

## Fonts and interface

* The app and website bundle Geist and Geist Mono from `geist@1.7.0`.
  [OFL.txt](../../frontend/src/assets/fonts/OFL.txt) retains the package credit
  and the credit embedded in both fonts.
* [UI components](../../frontend/src/components/ui/) include adapted
  [shadcn/ui](https://github.com/shadcn-ui/ui) primitives under the
  [MIT license](../../scripts/licenses/shadcn-ui.txt). The shared CSS comes from
  `shadcn@3.8.4`. Individual component revisions are unrecorded. The checked-in
  files preserve the adaptations. [License sources](../../scripts/licenses/README.md)
  identify the exact font and CSS archives. The frontend lockfile pins Lucide
  icons and other npm dependencies.
* The player guide bundles Inter 400–700 locally from `@fontsource/inter`.
  Its OFL notice ships in the website's `THIRD-PARTY-LICENSES.txt`.
* The [shared-hand preview service](../../frontend/api/og-image.ts) renders
  PNGs with Satori and `@resvg/resvg-wasm`. The function bundles Latin and Cyrillic
  Inter 600 WOFF files from `@fontsource/inter` and its SIL OFL 1.1 license.
  The frontend lockfile pins both packages. Native resvg remains a build tool for brand art.

## Fictional hands and previews

1. After setup, run `backend/.venv/bin/python backend/tools/generate_sample.py`.
   The simulator uses seed 4242 and no player database. It writes 20,000 hands
   to `backend/tests/fixtures/bench_sample_20k.txt` and the first 2,000 to
   `frontend/public/sample/ohm-sample-hands.zip`. A separate
   [scenario generator](../../backend/tools/generate_party_fixture.py) writes
   the 224-hand partypoker fixture.
2. Run `make landing-demo` to record API responses from the 20,000 hands in
   a temporary database. Keep `frontend/landing/public/demo/index.json` and
   `r/*.json` together. See [Sample data](../../CONTRIBUTING.md#sample-data)
   for the demo clock and date window.
3. Run `make landing`. Capture the [four tour screens](../../frontend/landing/demo/messages.ts)
   from the local demo in English and Russian, for example
   `/demo.html?screen=/explore/stats` and the same URL with `&lang=ru`.
   Run `npm --prefix frontend run build:landing`, then
   `node scripts/tour-smoke.mjs --stills` with Chrome and ImageMagick installed.
   This writes eight 2880 × 1800 WebP stills under `frontend/landing/public/demo/`
   and verifies the interactions. Omit `--stills` for a read-only check.
4. Run `node frontend/scripts/brand/render-og.mjs` with Chrome to render
   `og.png`, `og-ru.png` and `docs/brand/github-social-preview.png` from
   the Home stills, SVG mark and Geist. If available, ImageMagick reduces the
   palette to 256 colours. Review the stills and previews after artwork changes.
