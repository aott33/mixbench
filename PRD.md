# PRD: Mixbench

A free, browser-based practice mixer for volunteer church and small-venue sound techs. It follows the workflow of an Allen & Heath SQ-series console so skills transfer to the real board, and plays real multitrack audio so you can train your ears at home.

## Problem

Volunteer sound techs get 30 to 60 minutes of soundcheck on a Sunday and no other time on the console. Many churches cannot record multitracks or leave gear set up. The official SQ MixPad app has an offline mode but makes no sound: you can learn the menus, not what compression, EQ or a high-pass filter do.

## Goals

1. Practise gain staging, HPF, EQ, gating and compression on real audio with a laptop and headphones.
2. Mirror the SQ workflow (Sel key, processing pages, libraries, scenes) so practice transfers to the console.
3. Teach by doing: practice scenarios with common Sunday problems (boomy bass, hot gains, quiet lead vocal, harsh singer).
4. No install, no backend. A static site that works offline once loaded.

## Non-goals (v1)

- Controlling a real console over the network.
- Reading or writing real SQ show files.
- Monitor mixes, matrix, DCAs, FX rack, Dante/routing pages. Exception: one reverb (a post-fader FX send per channel, the FX page and an FX return strip), so volunteers can practise adding reverb to vocals.
- Phone and small-tablet layouts (desktop only).
- Bundling copyrighted audio.

## Users

- **Primary:** new volunteer on a church tech team learning an SQ5/SQ6/SQ7.
- **Secondary:** tech team leads training volunteers; anyone learning live mixing.

## Branding and legal

- The UI follows the SQ *layout and workflow* (screen with processing pages, strips with Sel/Mute/PAFL, rotary for the selected parameter). It uses its own colours, typography and name.
- No Allen & Heath logos, wordmarks or product names in the UI or app name. README may say "inspired by the workflow of Allen & Heath SQ consoles; not affiliated".
- No bundled audio except generated test signals. Users load their own stems (e.g. the free Cambridge Music Technology multitrack library).

## Core user stories

1. As a tech, I drag a folder of stems onto the app, they land on channels, I press play and hear a mix.
2. I press Sel on a channel and see its Preamp, HPF, Gate, PEQ and Compressor pages on the screen, like the console.
3. I watch input meters while adjusting gain so peaks land in a healthy range, then mix with faders near 0 dB.
4. I raise the HPF until a vocal goes thin, then back it off, and hear the difference in real time.
5. I set a vocal compressor and watch the gain reduction meter and transfer curve respond.
6. I save a lead vocal's settings to the channel library and recall them on another channel. Preamp, Name and Colour are optional recall items, off by default, as on the console.
7. I save and recall scenes for a whole setup.
8. I load a practice scenario ("Boomy room", "Inputs too hot", "Vocal gets lost") and fix it, with hints and a check button.
9. I can A/B: switch any processing block in and out instantly.
10. I can solo (PAFL) a channel to hear it alone.
11. As a new tech, I can open a short explanation of any block (what it is, why it is there, what each control does) and follow guided lessons on real audio.

## Fidelity rules

- Meters use console units: 0 on the meter = -18 dBFS, Pk lights at -3 dBFS. Gain staging advice is "peaks around 0 to +12".
- Processing order and names follow the console: Preamp (Gain 0 to +60, Trim, Pad, Pol), HPF (own block, 12/18/24 dB/oct), Gate, PEQ (LF/LM/HM/HF, width in octaves), Comp.
- Strip keys top to bottom: Mute, Sel, PAFL. Pan lives on the selected-channel knobs, not the strips. PAFL is one channel at a time by default, additive as an option.
- Surface: 48 input channels, 24 fader strips per layer, 6 layer keys A-F (factory layout: A = 1-24, B = 25-48, C-F unassigned; any strip can show any channel, set on the Setup screen). When 24 strips do not fit the window the strip area scrolls sideways; red / yellow edge tabs point to muted or PAFL strips scrolled out of view.
- Deliberate differences: own look and name, bar meters beside the Pk/signal LEDs, typed values, mouse wheel, keyboard shortcuts, edge tabs.

## Success criteria

- A new volunteer can load stems and hear a mix within 2 minutes, with no instructions.
- Every control on the Preamp, HPF, Gate, PEQ and Compressor pages audibly does what the same control does on an SQ.
- Runs smoothly with 24 stems on a mid-range laptop in Chrome. Unassigned channels cost nothing (no audio nodes until a source is assigned).

## Milestones

| # | Scope | Status |
|---|-------|--------|
| M1 | Audio engine, stem loading, 48 channels on layers A-F, faders, mute, pan, meters, Main LR, transport | Done |
| M2 | Selected-channel screen: Preamp, HPF, PEQ, Compressor pages with graphs and GR meter | Done |
| M3 | Gate, PAFL, block in/out, channel and block libraries, scenes, autosave with the last song kept, Copy/Paste/Reset, mute groups, 8-channel processing overview | Done. Assignable layers in the UI added (Setup > Layers). Side-chain filters (gate HPF/LPF, comp HPF) and the comp parallel Mix are on the Gate and Comp pages. |
| M4 | Practice scenarios, room simulation, hints, Learn cards | Done |
| M5 | Polish: keyboard shortcuts, onboarding, guided lessons, test-signal generator, tablet touch | Done except tablet touch; the course covers levels 1 to 3 |

## Backlog

- **Training course, levels 3 to 5.** The Learn panel (Learn key, L) has levels 1 Newcomer, 2 Beginner and 3 Intermediate (run on practice scenarios): short lessons checked live by the app, level unlock, progress saved locally with export and reset (`src/course/`, `src/ui/course/`). To come: 4 Advanced (gate, problem songs, room issues, vocal clarity, quick fixes), 5 Master (full Sunday run-through, scenes, libraries, training others).
- **Hosted song library.** Song packs (JSON manifest, stems downloaded and kept in Cache Storage) are built; loading from a link works today. To come: hosting licence-clean content on static object storage with CORS (e.g. Cloudflare R2), compressed to Opus/MP3, never in this repo. Creative Commons sources or recordings the church band agrees to share. Cambridge MT redistribution terms are unverified; do not host their stems without confirming.
- **Reopen last stems folder.** In Chrome and Edge, remember the last loaded folder via the File System Access API so one click plus a permission prompt reloads it. Other browsers keep the normal Load buttons.
- **Feedback without GitHub.** Bug and Feature open a popup form in the app instead of GitHub's issue page. A small Cloudflare Worker (free tier) files the GitHub issue with a token scoped to issues on this repo, with Turnstile and a length limit against spam. The popup says reports are public and asks for no personal details; no email field. Needs a Cloudflare account and a fine-grained token from the owner. Fallback if not: a form service that emails reports. Not urgent.
- **Church layout preset.** Recreate the user's real console layers (channel names, order, colours, layer split) and typical processing as a loadable preset, from photos of the board.

## Open questions

- Stem source: bring your own audio, plus a hosted library of licence-clean stems later (see Backlog). Which songs, and whether the church band can record multitracks to share.
