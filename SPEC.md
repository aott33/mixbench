# Technical Spec: Mixbench

Read alongside PRD.md.

## Stack

- Vite + TypeScript (strict), plain DOM and CSS.
- Web Audio API. AudioWorklet for gate and compressor DSP.
- Canvas 2D for meters, EQ curve and compressor transfer curve.
- localStorage (guarded, `src/state/storage.ts`) for the autosaved mix, scenes, libraries and practice progress. The last song's source files are kept in Cache Storage so a reload can play again; nothing else is stored.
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
    screen/            Touchscreen: tabs Preamp, HPF, Gate, PEQ, Comp, Library
    widgets/           Knob, fader, meter, value box, graph canvases
  practice/
    scenarios.ts       Scenario definitions and checks
  main.ts
```

## Signal flow per input channel (matches SQ order)

```
source (AudioBufferSourceNode, mono or stereo)
 -> Preamp (GainNode: gain 0 to +60 dB + trim -24 to +24 dB + pad), Polarity (GainNode x -1)
 -> [input meter tap]
 -> HPF (own block: 2x BiquadFilterNode highpass sections + a first-order stage inside the gate
    worklet; 20 Hz to 2 kHz, 12/18/24 dB/oct Butterworth, on/off)
 -> Gate (AudioWorklet)
 -> PEQ (4x BiquadFilterNode: LF shelf/bell/HPF, LM bell, HM bell, HF shelf/bell/LPF)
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

### Level scale
- Every meter on the screen and surface reads in console units: 0 on the meter = -18 dBFS, +18 = full scale (see `src/ui/meterscale.ts`). Zones: green below 0, yellow 0 to +12, red above +12. A Pk lamp lights when the peak hold reaches -3 dBFS. Gain staging advice: peaks around 0 to +12.
- Gate and compressor thresholds are stored in the same console units; `ChannelStrip` converts to dBFS before posting to the worklets. Engine meters stay in dBFS.

### Preamp
- Gain: 0 to +60 dB in 1 dB steps (0.5 dB fine with the mouse), default 0 dB. On load, the files loaded together are trimmed as one song: the loudest stem peaks at -24 dBFS (-6 on the meter) and the others keep their natural level below it, so each channel needs its own gain, like mics on a real console. A single file or test signal peaks at -30 dBFS.
- Trim: -24 to +24 dB digital trim after the preamp, default 0. Applied in the same ramped gain stage.
- "Pad" toggle (-20 dB) and "Pol" (polarity invert) buttons.
- Input meter shows peak with hold on the console scale above.

### HPF (own block and tab, between Preamp and Gate)
- 20 Hz to 2 kHz, logarithmic control. On/off button. Slope 12, 18 or 24 dB/oct (default 12), all Butterworth (-3 dB at the cutoff).
- 12 = one biquad (Q 0.7071). 24 = two cascaded biquads (Q 0.5412 and 1.3066). 18 = a Q 1.0 biquad plus a first-order section, which runs inside the gate worklet because Web Audio has no first-order biquad; its cutoff glides with a 10 ms time constant. Unused biquad sections park at 5 Hz so slope changes are click-free. Note BiquadFilterNode takes highpass/lowpass Q in dB (Butterworth = -3.01 dB).
- Response graph on its own tab; the PEQ graph shows the HPF as a separate dashed line, not summed into the PEQ curve.

### Gate (worklet)
- Threshold -72 to +18 dB (console units), depth 0 to 60 dB, attack 50 µs to 300 ms, hold 10 ms to 5 s, release 10 ms to 1 s.
- Side chain HPF/LPF. Gate state LED. GR meter displays 0 to -30 dB.

### PEQ
- 4 bands. Freq 20 Hz to 20 kHz, gain ±15 dB. Width shown and edited in octaves, 1.5 oct (widest) to 1/9 oct (narrowest); the model stores Q with Q = sqrt(2^N) / (2^N - 1), default 1 oct (Q 1.414). LF selectable Shelf / Bell / HPF, HF selectable Shelf / Bell / LPF; the HPF/LPF types are 12 dB/oct Butterworth with no gain or width control.
- Curve drawn by summing `getFrequencyResponse()` of each biquad. The channel HPF is drawn as a separate dashed line (`getHpfResponse`).
- Tap/drag a band point on the graph to adjust freq and gain.

