# Stave

A sheet music and setlist reader for Android phones and tablets (and iOS). Import PDFs or
photos of your pages, then play from a full-screen music stand: tap the edges, swipe or use
a Bluetooth page-turner pedal; half-page turns let you read ahead; two pages side by side
on a wide screen. Add pen and highlighter notes that never touch the original file, keep a
metronome with a tempo per song, build setlists and share a whole set with your band as one
`.stave` file. Free, with one banner ad that hides while music is on the stand.

Built with [Tauri 2](https://tauri.app): a Rust core shared by Android and iOS, an
HTML/TypeScript interface, and [pdf.js](https://mozilla.github.io/pdf.js/) for rendering.

## What it fixes

The 1- and 2-star reviews of the popular paid sheet music reader keep coming back to the
same things, so:

- **Hard to use, tablet-only**: a simple library and setlists that work the same on a phone
  or a tablet.
- **Scores damaged by page rearranging**: imported files are stored untouched; notes live in
  their own file and can always be erased.
- **Can't share charts with the band**: a setlist shares as one file with every song and its
  notes; your bandmate opens it in Stave.
- **Lost libraries and licence checks**: everything is on your device, no account, no
  licence server, nothing to buy twice.

## Layout

| Path | What |
| --- | --- |
| `crates/stave-core` | Library and setlists, annotations (with eraser hit-testing and stroke simplification), title/composer/key guessing from file names, `.stave` bundles (with tests) |
| `src-tauri` | App commands: importing files, songs, setlists, annotations, sharing |
| `plugins/mobilekit` | Native bits: AdMob banner, share sheet, keep-awake, rating prompt (Kotlin + Swift) |
| `src` | Screens: library, setlist, music stand; `pages.ts` renders pages with pdf.js, `metronome.ts` the click |
| `branding` | Icon and store graphics |

## Build

```
npm ci
npm run tauri android build -- --aab
```

`cargo test --manifest-path crates/stave-core/Cargo.toml` runs the core tests.
