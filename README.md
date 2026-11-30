<h1 align="center">Mixbench</h1>

<p align="center"><b>A practice mixer in your browser.</b></p>

<p align="center">
  <a href="https://aott33.github.io/mixbench/">
    <img alt="Open Mixbench in your browser" src="https://img.shields.io/badge/%E2%96%B6%20%20Open%20Mixbench-aott33.github.io%2Fmixbench-3ec7c1?style=for-the-badge&labelColor=121417">
  </a>
</p>

<p align="center">
  <a href="https://github.com/aott33/mixbench/actions/workflows/deploy.yml"><img alt="Deploy status" src="https://github.com/aott33/mixbench/actions/workflows/deploy.yml/badge.svg"></a>
  <img alt="Free and open source, MIT" src="https://img.shields.io/badge/licence-MIT-f2a541">
  <img alt="No install, runs in Chrome" src="https://img.shields.io/badge/no%20install-runs%20in%20Chrome-46a758">
</p>

<p align="center"><a href="https://aott33.github.io/mixbench/"><b>https://aott33.github.io/mixbench/</b></a></p>


<p align="center"><b>Desktop only:</b> Chrome on a computer, window at least 1100 × 640. Phones and small tablets are not supported.</p>

---

Mixbench is a free practice mixer for volunteer church and small-venue sound techs. Load your own multitrack stems and practice gain staging, HPF, EQ, gating and compression with the workflow of an SQ-series console.

Inspired by the workflow of Allen & Heath SQ consoles. Not affiliated with or endorsed by Allen & Heath.

- [PRD.md](PRD.md): what and why
- [SPEC.md](SPEC.md): how it is built
- [CLAUDE.md](CLAUDE.md): rules for AI-assisted development

![Mixbench compressor tab](docs/screenshot.png)

## What it does

- 48 input channels on 6 layers (A-F, 24 strips each) with faders, pan, mute, PAFL, meters and Main LR. Strips scroll sideways when they do not fit; edge tabs point to muted or PAFL channels scrolled out of view.
- Selected-channel screen: Preamp (Gain, Trim, Pad, Pol), HPF with graph, Gate, 4-band PEQ with a draggable curve and RTA, Compressor with transfer curve and GR meter.
- Touch-and-turn rotary edits the focused value. Copy / Paste / Reset, mute groups on soft keys, desk presets, mix export and import, undo.
- Libraries: the Library key beside the knobs opens the whole-channel library (Preamp, Name and Colour are optional recall items, off by default); on the Gate, PEQ or Comp page it opens that block's library, as does the Lib key in the block head. Factory presets plus your own entries (Recall, Store new, Overwrite, Rename, Delete), kept in this browser and exportable as JSON.
- Transport: play, stop, loop, scrubber. Test signals (pink noise, 1 kHz sine, sweep) when you have no stems.
- Scenes: the Scenes screen key lists whole-desk snapshots (Store, Recall, Overwrite, Rename, Delete, reorder, Export / Import). The title bar shows Current and Next; Ctrl+S stores over the current scene, N recalls the next.
- The mix autosaves in this browser and comes back on the next visit, with the last song's files (kept in Cache Storage, up to 1.5 GB) back on their channels. More > New mix resets the desk; More > Forget last song drops the kept files.
- Audio stays on your computer. Nothing is uploaded.
- Learn: "?" keys open a short card on any block; the Learn key (L) opens a course of short lessons the app checks as you work (levels 1 Newcomer and 2 Beginner so far). Progress stays in this browser and can be exported.

Not yet: practice scenarios, course levels 3 to 5. Tested in Chrome.

## How to get songs

1. Download a free multitrack: the Cambridge Music Technology library (https://cambridge-mt.com/ms/mtk/) has free multitracks. Drop the zip on the page; no need to unzip.
2. Record your own band: most digital consoles record every input to a USB drive. Copy the folder to your computer and load it.

## Keyboard shortcuts

Press `?` in the app for the full list.

| Keys | Action |
|---|---|
| 1 to 8 | Sel strip 1 to 8 of the layer |
| , . | Sel previous / next strip |
| [ ] | Previous / next layer |
| Q W E R T | Preamp, HPF, Gate, PEQ, Comp |
| M, S | Mute, PAFL the selected channel |
| Space | Play / pause |
| V | Next view mode |
| L | Learn panel (Esc collapses it) |
| F, Esc | Expand / collapse the PEQ or Comp graph |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |
| Ctrl+S | Store the current scene (a new one if none) |
| N | Recall the next scene |
| Arrows | Nudge the focused value (Shift = fine) |

## Development

```
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest)
npm run test:e2e   # Playwright: smoke, live engine, OfflineAudioContext DSP checks
npm run build      # static site in dist/
```

Pushes to `main` deploy to GitHub Pages (Settings > Pages > Source: GitHub Actions).
