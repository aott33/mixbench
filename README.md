<h1 align="center">Mixbench</h1>

<p align="center"><b>Practice mixing on a real-feeling console, right in your browser.</b></p>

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

Mixbench is a free, browser-based practice mixer for volunteer church and small-venue sound techs. Load your own multitrack stems and practice gain staging, HPF, EQ, gating and compression with a workflow modelled on SQ-series consoles.

Inspired by the workflow of Allen & Heath SQ consoles. Not affiliated with or endorsed by Allen & Heath.

- [PRD.md](PRD.md): what and why
- [SPEC.md](SPEC.md): how it's built
- [CLAUDE.md](CLAUDE.md): rules for AI-assisted development

Free practice stems: https://cambridge-mt.com/ms/mtk/

![Mixbench compressor tab](docs/screenshot.png)

## Status: MVP (M1 + M2)

What works now:
- Load stems (files, folder, or drag-and-drop) or use test signals (pink noise, 1 kHz sine, sweep). Stems arrive at about -30 dBFS so you have to set gain.
- 48 input channels on 6 layers (A-F, 24 strips each; A = 1-24, B = 25-48). Strips scroll sideways when they don't fit, with a minimap above them. Faders with console-style taper, pan, mute, PAFL (solo), input and post-fader meters, Pk/signal LEDs, Main LR.
- Transport: play/pause, stop, loop, scrubber.
- Selected-channel screen: Preamp (gain, pad, polarity, HPF with graph), Gate, 4-band PEQ with draggable curve, Compressor with transfer curve, gain-reduction meter and history.
- Touch-and-turn rotary edits whichever value box is focused.
- Keyboard: 1-8 select the first eight strips of the layer, , and . step Sel along the layer, [ ] previous/next layer, Q/W/E/R/T tabs, M mute, S PAFL, Space play, V view mode.

Not yet: channel libraries, scenes, persistence (M3), practice scenarios and Learn panel (M4), tutorials and polish (M5). Tested in Chrome; Edge and Safari next.

## Development

```
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest)
npm run test:e2e   # Playwright: smoke, live engine, OfflineAudioContext DSP checks
npm run build      # static site in dist/
```

Pushes to `main` deploy to GitHub Pages (enable Settings > Pages > Source: GitHub Actions).
