# PRD: FOH Trainer (working name)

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
6. I save my settings for a lead vocalist to the channel library and recall them on a different channel. Preamp gain is not recalled (matches the console).
7. I save and recall scenes for a whole setup.
8. I load a practice scenario ("Boomy room", "Hot gains", "Lead vocal buried") and fix it, with hints and a check button.
9. I can A/B: bypass any processing block, or the whole channel, instantly.
10. I can solo (PAFL) a channel to hear it alone.

## Success criteria

- A new volunteer can load stems and hear a mix within 2 minutes, with no instructions.
- Every control on the Preamp, HPF, Gate, PEQ and Compressor tabs audibly does what the same control does on an SQ.
- Runs smoothly with 16 stereo/mono stems on a mid-range laptop in Chrome, Edge, Firefox and Safari.

## Milestones

| # | Scope |
|---|-------|
| M1 | Audio engine, stem loading, 16 channels, faders, mute, pan, meters, Main LR, transport |
| M2 | Selected-channel screen: Preamp, HPF, PEQ, Compressor tabs with graphs and GR meter |
| M3 | Gate, PAFL, bypass/A-B, channel libraries, scenes, persistence |
| M4 | Practice scenarios, room simulation, hints |
| M5 | Polish: keyboard shortcuts, tablet touch, onboarding, test-signal generator |

## Open questions

- Final name.
- Licence: MIT.
- Whether to add a simple stem-pack downloader later, or keep it bring-your-own-audio.
