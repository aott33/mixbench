import type { ScenarioState } from '../scenarios/types';
// Mix data types. Dynamics thresholds are console meter units (0 = -18 dBFS); the engine converts to dBFS.
import type { MuteGroup } from './mutegroups';
import { defaultLayers, type Layers } from './layers';

/** LF band: shelf | bell | hpf. HF band: shelf | bell | lpf. LM/HM: bell only. */
export type BandType = 'bell' | 'shelf' | 'hpf' | 'lpf';

export type HpfSlope = 12 | 18 | 24;
export const HPF_SLOPES: readonly HpfSlope[] = [12, 18, 24];

export interface PreampState {
  gainDb: number; // 0..+60 (1 dB steps on the console)
  trimDb: number; // -24..+24 digital trim after the preamp
  pad: boolean; // -20 dB
  polarity: boolean; // true = inverted ("Pol")
}

export interface HpfState {
  on: boolean;
  freq: number; // 20..2000 Hz
  slope: HpfSlope; // dB/oct
}

export interface GateState {
  on: boolean;
  thresholdDb: number; // -72..+18 console units (0 = -18 dBFS)
  depthDb: number; // 0..60
  attackMs: number; // 0.05..300
  holdMs: number; // 10..5000
  releaseMs: number; // 10..1000
  /** Side-chain filters on the detector only (the audio path is untouched). */
  scHpfOn: boolean;
  scHpfFreq: number; // GATE_SC_HPF range, Hz
  scLpfOn: boolean;
  scLpfFreq: number; // GATE_SC_LPF range, Hz
}

export interface PeqBand {
  freq: number; // 20..20000
  gainDb: number; // -15..+15 (ignored for hpf/lpf)
  /**
   * Bell Q. The UI shows and edits width in octaves (1.5 oct widest to 1/9 oct
   * narrowest, so Q 0.92..12.97); see octavesToQ / qToOctaves in audio/dsp/math.ts.
   */
  q: number;
  type: BandType; // only LF (0) may be 'shelf' | 'hpf'; only HF (3) may be 'shelf' | 'lpf'
}

export interface PeqState {
  on: boolean;
  bands: [PeqBand, PeqBand, PeqBand, PeqBand]; // LF, LM, HM, HF
}

export type Detector = 'peak' | 'rms';

export interface CompState {
  on: boolean;
  thresholdDb: number; // -46..+18 console units (0 = -18 dBFS)
  ratio: number; // 1..Infinity (store Infinity as 100 for serialisation safety; >=100 means inf)
  attackMs: number; // 0.03..300 (30 us to 300 ms)
  releaseMs: number; // 50..2000
  makeupDb: number; // 0..18, labelled "Gain" on the console
  knee: 'hard' | 'soft';
  detector: Detector;
  /** Side-chain HPF on the detector only (the audio path is untouched). */
  scHpfOn: boolean;
  scHpfFreq: number; // COMP_SC_HPF range, Hz
  /** Parallel path: wet (compressed) share of the output, 0..100 %. 100 = normal compression. */
  mix: number;
}

/** Side-chain filter ranges and defaults (Hz). */
export const GATE_SC_HPF = { min: 20, max: 5000, def: 120 } as const;
export const GATE_SC_LPF = { min: 100, max: 20000, def: 8000 } as const;
export const COMP_SC_HPF = { min: 20, max: 2000, def: 100 } as const;

export type SourceKind = 'none' | 'stem' | 'pink' | 'sine' | 'sweep';

export interface ChannelState {
  id: number; // 0..NUM_CHANNELS-1
  name: string;
  color: string; // CSS colour
  source: SourceKind;
  stemId: string | null; // key into engine's buffer map when source === 'stem'
  stereo: boolean;
  preamp: PreampState;
  hpf: HpfState;
  gate: GateState;
  peq: PeqState;
  comp: CompState;
  mute: boolean;
  pafl: boolean;
  fader: number; // 0..1 fader position (see faderPosToDb)
  pan: number; // -1..1
  /** FX send level in dB, post-fader (post-mute). FX_SEND_OFF_DB or below = -inf (off). Max +10. */
  fxSendDb: number;
}

