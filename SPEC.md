# Technical Spec: Mixbench

Read alongside PRD.md.

## Stack

- Vite + TypeScript (strict), plain DOM and CSS.
- Web Audio API. AudioWorklet for gate, compressor and meter DSP.
- Canvas 2D for meters, EQ curve and compressor transfer curve.
- localStorage (guarded, `src/state/storage.ts`) for the autosaved mix, scenes, libraries and course progress. The last song's source files are kept in Cache Storage so a reload can play again; nothing else is stored.
- Vitest for unit tests (DSP maths, state, serialization). Playwright for e2e: smoke, live engine, OfflineAudioContext DSP renders, UI.
- Deploys as a static site to GitHub Pages.

## Project layout

```
src/
  audio/
    engine.ts          AudioContext, transport, Main LR, PAFL bus, RTA analyser
    channel.ts         Channel strip node graph + parameter setters
    fx.ts              The one reverb: generated impulse, convolver crossfade, FX return
    dsp/               Pure kernels: compressor, gate, meter, HPF designs, biquad, maths
    worklets/          AudioWorklet entries (compressor, gate, meter)
    testsignals.ts     Pink noise, sine, sweep
  state/               Mix types, store with undo, mix file export / import, autosave, scenes, layers, mute groups
  library/             Channel and block libraries: model, pure ops, factory entries, user store
  songs/               Song packs: manifest, loader, Cache Storage copies, zip reading, last song
  course/              Lessons as data, live checks, meter history, progress
  learn/cards.ts       Learn card text
  presets/worship24.ts Default desk layout
  ui/
    surface/           Strips, layer keys, FX return, Main LR, top bar, keyboard
    screen/            Touchscreen: chain column, Preamp, HPF, Gate, PEQ, Comp pages, overview
    chanpanel/         Knob panels beside the screen
    widgets/           Knob, fader, meter, value box, rotary, button
    fx/                FX page (screen key FX)
    screenkeys/, softkeys/, meters/, scenes/, setup/, library/, songs/, course/, learn/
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
 -> [FX send tap post-fader, pre-pan (GainNode, -inf to +10 dB) -> FX bus]
```

Main LR: GainNode fader, master meter, then destination. When any PAFL is active, the destination hears the PAFL bus instead of Main (headphone solo behaviour).

All parameter changes use `setTargetAtTime` (time constant ~10 ms) to avoid zipper noise.

## Processing details

### Level scale
- Every meter reads in console units: 0 on the meter = -18 dBFS, +18 = full scale (`src/ui/meterscale.ts`). Zones: green below 0, yellow 0 to +12, red above +12. A Pk lamp lights when the peak hold reaches -3 dBFS. Gain staging advice: peaks around 0 to +12.
- Gate and compressor thresholds are stored in the same console units; `ChannelStrip` converts to dBFS before posting to the worklets. Engine meters stay in dBFS.

### Preamp
- Gain: 0 to +60 dB in 1 dB steps (0.5 dB fine with the mouse), default 0 dB. On load, the files loaded together are trimmed as one song: the loudest stem peaks at -24 dBFS (-6 on the meter) and the others keep their natural level below it, so each channel needs its own gain, like mics on a real console. A single file or test signal peaks at -30 dBFS.
- Trim: -24 to +24 dB digital trim after the preamp, default 0. Applied in the same ramped gain stage.
- Pad (-20 dB) and Pol (polarity invert) keys.
- Input meter shows peak with hold on the console scale above.

### HPF (own block and page, between Preamp and Gate)
- 20 Hz to 2 kHz, logarithmic control. In/out key. Slope 12, 18 or 24 dB/oct (default 12), all Butterworth (-3 dB at the cutoff).
- 12 = one biquad (Q 0.7071). 24 = two cascaded biquads (Q 0.5412 and 1.3066). 18 = a Q 1.0 biquad plus a first-order section, which runs inside the gate worklet because Web Audio has no first-order biquad; its cutoff glides with a 10 ms time constant. Unused biquad sections park at 5 Hz so slope changes are click-free. BiquadFilterNode takes highpass/lowpass Q in dB (Butterworth = -3.01 dB).
- Response graph on its own page; the PEQ graph shows the HPF as a separate fill, not summed into the PEQ curve.

