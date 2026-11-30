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

/**
 * Course Level 4 scenarios whose faults and room exist (catalog.ts) but whose text, checks and progress
 * entries come with the lessons. Fold them into ScenarioId then; the catalog functions already take both.
 */
export type Level4ScenarioId = 'muddy-vocal' | 'snare-spill' | 'ringing-room' | 'problem-song' | 'quick-fixes';

/** One hidden fault, without its timing. */
export type FaultKind =
  /** Static peaking boost (boomy bass). */
  | { kind: 'peak'; freq: number; q: number; gainDb: number }
  /** Static high shelf (bright vocal). */
  | { kind: 'shelf'; freq: number; gainDb: number }
  /** Loud phrases jump out then sit low: upward expansion above the loud threshold, then a cut on loud phrases (vocal lost). */
  | { kind: 'loud-expand'; ratio: number; loudCutDb: number }
  /** Peaking boost that rises only on loud phrases (edgy loud notes). */
  | { kind: 'dyn-peak'; freq: number; q: number; maxGainDb: number }
  /** Gain dip on the soft phrases the fault picks (quiet intro). */
  | { kind: 'soft-dip'; dipDb: number }
  /**
   * Another stem mixed into the target, low-passed and delayed, as a nearby mic picks it up (kick in the
   * snare mic). `gainDb` omitted: the engine sets it from a hit analysis of both clean stems so the median
   * kick-only spill peak lands just under the soft snare hits (Threshold alone cannot separate them).
   */
  | { kind: 'spill'; fromStemId: string; gainDb?: number; lpfHz: number; delayMs: number }
  /**
   * A sustained ring at one frequency (a ringing room heard by one mic): a narrow band-pass in a feedback
   * loop. Steady tones at `freq` come out `gainDb` louder; the tone decays over about `decayS` (RT60).
   */
  | { kind: 'ring'; freq: number; q: number; gainDb: number; decayS: number };

/**
 * Hidden processing baked into a stem (never shown on the controls). With `fromS` the fault starts at that
 * song position: clean before it, ramped in over FROM_RAMP_S (1 s), full after.
 */
export type FaultSpec = FaultKind & { fromS?: number };

/** Faults on a stem other than the scenario's target (a second channel with its own problem). */
export interface StemFaults {
  /** 0-based channel, pinned at setup. */
  target: number;
  /** stemId of that channel at setup; the faults are skipped if it changes. */
  stemId: string;
  faults: FaultSpec[];
}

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
  /** Faults on other stems, baked alongside the target's and dropped with them when the scenario ends. */
  extraFaults?: StemFaults[];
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

/** Onset times (stem seconds) of the hits a gate check compares, from the clean stems. */
export interface GateHitMap {
  /** Target (snare, or tom) hits that must open the gate. */
  snare: number[];
  /** Spill-source (kick) hits with no target hit within 80 ms, that must not open it. */
  kickOnly: number[];
  /** The stretch of the song the gate simulation runs over (most hits of both kinds). */
  section: Seg;
  /** The spill level the engine baked (dB), resolved from the analysis when the fault left it out. */
  spillGainDb: number;
}

/** What the gate simulation reports for one set of channel settings. */
export interface GateSimResult {
  /** Share (0..1) of target hits in the section where the gate opens (within 3 dB) within 10 ms. */
  snareOpenShare: number;
  /** Share (0..1) of kick-only hits in the section that open it. */
  kickOpenShare: number;
  /** Median over target hits of the mean gate gain (dB, 0 = open) from 20 to 120 ms after the onset. */
  tailDb: number;
  /** tailDb >= TAIL_OK_DB (-3): the snare tail is not cut short. */
  tailOk: boolean;
  /** Hits counted in the section. */
  snareCount: number;
  kickCount: number;
}
