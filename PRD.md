# PRD: Mixbench

A free, browser-based practice mixer for volunteer church and small-venue sound techs. It follows the workflow of an Allen & Heath SQ-series console so skills transfer to the real board, and plays real multitrack audio so you can train your ears at home.

## Problem

Volunteer sound techs get 30 to 60 minutes of soundcheck on a Sunday and no other time on the console. Many churches cannot record multitracks or leave gear set up. The official SQ MixPad app has an offline mode but makes no sound: you can learn the menus, not what compression, EQ or a high-pass filter do.

## Goals

1. Practice gain staging, HPF, EQ, gating and compression on real audio with a laptop and headphones.
2. Mirror the SQ workflow (Sel key, processing tabs, libraries, scenes) so practice transfers to the console.
3. Teach by doing: practice scenarios with common Sunday problems (boomy bass, hot gains, quiet lead vocal, harsh singer).
4. No install, no backend. A static site that works offline once loaded.

## Non-goals (v1)

- Controlling a real console over the network.
- Reading or writing real SQ show files.
- Monitor mixes, matrix, DCAs, FX rack beyond one reverb, Dante/routing pages.
- Mobile phone layout (tablet and laptop only).
- Bundling copyrighted audio.

## Users

- **Primary:** new volunteer on a church tech team learning an SQ5/SQ6/SQ7.
- **Secondary:** tech team leads training volunteers; anyone learning live mixing.

## Branding and legal

- The UI follows the SQ *layout and workflow* (screen with processing tabs, strips with Sel/Mute/PAFL, rotary for the selected parameter). It must use its own colours, typography and name.
- No Allen & Heath logos, wordmarks or product names in the UI or app name. README may say "inspired by the workflow of Allen & Heath SQ consoles; not affiliated".
- No bundled audio except generated test signals. Users load their own stems (e.g. the free Cambridge Music Technology multitrack library).

## Core user stories

1. As a tech, I drag a folder of stems onto the app, assign them to channels, press play and hear a mix.
2. I press Sel on a channel and see its Preamp, Gate, PEQ and Compressor tabs on the screen, like the console.
3. I watch input meters while adjusting gain so peaks land in a healthy range, then mix with faders near 0 dB.
4. I raise the HPF until a vocal goes thin, then back it off, and hear the difference in real time.
5. I set a vocal compressor and watch the gain reduction meter and transfer curve respond.
6. I save my settings for a lead vocalist to the channel library and recall them on a different channel. Preamp recall is optional and off by default, like the console's whole-channel library (Preamp, Name and Colour are optional recall items).
7. I save and recall scenes for a whole setup.
8. I load a practice scenario ("Boomy room", "Inputs too hot", "Vocal gets lost") and fix it, with hints and a check button.
9. I can A/B: bypass any processing block, or the whole channel, instantly.
10. I can solo (PAFL) a channel to hear it alone.
11. As a new tech, I can open a short explanation of any block (preamp, HPF, gate, PEQ, compressor, fader, PAFL, Main LR) that tells me what it is, why it's there, and what each control does, and I can follow guided tutorials that walk me through it on real audio.

## Fidelity rules

- Meters use console units: 0 on the meter = -18 dBFS, Pk lights at -3 dBFS. Gain staging advice is "peaks around 0 to +12".
- Processing order and names follow the console: Preamp (Gain 0 to +60, Trim, Pad, Pol), HPF (own block, 12/18/24 dB/oct), Gate, PEQ (LF/LM/HM/HF, width in octaves), Comp.
- Strip keys top to bottom: Mute, Sel, PAFL. Pan lives on the selected-channel knobs, not the strips. PAFL is one channel at a time by default, additive as an option.
- Surface mirrors the console: 48 input channels, 24 fader strips per layer, 6 layer keys A-F (factory layout: A = 1-24, B = 25-48, C-F unassigned). When 24 strips don't fit the window the strip area scrolls sideways (scrollbar, trackpad, wheel over a strip); red / yellow edge tabs point to muted or PAFL strips scrolled out of view; the layer keys and Main LR stay put.
- Deliberate differences: own look and name (legal), bar meters beside the Pk/signal LEDs, typed values, mouse wheel, keyboard shortcuts, edge tabs for off-screen muted or PAFL strips.

