# Technical Spec: FOH Trainer

Read alongside PRD.md.

## Stack

- Vite + TypeScript (strict). No UI framework required; Preact or Svelte acceptable if it keeps the code smaller.
- Web Audio API. AudioWorklet for gate and compressor DSP.
- Canvas 2D for meters, EQ curve and compressor transfer curve.
- IndexedDB (via `idb-keyval`) for libraries, scenes and practice progress. Audio files are never stored; the user reloads them.
- Vitest for unit tests (DSP maths, state, serialization). Playwright for a smoke test.
- Deploys as a static site to GitHub Pages.

## Project layout

```
src/
  audio/
    engine.ts          AudioContext, transport, Main LR, PAFL bus
    channel.ts         Channel strip node graph + parameter setters
    worklets/
      compressor.worklet.ts
      gate.worklet.ts
      meter.worklet.ts
    room.ts            Room simulation for practice scenarios
    testsignals.ts     Pink noise, sine sweep, click
  state/
    model.ts           Types for Channel, Scene, LibraryEntry
    store.ts           Single source of truth, change events, undo (optional)
    persistence.ts     IndexedDB load/save
  ui/
    surface/           Fader strips, banks, Sel/Mute/PAFL
    screen/            Touchscreen: tabs Preamp, Gate, PEQ, Comp, Library
    widgets/           Knob, fader, meter, value box, graph canvases
  practice/
    scenarios.ts       Scenario definitions and checks
  main.ts
```

## Signal flow per input channel (matches SQ order)

```
source (AudioBufferSourceNode, mono or stereo)
 -> Preamp gain (GainNode, -12 to +60 dB), Polarity (GainNode x -1)
 -> [input meter tap]
 -> HPF (BiquadFilterNode highpass, 20 Hz to 2 kHz, Q 0.707, on/off)
 -> Gate (AudioWorklet)
 -> PEQ (4x BiquadFilterNode: LF shelf/bell, LM bell, HM bell, HF shelf/bell)
 -> Compressor (AudioWorklet) + makeup gain
 -> Mute (GainNode 0/1, ramped)
 -> Fader (GainNode, -inf to +10 dB, SQ-style taper)
 -> Pan (StereoPannerNode)
 -> Main LR bus
 -> [PAFL tap pre-fader -> PAFL bus]
```

Main LR: GainNode fader, master meter, optional Room node, then destination. When any PAFL is active, the destination hears the PAFL bus instead of Main (headphone solo behaviour).

All parameter changes use `setTargetAtTime` (time constant ~10 ms) to avoid zipper noise.

## Processing details

### Preamp
- Gain: -12 to +60 dB, default 0 dB. On load, scale each stem so its peaks land around -30 dBFS, so the tech has to set gain like on a real console.
- Optional "Pad" toggle (-20 dB) for realism.
- Input meter shows peak with hold; colour zones: green below -18, yellow -18 to -6, red above -6, clip at 0 dBFS.

### HPF
- 12 dB/oct, 20 Hz to 2 kHz, logarithmic control. On/off button.

### Gate (worklet)
- Threshold -72 to 0 dB, depth 0 to 60 dB, attack 50 µs to 300 ms, hold 10 ms to 5 s, release 10 ms to 1 s.
- Side chain HPF/LPF. Gate state LED.

### PEQ
- 4 bands. Freq 20 Hz to 20 kHz, gain ±15 dB, width (Q) 0.1 to 4 for bells. LF and HF selectable shelf or bell.
- Curve drawn by summing `getFrequencyResponse()` of each biquad plus HPF.
- Tap/drag a band point on the graph to adjust freq and gain.

### Compressor (worklet)
Custom worklet rather than DynamicsCompressorNode because we need SQ-style controls and an accurate gain reduction readout.
- Threshold -46 to +18 dB, ratio 1:1 to inf:1, attack 300 µs to 300 ms, release 100 ms to 2 s, makeup 0 to +18 dB.
- Detector: Peak or RMS (RMS window ~10 ms).
- Soft knee toggle (6 dB knee width).
- Side chain HPF (20 to 2 kHz) on the detector only.
- Parallel path: dry and wet gains (-inf to 0 dB).
- Stereo-linked for stereo channels.
- Posts gain reduction (dB) to the main thread via `port.postMessage` at ~30 Hz, or via a SharedArrayBuffer if cross-origin isolated.
- Screen shows: transfer curve with live dot for current level, input meter, output meter, horizontal GR history strip.

Gain computer (dB domain), with x = detector level, T = threshold, R = ratio, W = knee width:
- x < T - W/2: y = x
- |x - T| <= W/2: y = x + (1/R - 1) * (x - T + W/2)^2 / (2W)
- x > T + W/2: y = T + (x - T)/R
- GR = y - x, smoothed with separate attack and release one-pole coefficients.