### Gate (worklet)
- Threshold -72 to +18 dB (console units), depth 0 to 60 dB, attack 50 µs to 300 ms, hold 10 ms to 5 s, release 10 ms to 1 s.
- Side-chain filters on the detector only: SC HPF 20 Hz to 5 kHz and SC LPF 100 Hz to 20 kHz, 12 dB/oct, each with its own In key (off by default). They stop, say, the kick opening a tom gate; the audio path is untouched. Open lamp. GR meter 0 to -30 dB.
- Taught in course Level 4 ("Snare gate", on kick spill in the snare mic).

### PEQ
- 4 bands. Freq 20 Hz to 20 kHz, gain ±15 dB. Width shown and edited in octaves, 1.5 oct (widest) to 1/9 oct (narrowest); the model stores Q with Q = sqrt(2^N) / (2^N - 1), default 1 oct (Q 1.414). LF selectable Shelf / Bell / HPF, HF selectable Shelf / Bell / LPF; the HPF/LPF types are 12 dB/oct Butterworth with no gain or width control.
- Curve drawn by summing `getFrequencyResponse()` of each biquad. The channel HPF is drawn separately (`getHpfResponse`).
- Drag a band marker on the graph for freq and gain, wheel over it for width, double-click to reset gain. RTA (1/3-octave, from an AnalyserNode tapped post-PEQ) behind the curve.

### Compressor (worklet)
A custom worklet rather than DynamicsCompressorNode: SQ-style controls and an accurate gain reduction readout.
- Threshold -46 to +18 dB (console units), ratio 1:1 to inf:1, attack 30 µs to 300 ms, release 50 ms to 2 s, make-up gain ("Gain") 0 to +18 dB.
- Detector: Peak or RMS (RMS window ~10 ms). Soft knee toggle (6 dB knee width).
- Side-chain HPF on the detector, 20 Hz to 2 kHz, 12 dB/oct, with its own In key (off by default), so kick and bass do not pump the comp. Stereo-linked for stereo channels.
- Mix (parallel compression) 0 to 100 %, default 100 % (normal compression). Inside the worklet: out = (1 - m) * dry + m * wet, sample-aligned (no look-ahead), m smoothed per sample (10 ms). Make-up Gain applies to the wet path only, so Mix 0 % is exactly the dry signal and Gain balances the compressed signal against it. The GR meter shows the wet path's GR. The transfer graph adds a dashed blended curve while Mix is below 100 %; the chain block shows "Mix 50%".
- Posts gain reduction (dB) to the main thread via `port.postMessage` at ~30 Hz.
- Screen shows: transfer curve with a live dot, GR meter, GR history strip (last 5 s).

Gain computer (dB domain), with x = detector level, T = threshold, R = ratio, W = knee width:
- x < T - W/2: y = x
- |x - T| <= W/2: y = x + (1/R - 1) * (x - T + W/2)^2 / (2W)
- x > T + W/2: y = T + (x - T)/R
- GR = y - x, smoothed with separate attack and release one-pole coefficients.

### FX (one reverb)
Mixbench has one reverb, not an FX rack (`src/audio/fx.ts`).

```
FX bus (every channel's FX send, stereo)
 -> Pre-delay (DelayNode, 0 to 200 ms)
 -> ConvolverNode (impulse generated at runtime) x2 for crossfades
 -> Return HPF (20 Hz to 1 kHz) -> Return LPF (1 to 20 kHz), 12 dB/oct Butterworth
 -> Mute -> [meter] -> [PAFL tap -> PAFL bus] -> FX return fader -> Main LR bus
```

- Model: `mix.fx = { reverb: { decayS, preDelayMs, hpfHz, lpfHz }, returnFader, returnMute, returnPafl }`, defaults 1.8 s, 20 ms, 150 Hz, 8 kHz, return at 0 dB. Per channel `fxSendDb`: -90 or lower is -inf (JSON has no -Infinity), up to +10 dB, default off. The send is post-fader, so post-mute, like an FX send on the console.
- Impulse: independent noise for L and R under an exponential envelope that is 60 dB down at Decay (RT60), cut at 1.1 x Decay with short fades, normalised to unit energy per side so Decay does not change the level. A Decay change builds a new impulse (edits within 60 ms coalesce) in a second ConvolverNode and crossfades (time constant 30 ms); the old one is released 0.4 s later. Nothing is shipped.
- FX return strip beside Main LR (they share one panel): name, PAFL, Mute, meter (post-mute, pre-fader, console units), fader. PAFL follows the channel rule (one at a time unless Add) and is not saved. A mute group can include the FX return (`fx: true`); the worship preset's FX group mutes it.
- FX page (screen key FX): Decay, Pre-delay, HPF and LPF with a decay graph, the selected channel's FX send (Sel picks the channel), the return level and meter.
- Saved in mix files, scenes and autosave; older files without FX load the defaults. Copy / Paste / Reset carry the FX send; libraries do not.
- Offline tests (`e2e/fx-dsp.spec.ts`): send 0 dB returns a tail, -inf and return mute return nothing, RT60 (Schroeder T20) within 20 % of Decay, pre-delay onset, return HPF/LPF about 24 dB two octaves out, no step at a Decay crossfade.

