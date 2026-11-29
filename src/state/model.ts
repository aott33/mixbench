// Pure data types for the mix. No DOM or Web Audio in this file.

export type BandType = 'bell' | 'shelf';

export interface PreampState {
  gainDb: number; // -12..+60
  pad: boolean; // -20 dB
  polarity: boolean; // true = inverted
}

export interface HpfState {
  on: boolean;
  freq: number; // 20..2000 Hz
}

export interface GateState {
  on: boolean;
  thresholdDb: number; // -72..0
  depthDb: number; // 0..60
  attackMs: number; // 0.05..300
  holdMs: number; // 10..5000
  releaseMs: number; // 10..1000
}

export interface PeqBand {
  freq: number; // 20..20000
  gainDb: number; // -15..+15
  q: number; // 0.1..4
  type: BandType; // only LF (0) and HF (3) may be 'shelf'
}

export interface PeqState {
  on: boolean;
  bands: [PeqBand, PeqBand, PeqBand, PeqBand]; // LF, LM, HM, HF
}

export type Detector = 'peak' | 'rms';

export interface CompState {
  on: boolean;
  thresholdDb: number; // -46..+18
  ratio: number; // 1..Infinity (store Infinity as 100 for serialisation safety; >=100 means inf)
  attackMs: number; // 0.3..300
  releaseMs: number; // 100..2000
  makeupDb: number; // 0..18
  knee: 'hard' | 'soft';
  detector: Detector;
}

export type SourceKind = 'none' | 'stem' | 'pink' | 'sine' | 'sweep';

export interface ChannelState {
  id: number; // 0..15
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
}

export interface MainState {
  fader: number; // 0..1
  mute: boolean;
}

export type ScreenTab = 'preamp' | 'gate' | 'peq' | 'comp' | 'library';

/**
 * How the page splits between the touchscreen and the fader surface.
 * balanced: roughly even. mix: tall faders, screen collapses to a readout strip.
 * process: tall screen, compact strips.
 */
export type ViewMode = 'balanced' | 'mix' | 'process';
export const VIEW_MODES: readonly ViewMode[] = ['balanced', 'mix', 'process'];

export interface TransportState {
  playing: boolean;
  loop: boolean;
  duration: number; // seconds, longest loaded buffer
}

export interface UiState {
  selected: number; // selected channel id
  bank: 0 | 1; // 0 = ch 1-8, 1 = ch 9-16
  tab: ScreenTab;
  viewMode: ViewMode;
  /** PEQ / Comp graph fills the screen region (F, double-click on empty graph). */
  graphExpanded: boolean;
  /** PAFL mode. false (SQ default): pressing PAFL clears others. true: additive. */
  paflAdditive: boolean;
}

export interface MixState {
  channels: ChannelState[];
  main: MainState;
}

export interface AppState {
  mix: MixState;
  transport: TransportState;
  ui: UiState;
}

export const NUM_CHANNELS = 16;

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
    preamp: { gainDb: 0, pad: false, polarity: false },
    hpf: { on: false, freq: 80 },
    gate: { on: false, thresholdDb: -50, depthDb: 40, attackMs: 0.5, holdMs: 100, releaseMs: 150 },
    peq: {
      on: true,
      bands: [
        { freq: 100, gainDb: 0, q: 0.7, type: 'shelf' },
        { freq: 400, gainDb: 0, q: 1.0, type: 'bell' },
        { freq: 2500, gainDb: 0, q: 1.0, type: 'bell' },
        { freq: 8000, gainDb: 0, q: 0.7, type: 'shelf' },
      ],
    },
    comp: {
      on: false,
      thresholdDb: -10,
      ratio: 3,
      attackMs: 10,
      releaseMs: 200,
      makeupDb: 0,
      knee: 'soft',
      detector: 'peak',
    },
    mute: false,
    pafl: false,
    fader: 0, // -inf until a source is assigned
    pan: 0,
  };
}

export function defaultAppState(): AppState {
  return {
    mix: {
      channels: Array.from({ length: NUM_CHANNELS }, (_, i) => defaultChannel(i)),
      main: { fader: 0.75, mute: false },
    },
    transport: { playing: false, loop: true, duration: 0 },
    ui: { selected: 0, bank: 0, tab: 'preamp', viewMode: 'balanced', graphExpanded: false, paflAdditive: false },
  };
}
