# CLAUDE.md

Browser-based practice mixer modelled on the workflow of an Allen & Heath SQ console. Read PRD.md for the why and SPEC.md for the how before starting work.

## Rules

- Build milestone by milestone (M1 to M5 in PRD.md). Finish and test one before starting the next.
- TypeScript strict. No `any` unless commented why.
- Audio DSP lives in `src/audio/`. UI never touches AudioNodes directly; it changes state in `src/state/store.ts`, and the engine applies it.
- Ramp every audio parameter change (`setTargetAtTime`). No zipper noise, no clicks on mute.
- Worklet `process()` must not allocate.
- Do not add Allen & Heath logos, names or trademarked artwork to the UI. Mirror the layout and workflow only.
- Do not commit audio files other than tiny generated test fixtures.
- Keep dependencies minimal. Ask before adding anything heavy.

## Commands

- `npm run dev` start dev server
- `npm test` unit tests (Vitest)
- `npm run test:e2e` Playwright smoke
- `npm run build` production build to `dist/`

## Verifying audio work

For any DSP change, add or update an OfflineAudioContext test that checks the numbers (GR, filter attenuation, levels). Do not rely on "it sounds right".