## Success criteria

- A new volunteer can load stems and hear a mix within 2 minutes, with no instructions.
- Every control on the Preamp, HPF, Gate, PEQ and Compressor tabs audibly does what the same control does on an SQ.
- Runs smoothly with 24 stereo/mono stems on a mid-range laptop in Chrome, Edge, Firefox and Safari. Unassigned channels cost nothing (no audio nodes until a source is assigned).

## Milestones

| # | Scope |
|---|-------|
| M1 | Audio engine, stem loading, 48 channels (24 strips per layer, layers A-F), faders, mute, pan, meters, Main LR, transport |
| M2 | Selected-channel screen: Preamp, HPF, PEQ, Compressor tabs with graphs and GR meter |
| M3 | Gate, PAFL, bypass/A-B, channel libraries (done: Library key opening a pop-up; whole-channel plus per-block Gate/PEQ/Comp libraries; Recall, Store New, Overwrite, Rename, Delete, Export/Import; factory presets), scenes (done: Scenes screen key, Store / Overwrite / Recall / Rename / Delete / reorder, Current and Next in the title bar, Ctrl+S and N, export / import), persistence (done: autosave and restore of the mix, last song's files kept in Cache Storage, New mix, Forget last song), Copy/Paste/Reset keys, 8-channel processing overview, assignable layers, gate/comp side-chain filters, comp parallel path |
| M4 | Practice scenarios, room simulation, hints, Learn panel (per-block explanations) |
| M5 | Polish: keyboard shortcuts, tablet touch, onboarding, guided tutorials, test-signal generator |

## Backlog

- **Learn panel and tutorials (user story 11).** Every processing tab and surface control gets a help entry: what the component is, its purpose in the chain, what each control does, typical starting values, common mistakes. Topics: signal flow, gain staging, pad and polarity, HPF, gate, PEQ, compressor, fader vs gain, pan, mute, PAFL, Main LR, metering. Guided tutorials walk through one task on the user's stems or test signals, highlighting the control to touch and checking the result ("Set gain on the kick", "Tame a dynamic vocal"). Content lives in data files.
- **Reopen last stems folder.** In Chrome and Edge, remember the last loaded folder via the File System Access API (directory handle in IndexedDB) so one click plus a permission prompt reloads it. Safari and Firefox keep the normal Load buttons.
- **Hosted song library.** Song packs backed by a JSON manifest (title, stem URLs, suggested channel order and names, licence and credit), downloaded and cached (Cache Storage) for offline use. Stems on static object storage with CORS (e.g. Cloudflare R2), never in this repo, compressed to Opus/MP3 (~60-90 MB per 16-track song). Licence-clean content only (Creative Commons sources, or recordings the church band agrees to share). Cambridge MT redistribution terms are unverified; do not host their stems without confirming. Still no backend.
- **Training course with levels.** Learn topics, tutorials and scenarios organised into levels: 1 Newcomer (what the desk does, signal flow, faders, mute, safe volume), 2 Beginner (gain staging, meters, HPF, PAFL), 3 Intermediate (EQ, compression, gate, a balanced mix), 4 Advanced (problem songs, room issues, vocal clarity, quick fixes), 5 Master (full Sunday run-through, scenes, libraries, training others). Each level has short lessons, tasks checked by the app and a level check. Progress is saved locally and can be exported. Content lives in data files. *Done: the Learn panel (Learn key, L) with levels 1 and 2 (8 lessons, live checks, level unlock, progress in localStorage `mixbench.course.v1`, export and reset; `src/course/`, `src/ui/course/`). Backlog: levels 3 to 5, and moving progress to IndexedDB with the other persistence.*
- **Church layout preset.** Recreate the user's real console layers (channel names, order, colours, layer split) and typical processing as a loadable preset, from photos of the board.

## Open questions

- Name: Mixbench (decided). Repo to be renamed to `mixbench`.
- Licence: MIT.
- Stem source: bring your own audio, plus a hosted library of licence-clean stems later (see Backlog). Open: which songs, and whether the church band can record multitracks to share.
