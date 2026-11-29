# Mixbench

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
- 16 channels in two banks, faders with console-style taper, pan, mute, PAFL (solo), input and post-fader meters, Main LR.
- Transport: play/pause, stop, loop, scrubber.
- Selected-channel screen: Preamp (gain, pad, polarity, HPF with graph), Gate, 4-band PEQ with draggable curve, Compressor with transfer curve, gain-reduction meter and history.
- Touch-and-turn rotary edits whichever value box is focused.
- Keyboard: 1-8 select, Q/W/E/R/T tabs, M mute, S PAFL, Space play, [ ] bank.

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