### Metering (worklet)
One meter worklet per tap, reporting peak and RMS every ~33 ms. Peak hold 1.5 s. A tap that reads only silence stops posting until signal returns.

### Fader taper
Map 0..1 fader position to dB with an SQ-like curve: 0 dB at ~75% travel, +10 dB at top, -inf at bottom. Show the value in dB.

### Processing overview
- An Overview page of the processing screen (`ui.tab = 'overview'`, key O, Overview key at the top of the chain column; `src/ui/screen/tab-overview.ts`). It shows the 8 strips of the bank that holds the selected channel: strips are grouped in banks of 8 within a layer (`bankOf` in `src/state/layers.ts`). When the selected channel is not on the shown layer, the first layer that holds it is used.
- Bank keys (1-8, 9-16, 17-24, labelled by channel range) Sel the first strip of their bank. Sel, layer keys and 1 to 8 / , . move the overview with the selection.
- Each column: number and name on the scribble colour, Gain, HPF (In, freq), Gate (In, open lamp, GR), a small PEQ curve with the HPF fill, Comp (In, GR bar) and the input meter in console units. Columns with no source are dim; empty strips are blank.
- Touching a block Sels that channel and opens its page; touching the name only Sels it. The column model is pure (`overview-model.ts`). Curves come from `peqResponseDb` / `hpfResponseDb` and are recomputed only when that channel's PEQ or HPF changes; meters, lamps and GR redraw at meter rate only when a value moves.
- The page is saved with the autosaved ui fields; older saves without it load as before.

## UI layout (desktop, 1100 px minimum)

```
+------------------------------------------------------------------------------+
| Top bar: transport, scrubber, now loaded, PAFL chip, Songs, Learn, view, More |
+-----------+------------------------------------------------+-------+---------+
| Selected- | Touchscreen: title bar (channel, page, scenes)  | Main  | PEQ     |
| channel   | chain column | Preamp / HPF / Gate / PEQ / Comp | LR    | knobs   |
| knobs     |------------------------------------------------| meter |         |
|           | Screen keys (Processing, Meters, Scenes ...) | rotary |         |
+-----------+------------------------------------------------+-------+---------+
| Copy Paste Reset | Soft keys (PFL Clear, mute groups)            | FX | Main LR |
| Layer keys A-F   | 24 strips: number, name, Mute, Sel, PAFL, meters, fader | ret | fader |
+------------------------------------------------------------------------------+
```