export interface MainState {
  fader: number; // 0..1
  mute: boolean;
}

/** The one reverb (see audio/fx.ts). Generated impulse; the return is filtered before its fader. */
export interface ReverbState {
  decayS: number; // RT60, REVERB_RANGES.decayS
  preDelayMs: number;
  hpfHz: number; // return high-pass (12 dB/oct)
  lpfHz: number; // return low-pass (12 dB/oct)
}

export interface FxState {
  reverb: ReverbState;
  /** FX return fader, 0..1 position (same taper as the channel faders). */
  returnFader: number;
  returnMute: boolean;
  /** Listen key on the FX return strip. Not saved in mix files or scenes, like channel PAFL. */
  returnPafl: boolean;
}

/** FX send at or below this is -inf (off). JSON has no -Infinity, so the model keeps a finite floor. */
export const FX_SEND_OFF_DB = -90;
export const FX_SEND_MAX_DB = 10;

/** Control ranges for the reverb (import clamps to these, the FX page edits within them). */
export const REVERB_RANGES = {
  decayS: { min: 0.3, max: 6 },
  preDelayMs: { min: 0, max: 200 },
  hpfHz: { min: 20, max: 1000 },
  lpfHz: { min: 1000, max: 20000 },
} as const;

export function defaultFx(): FxState {
  return {
    reverb: { decayS: 1.8, preDelayMs: 20, hpfHz: 150, lpfHz: 8000 },
    returnFader: 0.75, // 0 dB
    returnMute: false,
    returnPafl: false,
  };
}

/**
 * Processing screen pages: the selected channel's pages in signal order (keys Q W E R T) and the
 * 8-channel overview (O). 'library' is kept for old saved mixes.
 */
export type ScreenTab = 'preamp' | 'hpf' | 'gate' | 'peq' | 'comp' | 'overview' | 'library';

/**
 * How the page splits between the touchscreen and the fader surface.
 * balanced: roughly even. mix: tall faders, screen collapses to a readout strip.
 * process: tall screen, compact strips.
 */
export type ViewMode = 'balanced' | 'mix' | 'process';
export const VIEW_MODES: readonly ViewMode[] = ['balanced', 'mix', 'process'];

/**
 * Which screen the screen keys under the touchscreen show. 'processing' is the
 * selected-channel processing screen (pages = ScreenTab); 'meters' is the
 * all-channels meter page; 'scenes' the scene list; 'fx' the reverb; 'setup' the Setup screen
 * (Layers view). The other console screens are not in Mixbench yet.
 */
export type ScreenPage = 'processing' | 'meters' | 'scenes' | 'fx' | 'setup';

export interface TransportState {
  playing: boolean;
  loop: boolean;
  duration: number; // seconds, longest loaded buffer
}

/**
 * Strip metering style. bars: bar meters beside the fader (Mixbench default).
 * desk: only the Pk / signal LEDs, as on the console's fader strips.
 */
export type StripMeters = 'bars' | 'desk';
export const STRIP_METERS: readonly StripMeters[] = ['bars', 'desk'];

/** Copy / Paste / Reset key armed on the surface (see state/clipboard.ts). */
export type ArmedKey = 'copy' | 'paste' | 'reset' | null;

export interface UiState {
  selected: number; // selected channel id
  /** Fader layer shown on the strips: 0 = A .. 5 = F (see state/layers.ts). */
  layer: number;
  tab: ScreenTab;
  viewMode: ViewMode;
  /** PEQ / Comp graph fills the screen region (F, double-click on empty graph). */
  graphExpanded: boolean;
  /** PAFL mode. false (SQ default): pressing PAFL clears others. true: additive. */
  paflAdditive: boolean;
  /** Strip meters: bar meters or desk-style LEDs only. Remembered per viewer. */
  stripMeters: StripMeters;
  /** Which of Copy / Paste / Reset is armed; the next Sel press acts on that channel. */
  armed: ArmedKey;
  /** Screen chosen with the screen keys under the touchscreen. */
  screen: ScreenPage;
  /** Real-time analyser drawn behind the PEQ curve. */
  rta: boolean;
}

