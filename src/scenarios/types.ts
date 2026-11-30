// Shared contract for practice scenarios: state the UI sets, faults the engine bakes, the phrase map checks read.
// The engine applies AppState.scenario (src/audio/); UI and course code only set it through the store.

export type ScenarioId =
  | 'hot-inputs'
  | 'boomy-room'
  | 'vocal-lost'
  | 'thin-vocal'
  | 'edgy-notes'
  | 'quiet-intro'
  | 'bright-vocal';

/** Hidden processing baked into the target stem (never shown on the controls). */
export type FaultSpec =
  /** Static peaking boost (boomy bass). */
  | { kind: 'peak'; freq: number; q: number; gainDb: number }
  /** Static high shelf (bright vocal). */
  | { kind: 'shelf'; freq: number; gainDb: number }
  /** Loud phrases jump out then sit low: upward expansion above the loud threshold, then a cut on loud phrases (vocal lost). */
  | { kind: 'loud-expand'; ratio: number; loudCutDb: number }
  /** Peaking boost that rises only on loud phrases (edgy loud notes). */
  | { kind: 'dyn-peak'; freq: number; q: number; maxGainDb: number }
  /** Gain dip on the soft phrases the fault picks (quiet intro). */
  | { kind: 'soft-dip'; dipDb: number };

/** Room after Main LR: peaking bands, plus an optional short generated reverb (0 = none). */
export interface RoomPreset {
  bands: { freq: number; q: number; gainDb: number }[];
  wet: number; // 0..1
}

/** Lives in AppState.scenario, outside `mix`, so it never reaches undo, autosave, scenes or mix files. */
export interface ScenarioState {
  id: ScenarioId;
  /** Where it was started from. */
  origin: 'practice' | 'course';
  /** 0-based target channel, pinned at setup; null for scenarios with no single target (hot-inputs). */
  target: number | null;
  /** stemId of the target channel at setup; the scenario ends if it changes. */
  stemId: string | null;
  faults: FaultSpec[];
  room: RoomPreset | null;
  /** Seed for random choices (fault frequency, etc.) so a run is repeatable. */
  seed: number;
}

/** [start, end] in stem seconds. */
export type Seg = [number, number];

/**
 * Phrase map of the target stem, from the clean audio. `soft` is the set the soft-dip fault actually dips
 * when that fault is present. Checks classify meter frames by transport position against these.
 */
export interface PhraseMap {
  duration: number;
  phrases: Seg[];
  loud: Seg[];
  soft: Seg[];
}

export type ScenarioStatus = 'idle' | 'preparing' | 'ready' | 'error';
