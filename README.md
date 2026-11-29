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

---

Mixbench is a free practice mixer for volunteer church and small-venue sound techs. Load your own multitrack stems and practice gain staging, HPF, EQ, gating and compression with the workflow of an SQ-series console.

Inspired by the workflow of Allen & Heath SQ consoles. Not affiliated with or endorsed by Allen & Heath.

- [PRD.md](PRD.md): what and why
- [SPEC.md](SPEC.md): how it is built
- [CLAUDE.md](CLAUDE.md): rules for AI-assisted development

![Mixbench compressor tab](docs/screenshot.png)

## What it does

- 48 input channels on 6 layers (A-F, 24 strips each) with faders, pan, mute, PAFL, meters and Main LR. Strips scroll sideways with a minimap when they do not fit.
- Selected-channel screen: Preamp (Gain, Trim, Pad, Pol), HPF with graph, Gate, 4-band PEQ with a draggable curve and RTA, Compressor with transfer curve and GR meter.
- Touch-and-turn rotary edits the focused value. Copy / Paste / Reset, mute groups on soft keys, desk presets, mix export and import, undo.
- Transport: play, stop, loop, scrubber. Test signals (pink noise, 1 kHz sine, sweep) when you have no stems.
- Audio stays on your computer. Nothing is uploaded.

Not yet: channel libraries, scenes, persistence, practice scenarios, Learn panel, tutorials. Tested in Chrome.

## How to get songs

Mixbench ships without songs. Bring your own multitracks; the audio stays on your computer.

1. Download a free multitrack: the Cambridge Music Technology library (https://cambridge-mt.com/ms/mtk/) has free multitracks. Drop the zip on the page; no need to unzip.
2. Record your own band: most digital consoles record every input to a USB drive. Copy the folder to your computer and load it.
3. Load from a link: paste a link to a song pack, a zip of stems or an audio file in the Songs dialog. If the site blocks it (CORS), download the files and drop them in.

## Keyboard shortcuts

Press `?` in the app for the full list.

| Keys | Action |
|---|---|
| 1 to 8 | Sel strip 1 to 8 of the layer |
| , . | Sel previous / next strip |
| [ ] | Previous / next layer |
| Q W E R T Y | Preamp, HPF, Gate, PEQ, Comp, Library |
| M, S | Mute, PAFL the selected channel |
| Space | Play / pause |
| V | Next view mode |
| F, Esc | Expand / collapse the PEQ or Comp graph |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |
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