/**
 * Recall safes: blocks a scene recall leaves as they are on the desk. A desk setting stored with
 * the mix (mix files, autosave), never recalled from a scene. Preamp = Gain, Trim, Pad and Pol.
 */
export interface RecallSafeState {
  preamp: boolean;
}

/** On for new desks and for files saved before the safe existed. */
export function defaultRecallSafe(): RecallSafeState {
  return { preamp: true };
}

export interface MixState {
  channels: ChannelState[];
  main: MainState;
  /** Which channel each strip slot of each layer shows; part of the mix so presets can set it. */
  layers: Layers;
  /** Mute groups (soft keys on the console). Empty by default. */
  muteGroups: MuteGroup[];
  /** The reverb and its return strip. */
  fx: FxState;
  /** Scene recall safes (Scenes page). */
  recallSafe: RecallSafeState;
}

export interface AppState {
  mix: MixState;
  transport: TransportState;
  ui: UiState;
  /** Running practice scenario; outside `mix` so it never reaches undo, autosave, scenes or mix files. */
  scenario: ScenarioState | null;
}

/** Input channels (the console has 48). The surface shows 24 per layer, 6 layers. */
export const NUM_CHANNELS = 48;

/** Bell Q for a 1 octave wide band: sqrt(2) / (2 - 1). The default width. */
export const DEFAULT_BAND_Q = Math.SQRT2;

export const CHANNEL_COLORS = [
  '#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#6e56cf', '#d6409f',
  '#8d8d8d', '#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#6e56cf',
];

export function defaultChannel(id: number): ChannelState {
  return {
    id,
    name: `Ch ${id + 1}`,
    color: CHANNEL_COLORS[id % CHANNEL_COLORS.length] ?? '#8d8d8d',
    source: 'none',
    stemId: null,
    stereo: false,
    // Gain 0 dB: stems arrive trimmed to about -30 dBFS (-12 on the meter), so
    // the tech has to add gain, like on a real stagebox.
    preamp: { gainDb: 0, trimDb: 0, pad: false, polarity: false },
    hpf: { on: false, freq: 80, slope: 12 },
    gate: {
      on: false,
      thresholdDb: -40,
      depthDb: 40,
      attackMs: 0.5,
      holdMs: 100,
      releaseMs: 150,
      scHpfOn: false,
      scHpfFreq: GATE_SC_HPF.def,
      scLpfOn: false,
      scLpfFreq: GATE_SC_LPF.def,
    },
    peq: {
      on: true,
      bands: [
        { freq: 100, gainDb: 0, q: DEFAULT_BAND_Q, type: 'shelf' },
        { freq: 400, gainDb: 0, q: DEFAULT_BAND_Q, type: 'bell' },
        { freq: 2500, gainDb: 0, q: DEFAULT_BAND_Q, type: 'bell' },
        { freq: 8000, gainDb: 0, q: DEFAULT_BAND_Q, type: 'shelf' },
      ],
    },
    comp: {
      on: false,
      thresholdDb: 0, // console 0 = -18 dBFS
      ratio: 3,
      attackMs: 10,
      releaseMs: 200,
      makeupDb: 0,
      knee: 'soft',
      detector: 'peak',
      scHpfOn: false,
      scHpfFreq: COMP_SC_HPF.def,
      mix: 100,
    },
    mute: false,
    pafl: false,
    fader: 0, // -inf until a source is assigned
    pan: 0,
    fxSendDb: FX_SEND_OFF_DB,
  };
}

export function defaultAppState(): AppState {
  return {
    mix: {
      channels: Array.from({ length: NUM_CHANNELS }, (_, i) => defaultChannel(i)),
      main: { fader: 0.75, mute: false },
      layers: defaultLayers(NUM_CHANNELS),
      muteGroups: [],
      fx: defaultFx(),
      recallSafe: defaultRecallSafe(),
    },
    transport: { playing: false, loop: true, duration: 0 },
    ui: {
      selected: 0,
      layer: 0,
      tab: 'preamp',
      viewMode: 'balanced',
      graphExpanded: false,
      paflAdditive: false,
      stripMeters: 'bars',
      armed: null,
      screen: 'processing',
      rta: true,
    },
    scenario: null,
  };
}