### Compressor (worklet)
A custom worklet rather than DynamicsCompressorNode: SQ-style controls and an accurate gain reduction readout.
- Threshold -46 to +18 dB (console units), ratio 1:1 to inf:1, attack 30 µs to 300 ms, release 50 ms to 2 s, make-up gain ("Gain") 0 to +18 dB.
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
|  [Preamp][HPF][Gate][PEQ][Comp][Library]  Selected: Ch 3 Vox |
|  Large graph + parameter value boxes, rotary-style edit      |
+--------------------------------------------------------------+
|  8 fader strips per bank: name/colour, meter, Sel, PAFL,     |
|  Mute, pan, fader                    | Main LR fader + meter |
+--------------------------------------------------------------+
```

- Pressing Sel on a strip makes it the selected channel; the screen header shows its name and colour.
- Value boxes: click to focus, scroll or drag to change, double-click to type, Alt-click to reset. The rotary at the right end of the screen keys edits the focused value (the console's touch-and-turn).
- Dark theme, own colour palette. Channel colours user-selectable.

## Stems and channels

- Drag-and-drop a folder, files or a zip (WAV, FLAC, MP3, OGG via `decodeAudioData`), or use the Songs dialog (local files, links to song packs, test signals).
- Auto-assign in filename order; guess names from filenames (Kick, Snare, Bass, Vox...). User can rename, recolour and reassign.
- 16 input channels in v1, mono or stereo per stem.
- Transport: play, pause, stop, loop region, position scrubber. All sources start on the same `AudioContext.currentTime` for sample-accurate sync.
- Built-in test signals (pink noise, sweep) available on any channel so the app is usable with no stems.

## Libraries and scenes

- Four libraries, as on the console: whole channel (HPF, gate, PEQ, comp, pan, plus Preamp, Name and Colour as optional recall items, off by default), Gate, PEQ (carries the HPF with it) and Comp. Source assignment, fader, mute and PAFL are never part of an entry.
- The Library key at the top of the knob panel opens the whole-channel library on the Preamp / HPF pages and the block library on the Gate, PEQ and Comp pages; each of those block heads also has a Lib key. The pop-up lists Factory and User entries with Recall, Store new, Overwrite, Rename, Delete (user entries only) and Export / Import. Recall is one undo step.
- Code: `src/library/` (entry types, pure store / overwrite / rename / delete / recall / validate / file functions, factory presets, user list in localStorage `mixbench.libraries.v1`), `src/ui/library/` (pop-up, Lib keys).
- Scene: a full mix file (`exportMix`) plus name, id and saved time, in an ordered list of up to 50 (`src/state/scenes.ts`). Store new ("Scene N"), Overwrite, Recall (one undo step; recalls everything, PAFL excluded as it is not saved), Rename, Delete (asks first), Move up/down. The current scene is the last stored or recalled; the title bar shows "Current" (with a dot once the desk differs) and "Next" (the following scene) instead of the file name while scenes exist. The Scenes screen key opens the list (`src/ui/scenes/`); Up/Down select, Enter recalls, Ctrl/Cmd+S stores over the current scene, N recalls the next.
- Export/import libraries and scenes as JSON so team members can share presets. A scenes file is `app: mixbench, kind: scenes`; each scene's mix is validated like a mix import and appended to the list. Library file: `{ app: 'mixbench', kind: 'library', version: 1, savedAt, entries }`; import validates and clamps every entry like a mix import and merges by entry id.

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

Scenarios describe the sound and the mix, never the singer or player: people may practise on their own team's recordings.

v1 scenarios:
1. **Inputs too hot:** preamp gains raised 12 to 18 dB, faders pulled way down. Pass when no channel hits Pk, input peaks sit at 0 to +12 and faders sit within -10 to +5 dB.
2. **Boomy room:** the room preset adds a low-mid build-up and the bass has a low-mid boost. Pass when the bass is cut at least 3 dB somewhere in 100 to 250 Hz and non-bass channels have the HPF in.
3. **Vocal gets lost:** a dynamic vocal with no compression, low against the band in loud parts. Pass when the VOX 1 comp shows 3 to 8 dB GR on loud phrases and the vocal sits above the band.
4. **Vocal sounds thin:** vocal HPF at 250 Hz. Pass when the HPF is 70 to 150 Hz.
5. **Edgy loud notes:** a 2.5 to 4 kHz peak on loud phrases. Pass when a narrow HM cut of at least 2 dB sits in that range.
6. **Quiet intro:** the vocal is clear in full sections but hard to hear in soft ones. Pass when the comp evens it out (GR on loud phrases, make-up Gain added) and soft phrases reach a usable level against the band.
7. **Bright high voice:** upper mids and highs a little bright on a higher voice. Pass when an HM or HF cut of 2 to 4 dB sits in 4 to 8 kHz (bell or shelf) with no cut below 2 kHz.

Room simulation: a chain of peaking biquads (and optional short ConvolverNode with a generated impulse) after Main LR, enabled only in scenarios, with a visible "Room sim ON" badge.

## Persistence

- localStorage keys (prefix `mixbench.`): `mix.v1` (autosaved mix), `scenes.v1`, `libraries.v1`, `course.v1`, plus per-viewer view mode and strip meters.
- Autosave (`src/state/persist.ts`): the mix as a mix file plus selected channel, layer, tab and view mode, written every 5 s while something changed and on pagehide / page hidden. On startup the saved mix is restored (no undo step) instead of the worship preset; a save that cannot be read is ignored with a toast. More > New mix resets every channel to the desk defaults, keeping stems on their channels (one undo step).
- Last song (`src/songs/lastsong.ts`): the files of each load (local, zip or link) replace the previous song in Cache Storage `mixbench-last-song-v1` when they total 1.5 GB or less (`navigator.storage.persist()` is requested once). On startup a restored mix that references stems reloads them from there and reattaches by file name; otherwise the "Load these stems to hear them" message appears. More > Forget last song clears the cache. Everything degrades silently where Cache Storage is unavailable.

## Performance

- Target 16 channels at 48 kHz with < 30% CPU on a mid-range laptop.
- Keep worklets allocation-free in `process()`.
- Throttle UI meter drawing to requestAnimationFrame; one shared canvas per bank where possible.

## Accessibility and input

- Full keyboard: 1 to 8 select a strip, Q/W/E/R/T/Y switch tabs, M mute, S PAFL, arrow keys nudge the focused value (Shift = fine). `?` opens the shortcuts sheet.
- Touch: drag faders and knobs; works on iPad Safari.

## Testing

- Unit: gain computer curve, fader taper, dB conversions, library recall excluding gain, scenario checks.
- Offline render test: run a channel through `OfflineAudioContext` with a known sine and assert compressor GR, gate depth, preamp sum and HPF attenuation per slope (-3 dB at fc, ~24/36/48 dB at fc/4) within tolerance.
- Playwright smoke: app loads, test signal plays, Sel changes screen, scene save/recall round-trips.

## Definition of done for each milestone

- Builds with no TypeScript errors, tests pass, works in latest Chrome and Firefox, README updated with what's new.