### Metering (worklet)
One meter worklet per tap, reporting peak and RMS every ~33 ms. Peak hold 1.5 s.

### Fader taper
Map 0..1 fader position to dB with an SQ-like curve: 0 dB at ~75% travel, +10 dB at top, -inf at bottom. Show the value in dB.

## UI layout (desktop, ~1280 px wide)

```
+--------------------------------------------------------------+
|  Transport  | Song/stem set |  Scene: current / next  | Main |
+--------------------------+-----------------------------------+
|  Bank buttons (1-8 / 9-16 / FX / Main)                       |
+--------------------------+-----------------------------------+
|  Touchscreen (centre)                                        |
|  [Preamp][Gate][PEQ][Comp][Library]   Selected: Ch 3 Vox 1   |
|  Large graph + parameter value boxes, rotary-style edit      |
+--------------------------------------------------------------+
|  8 fader strips per bank: name/colour, meter, Sel, PAFL,     |
|  Mute, pan, fader                    | Main LR fader + meter |
+--------------------------------------------------------------+
```

- Pressing Sel on a strip makes it the selected channel; the screen header shows its name and colour.
- Value boxes: click to focus, then scroll/drag to change, double-click to type, Alt-click to reset to default. A single "rotary" knob next to the screen edits the focused value (mirrors the console touch-and-turn).
- Dark theme, own colour palette. Channel colours user-selectable.

## Stems and channels

- Drag-and-drop a folder or multiple files (WAV, FLAC, MP3, OGG via `decodeAudioData`).
- Auto-assign in filename order; guess names from filenames (Kick, Snare, Bass, Vox...). User can rename, recolour and reassign.
- 16 input channels in v1, mono or stereo per stem.
- Transport: play, pause, stop, loop region, position scrubber. All sources start on the same `AudioContext.currentTime` for sample-accurate sync.
- Built-in test signals (pink noise, sweep) available on any channel so the app is usable with no stems.

## Libraries and scenes

- Channel library entry: name, HPF, gate, PEQ, compressor, (optionally) fader. Excludes preamp gain and source assignment, matching the console.
- Recall onto the selected channel from the Library tab.
- Scene: full snapshot of all channels and Main. Store, recall, rename, delete.
- Export/import libraries and scenes as JSON so team members can share presets.

## Practice scenarios

A scenario is data plus a check function:

```ts
interface Scenario {
  id: string;
  title: string;            // "The boomy bass"
  brief: string;            // what the tech hears and should fix
  setup(state: MixState): void;   // apply faults
  room?: RoomPreset;        // e.g. low-mid resonance at 125 Hz
  hints: string[];
  check(state: MixState, metrics: Metrics): { pass: boolean; feedback: string[] };
}
```

v1 scenarios:
1. **Hot gains:** preamp gains raised 12 to 18 dB, faders pulled way down. Pass when inputs peak in range and faders sit within -10 to +5 dB.
2. **Boomy bass:** room preset adds resonant low-mid build-up and bass channel has a low-mid boost. Pass when bass 100 to 250 Hz energy is reduced and non-bass channels have HPF engaged.
3. **Buried lead vocal:** dynamic vocal with no compression. Pass when vocal comp shows 3 to 8 dB GR on loud phrases and vocal sits above the band.
4. **HPF too high:** vocal HPF at 250 Hz, sounds thin. Pass when HPF is 70 to 150 Hz.
5. **Harsh singer:** 2.5 to 4 kHz peak. Pass when an HM cut is applied in that range.

Room simulation: a chain of peaking biquads (and optional short ConvolverNode with a generated impulse) after Main LR, enabled only in scenarios, with a visible "Room sim ON" badge.

## Persistence

- IndexedDB keys: `libraries`, `scenes`, `settings`, `practiceProgress`.
- Autosave current mix state (minus audio) every 5 s and on unload.

## Performance

- Target 16 channels at 48 kHz with < 30% CPU on a mid-range laptop.
- Keep worklets allocation-free in `process()`.
- Throttle UI meter drawing to requestAnimationFrame; one shared canvas per bank where possible.

## Accessibility and input

- Full keyboard: 1 to 8 select strip in bank, Q/W/E/R/T switch tabs, M mute, S PAFL, arrow keys nudge focused value, Shift for fine.
- Touch: drag faders and knobs; works on iPad Safari.

## Testing

- Unit: gain computer curve, fader taper, dB conversions, library recall excluding gain, scenario checks.
- Offline render test: run a channel through `OfflineAudioContext` with a known sine and assert compressor GR and HPF attenuation within tolerance.
- Playwright smoke: app loads, test signal plays, Sel changes screen, scene save/recall round-trips.

## Definition of done for each milestone

- Builds with no TypeScript errors, tests pass, works in latest Chrome and Firefox, README updated with what's new.