- Three view modes (Balanced, Mix, Process) split the height between the screen and the faders; the page never scrolls.
- Learn panel: Course and Practice are tabs in its header. Under 1760 px it floats over the right end of the middle row (38vw, 420 to 520 px); from 1760 px it is a 460 px column. Either way it reaches down over the empty end of the soft key row and stops above the strips. Esc or its collapse key folds it to a 30 px tab.
- Closing the Learn panel (its close key, the Learn key, L) or folding it does not stop what runs: a practice scenario, or the current lesson's setup, scenario and timed steps, keep going and the check keeps running on the course timer, so a fix made with the panel closed counts. A lesson with nothing of its own running (no setup, scenario or steps) ends on close as before. While something runs with the panel fully closed, a chip beside Room sim names it ("Practice: Boomy room", "Lesson: Quick fixes", plus "Step 2 of 3, 7 s" while a timed step is live; the title truncates at 1100 px); it opens the panel on its tab, and the Learn key stays lit. A pass with the panel closed toasts ("Practice passed: Boomy room.", "Lesson done: Snare gate."), the chip shows Done for 3 s and goes, and progress is saved as usual. Out of sight (closed or folded), a step's cue, a miss or a time-out comes as a toast. Ways to stop: Stop on the Practice tab, Reset lesson, another lesson or scenario, the other tab, or a new song. Scenario protections and guards apply open or closed.
- Pressing Sel on a strip makes it the selected channel; the screen title bar shows its name and colour.
- Value boxes: click to focus, scroll or drag to change, double-click to type, Alt-click to reset. The rotary at the right end of the screen keys edits the focused value (the console's touch-and-turn).
- Dark theme, own colour palette. Channel colours come from the desk preset.

## Stems and channels

- Drag-and-drop a folder, files or a zip (WAV, FLAC, MP3, OGG, M4A, AIFF via `decodeAudioData`), or use the Songs dialog (local files, links to song packs, test signals).
- Stems land on the channel whose name fits the file (Kick -> "Kick") on a labelled desk, else in filename order. The user can rename and reassign.
- 48 input channels, mono or stereo per stem.
- Transport: play, pause, stop, loop, position scrubber. All sources start on the same `AudioContext.currentTime` for sample-accurate sync.
- Built-in test signals (pink noise, 1 kHz sine, sweep) so the app is usable with no stems.

## Layers (Setup screen)

- `MixState.layers`: 6 layers x 24 strip slots, each a 0-based channel id or null (`src/state/layers.ts`). Part of the mix, so it goes through mix files, scenes, autosave and undo. A channel may sit on several layers or strips. Factory layout A = 1-24, B = 25-48, C-F empty.
- The Setup screen key opens Setup > Layers (`src/ui/setup/`): layer keys A-F (they also switch the surface), a 3 x 8 grid of strips, and a channel list (1-48 or None) for the touched strip. Reset layer (the desk preset's layers if it defines any, else the factory slots), Copy layer and Paste layer (clipboard kept for the session). Every change is one undo step (`src/state/layeredit.ts`); the surface redraws from the store.
- Import is tolerant: no `layers` (older files) gives the factory layout; in a damaged table unreadable slots become empty and missing layers get factory slots, with a warning.
- Slot encoding stays numeric. A future strip type (an FX return) would widen `LayerSlot` with an object such as `{ kind: 'fxret', n }` and teach `isLayerSlot` / `sanitizeLayers` about it; numbers and null keep their meaning, so old saves still load.
- Desk presets may carry `layers` (1-based channel numbers); the shipped presets do not, and applying one leaves the layers alone.
- A practice scenario does not block layer edits; like any other practice edit, Stop gives the layers from before the start back.

## Libraries and scenes

- Four libraries, as on the console: whole channel (HPF, gate, PEQ, comp, pan, plus Preamp, Name and Colour as optional recall items, off by default), Gate, PEQ (carries the HPF with it) and Comp. Source, fader, mute and PAFL are never part of an entry.
- The Library key on the knob panel opens the whole-channel library on the Preamp / HPF pages and the block library on the Gate, PEQ and Comp pages; those block heads also have a Lib key. The pop-up lists Factory and User entries with Recall (one undo step), Store new, Overwrite, Rename, Delete and Export / Import. User entries live in localStorage `mixbench.libraries.v1`.
- Scene: a full mix file plus name, id and saved time, in an ordered list of up to 50 (`src/state/scenes.ts`). Store new ("Scene N"), Overwrite, Recall (one undo step; PAFL is not saved), Rename, Delete (asks first), Move up/down. The title bar shows "Current" (with a dot once the desk differs) and "Next" while scenes exist.
- Recall safe (`MixState.recallSafe`, Scenes page key "Preamp" next to "Recall safe", lit green when on; on by default): a recall leaves every channel's Preamp (Gain, Trim, Pad, Pol) as it is and sets everything else (`recallMix` in `src/state/scenes.ts`). Store still stores the Preamp, so with the safe off a recall sets it. The changed dot ignores Preamp while the safe is on. The safe is a desk setting, as on the console's scene filters: it is saved with the mix (mix files, autosave, undo) so a file carries the desk as it was set up, and older files load with it on. A scene stores it too, but a recall never changes it. The key waits like Store while a scenario or run-through holds the mix. The Scenes screen key opens the list; Up/Down select, Enter recalls, Ctrl/Cmd+S stores over the current scene, N recalls the next.
- Libraries and scenes export and import as JSON (`app: mixbench`, `kind: library | scenes`). Every imported entry or scene is validated and clamped like a mix import; library entries merge by id, scenes append.

## Practice scenarios

Learn panel, Practice tab (`src/ui/practice/`): pick a scenario, Start, Hint (three, gentle to direct), Stop. Course Level 3 runs scenarios 2, 7, 5, 3, 6 as lessons; Level 4 runs 8 to 11, then Quick fixes (course only, not on the Practice tab). Only one runs at a time. The scenario keys are numbered; the picked one also shows its title.

- Data and text: `src/scenarios/catalog.ts`. Checks and setup: `src/scenarios/checks.ts`. Start/stop and mix protection: `src/scenarios/controller.ts`. Contract: `src/scenarios/types.ts`.
- State: `AppState.scenario` (outside `mix`, so never in undo, autosave, scenes or mix files). While one runs, autosave keeps the mix from before it started, undo cannot step past the start, and scene store/recall, mix import, New mix and desk presets are blocked. Stop puts the mix back.
- Hidden faults: when a scenario starts, the engine analyses the target stem into phrases (`src/audio/scenario/analyse.ts`) and renders a faulted copy in an OfflineAudioContext (`bake.ts`), which plays in place of the stem. Controls stay flat; only ears, meters and the RTA show the fault. Nothing generated is shipped.
- Phrases: 50 ms RMS hops, 300 ms smoothing, active above max - 35 dB, phrases at least 0.5 s with gaps under 250 ms merged. Runs over 3 s are split where the level moves between loud and soft, then into ~2 s blocks, so vocals with bleed still have phrases. Loud: within 4 dB of the 80th percentile phrase level (and at least the top 40%). Soft: 8 dB or more under it; with the soft-dip fault, the dipped phrases.
- Targets: bass (channel named Bass, then stem name, then SynBs) and lead vocal (VOX 1, then stem name, then one lead-named channel). No match: the scenario says what it needs.
- Level 4 targets: the snare (channel named Snare, then a snare stem, then Tom/OH when its stem is a tom) with a Kick channel (named, then stem) for the spill; Problem song needs the lead vocal and the bass.
- Dynamics checks use the course meter history (40 s window) classified by transport position, counting only frames after the last change to the target's comp, fader or PEQ. "Keep the band up": fails if a band channel is newly muted or the band faders drop more than 6 dB on average.
- Text describes the sound and the mix, never the person: people may practise on their own team's recordings.

Scenarios (meters in console units):
1. **Inputs too hot:** each stem's gain set so its peak lands at +18 (over Pk), faders at -28 dB. Pass: no Pk, peaks -6 to +12, faders -10 to +5.
2. **Boomy room:** room sim (+5 dB at 125 Hz, +3 dB at 250 Hz, short reverb) and a hidden +6 dB low-mid peak on the bass. Pass: bass PEQ response at least 3 dB down somewhere in 100 to 250 Hz, and the HPF in on every channel except the bass and Kick.
3. **Vocal gets lost:** hidden expansion then -4 dB on loud phrases. Pass: comp in, median GR 3 to 8 dB on loud phrases, the vocal no more than 3 dB under the loudest other channel there, band kept up.
4. **Vocal sounds thin:** vocal HPF set to 250 Hz, 24 dB/oct (visible). Pass: HPF in at 80 to 150 Hz.
5. **Edgy loud notes:** hidden +7 dB peak at 2.6 to 3.9 kHz (Q 4) only on loud phrases. Pass: HM cut of 2 dB or more at 2.5 to 4 kHz, Width 1/2 oct or narrower.
6. **Quiet intro:** hidden -10 dB on the soft phrases (opening ones first). Pass: median GR 3 to 8 dB on loud phrases, make-up Gain +3 dB or more, soft phrases no more than 6 dB under the band, band kept up.
7. **Bright vocal:** hidden +3.5 dB high shelf at 5 kHz. Pass: HM or HF cut of 2 to 4 dB with Freq 4 to 8 kHz, and no PEQ band cut below 2 kHz by centre Freq (the HPF does not count).

Level 4 scenarios (`checks.ts`, Level 4 block; thresholds are named constants there):

8. **Muddy vocal:** hidden +6 dB low-mid peak (250 to 450 Hz, Q 1.4) and a -4 dB shelf at 2.5 kHz on the vocal; its HPF is put out (visible). Pass, in order: HPF in at 80 to 150 Hz; PEQ in; response at the hidden peak -2.5 dB or lower; nothing from 150 to 600 Hz cut deeper than 8 dB; power mean of the response over 2.5 to 5 kHz between +1.5 and +6 dB (HM bell or HF shelf).
9. **Snare spill:** the Kick stem mixed into the snare, low-passed at 1.5 kHz, 2 ms late, at a level the engine sets so Threshold alone cannot pass. Pass, in order: Gate in, Depth 15 dB or more; at least 3 playing seconds since the last Preamp, HPF or Gate change on the snare; then the gate simulation (`EngineApi.scenarioGateSim`, the real gate kernel over the baked stem with the channel's Preamp, HPF and Gate) shows kick-only hits opening it 10 % of the time or less, snare hits opening it 90 % of the time or more, and the snare tail kept (-3 dB or better from 20 to 120 ms). SC HPF in is not a rule: on the spill design no Threshold passes without it (offline test), so the numbers force it; the hints name it.
10. **Ringing room:** a hidden ring on the vocal (500 Hz to 2 kHz, Q 30, +9 dB, 0.6 s decay) and the live room (+2 dB at 3 kHz, more reverb). Pass: PEQ in; response at the ring -5 dB or lower; an octave either side no deeper than -1.5 dB (1/3 oct or narrower); the vocal fader no more than 3 dB under where it started.
11. **Problem song:** one stem channel (not a vocal or the bass, outside the vocal's bank when one is) has its Gain set so its peak lands at +18; the vocal fader is 8 dB down (floor -40); a hidden +6 dB peak at 125 to 200 Hz on the bass (`extraFaults`). The check reports only the highest open problem: no stem channel at Pk, then the hot channel's peaks -6 to +12, then 3 s of loud vocal phrases after the last vocal change, the band kept up and the vocal within 3 dB of the loudest other channel there, then a bass cut of 3 dB or more in 100 to 250 Hz. The order is taught, not enforced.
12. **Quick fixes** (course only): no hidden faults; see Course Level 4.

Room simulation (`src/audio/room.ts`): three ramped peaking biquads and an optional ConvolverNode with an impulse generated at runtime, after the Main LR meter, so the meter shows the desk's output. PAFL does not pass through the room, like headphones at a real desk. A "Room sim ON" chip shows in the top bar while it is on.

## Persistence

- localStorage keys (prefix `mixbench.`): `mix.v1` (autosaved mix), `scenes.v1`, `libraries.v1`, `course.v1`, plus per-viewer view mode and strip meters.
- Autosave (`src/state/persist.ts`): the mix as a mix file plus selected channel, layer, page and view mode, written every 5 s while something changed and on pagehide. On startup the saved mix is restored (no undo step); a save that cannot be read is ignored with a toast. More > New mix resets every channel to the desk defaults, keeping stems on their channels (one undo step).
- Last song (`src/songs/lastsong.ts`): the files of each load replace the previous song in Cache Storage `mixbench-last-song-v1` when they total 1.5 GB or less. On startup a restored mix that references stems reloads them from there by file name; otherwise a "Load these stems to hear them" toast appears. More > Forget last song clears the cache. Without Cache Storage nothing is kept.
- Last stems folder (`src/songs/folder.ts`, Chrome and Edge only): a folder loaded with Songs > Load folder… (`showDirectoryPicker`) or dropped (`DataTransferItem.getAsFileSystemHandle`) keeps its `FileSystemDirectoryHandle` in IndexedDB `mixbench-folders` once its stems load. "Reopen <folder>" in the Songs dialog, on the welcome card and on the "Load these stems" toast asks for read permission in the click, then loads the folder's audio files and zips through `ctx.loadFiles` like any load. Denied or missing: "Can't open that folder. Load it again." and the handle is forgotten. Browsers without the API show none of this.

## Course mechanics (Levels 4 and 5)

- Lessons as data in `src/course/levels.ts`; `scenarioLesson({ level, scenario, ... })` runs one practice scenario at any level.
- Timed steps (`src/course/steps.ts`, one mechanism for Level 4 "Quick fixes" and the Level 5 run-through): a lesson built with `stepsLesson` runs `steps` in order. A step waits until the song reaches its position (`at`) and its `when` holds, then fires: its setup (a visible mix change, a scenario, a cue) is applied and its clock starts (playing seconds by default). It passes when its check holds (`holdS`), or misses at `limitS`: `repeat` takes the change back and fires it again on the next pass of the song, `fail` stops the run ("Time ran out on {step}."). On a pass the tech's fix stays (`keep`), the user's mix comes back (`restore`) or the setup carries on (`carry`). Undo cannot step back past a fired step. Limits are named constants: quick fixes 15/10/5 s, run-through fault 90 s, hand it on 4 min.
- Status line: `CheckResult.cue` shows at once; hints wait 20 s, or 8 s inside a live timed step. `CheckResult.step` carries "step n of m", the label and the seconds left for the panel.
- Desk events: scene store/recall/export, library store/recall/export and progress export are emitted after they succeed (`src/course/signals.ts`) and join the lesson events, with a `reset` event when a channel's processing returns to defaults. Checks also read the scene list and the user library (`LessonHistory.desk`), read only.
- Protection: step setups use the scenario controller (`startStepSetup` / `endStepSetup`, layered on a running scenario), and a run-through lesson's setups block scenes and mix actions with "Finish this part of the run first." `endScenarioKeep` ends a scenario and keeps the tech's edits.
- Blind lessons (`blind`, `scenarioPool`): the course picks a scenario that can run on the desk (never Boomy room, and not the last pick), hides its name and every check hint except the wait lines, and names the problem (never its values) when time runs out.
- ChangeStamps keep a second stamp for Preamp, HPF and Gate changes (`lastInputChangeMs`); `playedSince` gives playing seconds since a moment.

## Course Level 4 (Advanced)

"Vocal clarity, the gate, a ringing room, a problem song, quick fixes." Lessons in `src/course/levels.ts` (Level 4 block):

1. **Clear vocal** runs Muddy vocal. 2. **Snare gate** runs Snare spill. 3. **Ringing room** runs Ringing room (the task does not name the vocal: finding it with PAFL is part of the lesson). 4. **Problem song** runs Problem song.
5. **Quick fixes** (`src/course/quickfixes.ts`) is a timed-step lesson that holds the mix as a run-through. Three events while the song plays, each firing at a share of the song (25, 55, 85 %) and limited in playing seconds (`QUICK_FIX_*_LIMIT_S`):
   - Channel over Pk (15 s): a band stem channel outside the selected channel's bank gets Gain +15 dB, at least enough to peak at +18. Fixed when its Gain is back within 3 dB of where it was (or lower) and it shows no Pk for 3 playing seconds after the last Gain change.
   - Vocal drops out (10 s): VOX 1 is muted. Fixed when it is not muted (own mute or a group).
   - Cue (5 s): the cue line shows at once and the band is opened first. Fixed when every assigned non-vocal channel is muted (channel mutes or a group) and VOX 1 is not.
   A missed event is taken back and fires again on the next pass; the tech's fixes stay. A song shorter than the events' spacing simply fires them on later passes.
- The Learn panel's status row shows "Step n of m: label" for a lesson with steps, with the seconds left while a timed step is live.

## Course Level 5: Master (`src/course/level5.ts`)

Five lessons on the worship desk, in this order (layers and the vocal chain come before scenes, because a scene stores both). Meters in console units. On "Nowhere" the MC (ch 20) has no audio, so MC is checked by fader and mute only. Scenes are matched by name, first match in list order: walk `/walk/`, song `/song/`, talk `/talk|mc|speak|sermon/`.

1. **Layers for the service** (`l5-service-layers`): one of layers C to F holds every stem channel and MC, with VOX 1 and MC on neighbouring strips in one bank of 8; then a layer key to that layer and Sel on VOX 1 there. A "Copy layer on A, Paste layer on {L}" hint shows while the layer holds only VOX 1 and MC.
2. **Your vocal chain** (`l5-vocal-chain`): the latest Channel library store from VOX 1 (still in the user library) has HPF in at 80 to 150 Hz and the Comp in; a Comp entry is stored; a `reset` of VOX 1 after that store; a recall of the entry onto VOX 1 after the reset, with HPF, PEQ, Comp and pan equal to the entry; Gain set again (peak 0 to +12, no Pk, judged only on what played since the last Preamp, HPF or Gate change); the Comp entry recalled on the backing vocal (VOX 2 with a stem, else another vocal stem; skipped with none) with an equal Comp.
3. **Scenes for the service** (`l5-service-scenes`): Walk-in, Song and Talk exist and were stored or overwritten in the lesson. Walk-in: every vocal stem muted, FX muted, a band stem open. Song: no stem muted, FX open, VOX 1 FX Send above -90 and fader -10 to +5. Talk: every stem muted, FX muted by a mute group, MC unmuted at -10 to +5 (the worship VOX group holds MC, so the vocals mute on their own keys). Mute means the channel's key or a group. The list runs Walk-in, Song, Talk, and they are recalled in that order after the last store (other recalls may come between).
4. **Sunday run-through** (`l5-sunday-run`, `runthrough`): needs the three scenes ("Store Walk-in, Song and Talk first (lesson 3).") and Recall safe Preamp on ("Turn on Recall safe Preamp on the Scenes screen."), so the soundcheck gains live through every later recall. Five timed steps; a missed limit fails the run ("Time ran out on {step}. Reset lesson to run it again."); hints show after 8 s.
   1. Soundcheck (180 s, fires on a Song recall): two band stems get the hot-inputs gain (peak at +18). Pass: every stem -6 to +12, no Pk, faders -10 to +5. The tech's gains stay: the recall safe keeps them through the later recalls, so nothing is stored.
   2. Walk-in (30 s): Walk-in recalled, playing, the Walk-in rules hold on the live desk.
   3. Song 1 (fires on a Song recall): a hidden fault from `runThroughFault` (edgy lead vocal, or boomy bass, no room) starting at `midSongFromS` (40 % in), baked at the recall during the clean part. The limit is the playing time to the onset plus 90 s (`StepEffect.limitS`). Pass: a change to the target's PEQ, comp or fader after the onset; the fix (edgy: the Level 3 HM rule; boomy: PEQ 3 dB down somewhere in 100 to 250 Hz); the target unmuted with its fader within 6 dB of the step start, the band kept up, no Pk. Hints never name the fault: "Something changed partway through the song. What stands out now?", then after 30 s "PAFL the lead vocal, then the bass. Open PEQ with RTA on." The scenario ends keeping the fix (`endScenarioKeep`). Scene keys say "Finish this part of the run first." while steps 1 and 3 hold the mix.
   4. Talk (20 s, then held 3 s): the Talk rules on the live desk, by recall or mute group keys.
   5. Song 2 (20 s to recall, then held 20 s): Song recalled, nothing muted, FX open, no Pk.
5. **Hand it on** (`l5-hand-on`, blind): a scenario picked from hot-inputs, thin-vocal, bright-vocal, edgy-notes, vocal-lost and quiet-intro (Boomy room stays out), no title, wait lines only, 4 playing minutes from ready; on time-out the panel names the problem, never its values. Then the handover pack, in any order and also before the fix: a scenes export holding Walk-in, Song and Talk, a library export with a user Channel entry, and a progress export (asked for as cues, since blind lessons hide hints). The check stops at the download events.

Timed steps: a step's `enter` may return `limitS` to time that firing in place of the step's own limit (`withRunLimit`, `liveLimitS`); `StepEnv.positionS` is the transport position at the firing.

## Performance

- Target 24 channels at 48 kHz with < 30% CPU on a mid-range laptop.
- Worklets are allocation-free in `process()`.
- Drawing runs on one shared requestAnimationFrame loop at about 30 fps; only visible meters are drawn.

## Accessibility and input

- Full keyboard: 1 to 8 select a strip, Q W E R T switch pages, O the overview, M mute, S PAFL, arrow keys nudge the focused value (Shift = fine), L the Learn panel, V the view mode. `?` opens the shortcuts sheet.
- Every key has an accessible name; the "?" Learn cards carry the explanations (no native tooltips).

## Testing

- Unit: gain computer curve, fader taper, dB conversions, library recall excluding gain, lesson checks, serialization, songs.
- Offline render test: run a channel through `OfflineAudioContext` with a known sine and assert compressor GR, gate depth, preamp sum and HPF attenuation per slope (-3 dB at fc, ~24/36/48 dB at fc/4) within tolerance. Side-chain checks (`e2e/sidechain-dsp.spec.ts`): the gate SC HPF keeps a 60 Hz burst from opening the gate while 2 kHz still opens it, the comp SC HPF cuts GR on a bass-heavy signal, Mix 0 % equals the input within 0.1 dB with GR still metered, 50 % sits at the linear blend, 100 % matches the plain compressor, and Mix moves do not click.
- Offline render test for the reverb: see FX above.
- Playwright: smoke, live engine, and UI specs (surface, screen, layout, libraries, scenes, songs, course, persistence, consistency).

## Definition of done for each milestone

- Builds with no TypeScript errors, tests pass, works in latest Chrome, README updated with what's new.
