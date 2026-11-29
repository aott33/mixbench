# PRD: Mixbench

A free, open-source, browser-based practice mixer for volunteer church and small-venue sound techs. It works like an Allen & Heath SQ-series console so skills transfer directly to the real board, and it plays real multitrack audio so you can train your ears at home.

## Problem

Volunteer sound techs usually get 30 to 60 minutes of soundcheck on a Sunday and no other time on the console. Many churches (especially portable ones in schools) can't record multitracks or leave gear set up. The official SQ MixPad app has an offline mode, but it makes no sound, so you can learn the menus but not what compression, EQ or a high-pass filter actually do.

## Goals

1. Let a tech practice gain staging, HPF, EQ, gating and compression on real audio, anywhere, with only a laptop and headphones.
2. Mirror the SQ workflow (Sel key, processing tabs on a touchscreen, libraries, scenes) so practice transfers to the real console.
3. Teach by doing: built-in practice scenarios with common Sunday problems (boomy bass, hot gains, quiet lead vocal, harsh singer).
4. Zero install, zero backend. Static site, works offline once loaded.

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
8. I load a practice scenario ("Boomy room", "Hot gains", "Lead vocal buried") and fix it, with hints and a check button.
9. I can A/B: bypass any processing block, or the whole channel, instantly.
10. I can solo (PAFL) a channel to hear it alone.
11. As a new tech, I can open a short explanation of any block (preamp, HPF, gate, PEQ, compressor, fader, PAFL, Main LR) that tells me what it is, why it's there, and what each control does, and I can follow guided tutorials that walk me through it on real audio.

## Fidelity rules

- Meters use console units: 0 on the meter = -18 dBFS, Pk lights at -3 dBFS. Gain staging advice is "peaks around 0 to +12".
- Processing order and names follow the console: Preamp (Gain 0 to +60, Trim, Pad, Pol), HPF (own block, 12/18/24 dB/oct), Gate, PEQ (LF/LM/HM/HF, width in octaves), Comp.
- Strip keys top to bottom: Mute, Sel, PAFL. Pan lives on the selected-channel knobs, not the strips. PAFL is one channel at a time by default, additive as an option.
- Surface mirrors the console: 48 input channels, 24 fader strips per layer, 6 layer keys A-F (factory layout: A = 1-24, B = 25-48, C-F unassigned). When 24 strips don't fit the window the strip area scrolls sideways (scrollbar, trackpad, wheel over a strip, minimap over the strips); the layer keys and Main LR stay put.
- Deliberate differences: own look and name (legal), bar meters beside the Pk/signal LEDs, typed values, mouse wheel, keyboard shortcuts, on-screen hints, a minimap over the strips.

## Success criteria

- A new volunteer can load stems and hear a mix within 2 minutes, with no instructions.
- Every control on the Preamp, HPF, Gate, PEQ and Compressor tabs audibly does what the same control does on an SQ.
- Runs smoothly with 24 stereo/mono stems on a mid-range laptop in Chrome, Edge, Firefox and Safari. Unassigned channels cost nothing (no audio nodes until a source is assigned).

## Milestones

| # | Scope |
|---|-------|
| M1 | Audio engine, stem loading, 48 channels (24 strips per layer, layers A-F), faders, mute, pan, meters, Main LR, transport |
| M2 | Selected-channel screen: Preamp, HPF, PEQ, Compressor tabs with graphs and GR meter |
| M3 | Gate, PAFL, bypass/A-B, channel libraries (Library key opening a pop-up; whole-channel plus per-block Gate/PEQ/Comp libraries; Recall, Store New, Overwrite, Delete), scenes, persistence, Copy/Paste/Reset keys, 8-channel processing overview, assignable layers, gate/comp side-chain filters, comp parallel path |
| M4 | Practice scenarios, room simulation, hints, Learn panel (per-block explanations) |
| M5 | Polish: keyboard shortcuts, tablet touch, onboarding, guided tutorials, test-signal generator |

## Backlog

- **Learn panel and tutorials (user story 11).** Every processing tab and surface control gets a "?" that opens a plain-language explanation: what the component is, its purpose in the signal chain, what each control does, typical starting values, and common mistakes. Topics: signal flow overview, preamp gain and gain staging, pad and polarity, HPF, gate, PEQ (bands, Q, shelf vs bell), compressor (threshold, ratio, attack, release, knee, makeup, reading GR), fader vs gain, pan, mute, PAFL, Main LR, metering. Guided tutorials walk through one task step by step on the user's stems or test signals, highlighting the control to touch and checking the result (e.g. "Set gain on the kick", "Tame a dynamic vocal with the compressor"). Content lives in data files so it can be edited without touching UI code.
- **Reopen last stems folder (soon after MVP).** In Chrome and Edge, remember the last loaded folder via the File System Access API (directory handle kept in IndexedDB) so the user can reload it with one click plus a permission prompt. Safari and Firefox fall back to the normal Load buttons.
- **Built-in song library (planned feature).** A "Songs" menu backed by a JSON manifest (song title, stem URLs, suggested channel order and names, licence and credit). Picking a song downloads the stems, caches them (Cache Storage) for offline use, and assigns channels. Stems hosted on static object storage with CORS (e.g. Cloudflare R2), never in this repo, compressed to Opus/MP3 (~60-90 MB per 16-track song). Only licence-clean content: start with 2-3 songs whose licence allows redistribution (Creative Commons sources such as ccMixter, or recordings the user's church band agrees to share). Cambridge MT redistribution terms are unverified; do not host their stems without confirming. Still zero backend: static manifest plus static files.
- **Training course with levels.** Organise Learn topics, guided tutorials and practice scenarios into a course with levels a volunteer works through in order. Proposed levels: 1 Newcomer (what the desk does, signal flow, faders, mute, safe volume), 2 Beginner (gain staging, meters, HPF, PAFL), 3 Intermediate (EQ, compression, gate, building a balanced mix), 4 Advanced (problem songs, room issues, vocal clarity, quick fixes during a service), 5 Master (full Sunday run-through under time pressure, scenes, libraries, training others). Each level has short lessons, hands-on tasks checked by the app (same check functions as practice scenarios), and a level check to unlock the next. Progress is saved locally (IndexedDB `practiceProgress`) and can be exported, so a tech lead can see where a volunteer is. Level names and content live in data files so the team can rename or reorder them. Builds on the Learn panel (M4) and guided tutorials (M5).
- **Church layout preset.** Recreate the user's real console layers (channel names, order, colours, layer split) and typical processing as a loadable preset, from photos of the board.

## Open questions

- Name: Mixbench (decided). Repo to be renamed to `mixbench`.
- Licence: MIT.
- Stem source: decided to keep bring-your-own-audio and add a built-in song library of licence-clean stems (see Backlog). Open: which songs, and whether the church band can record multitracks to share.
