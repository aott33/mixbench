// Parameter descriptors for the selected channel. Ranges follow SPEC.md.
// Each factory takes the channel index so boxes bind to the selected channel.
import type { AppState, ChannelState } from '../../state/model';
import type { ParamDesc, ToggleDesc } from '../widgets/valuebox';

export const RATIO_VALUES: readonly number[] = [1, 1.5, 2, 3, 4, 6, 8, 10, 20, 100];

export const BAND_NAMES = ['LF', 'LM', 'HM', 'HF'] as const;

// ---- Formatters -------------------------------------------------------------

export function fmtDbSigned(v: number, dec = 1): string {
  const s = v.toFixed(dec);
  return v > 0 ? '+' + s : s === '-0.0' || s === '-0' ? '0' + s.slice(2) : s;
}
export function fmtDb(v: number, dec = 1): string {
  return v.toFixed(dec);
}
export function fmtFreq(v: number): string {
  if (v >= 1000) return (v / 1000).toFixed(v >= 10000 ? 1 : 2);
  return v >= 100 ? v.toFixed(0) : v.toFixed(1);
}
export function freqUnit(v: number): string {
  return v >= 1000 ? 'kHz' : 'Hz';
}
/** 3 significant digits for log-scaled times. */
export function fmtMs(v: number): string {
  if (v >= 1000) return (v / 1000).toFixed(2);
  if (v >= 100) return v.toFixed(0);
  if (v >= 10) return v.toFixed(1);
  return v.toFixed(2);
}
export function msUnit(v: number): string {
  return v >= 1000 ? 's' : 'ms';
}
export function fmtRatio(v: number): string {
  if (v >= 100) return '∞:1';
  return (Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1)) + ':1';
}
export function fmtQ(v: number): string {
  return v.toFixed(2);
}

function parseMs(text: string): number | null {
  const t = text.trim().toLowerCase();
  const m = /^([+-]?\d*\.?\d+)\s*(ms|s)?$/.exec(t);
  if (!m || m[1] === undefined) return null;
  const v = parseFloat(m[1]);
  return m[2] === 's' ? v * 1000 : v;
}
function parseRatio(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (t.startsWith('inf') || t.startsWith('∞')) return 100;
  const m = /^(\d*\.?\d+)/.exec(t);
  if (!m || m[1] === undefined) return null;
  return parseFloat(m[1]);
}

// ---- Helpers ----------------------------------------------------------------

function ch(state: Readonly<AppState>, i: number): ChannelState {
  const c = state.mix.channels[i];
  if (!c) throw new Error(`No channel ${i}`);
  return c;
}

// ---- Preamp -----------------------------------------------------------------

export function preampGain(i: number): ParamDesc {
  return {
    id: 'preamp.gain',
    label: 'Gain',
    unit: 'dB',
    min: -12,
    max: 60,
    default: 0,
    scale: 'lin',
    step: 1,
    format: (v) => fmtDbSigned(v, 1),
    get: (s) => ch(s, i).preamp.gainDb,
    set: (d, v) => {
      ch(d, i).preamp.gainDb = v;
    },
  };
}
export function preampPad(i: number): ToggleDesc {
  return {
    id: 'preamp.pad',
    label: 'Pad',
    title: '-20 dB pad',
    get: (s) => ch(s, i).preamp.pad,
    set: (d, v) => {
      ch(d, i).preamp.pad = v;
    },
  };
}
export function preampPolarity(i: number): ToggleDesc {
  return {
    id: 'preamp.polarity',
    label: 'Ø',
    title: 'Polarity invert',
    get: (s) => ch(s, i).preamp.polarity,
    set: (d, v) => {
      ch(d, i).preamp.polarity = v;
    },
  };
}

// ---- HPF --------------------------------------------------------------------

export function hpfOn(i: number): ToggleDesc {
  return {
    id: 'hpf.on',
    label: 'In',
    title: 'HPF in',
    get: (s) => ch(s, i).hpf.on,
    set: (d, v) => {
      ch(d, i).hpf.on = v;
    },
  };
}
export function hpfFreq(i: number): ParamDesc {
  return {
    id: 'hpf.freq',
    label: 'HPF Freq',
    unit: freqUnit,
    min: 20,
    max: 2000,
    default: 80,
    scale: 'log',
    step: 0.03,
    format: fmtFreq,
    get: (s) => ch(s, i).hpf.freq,
    set: (d, v) => {
      ch(d, i).hpf.freq = v;
    },
  };
}

// ---- Gate -------------------------------------------------------------------

export function gateOn(i: number): ToggleDesc {
  return {
    id: 'gate.on',
    label: 'In',
    title: 'Gate in',
    get: (s) => ch(s, i).gate.on,
    set: (d, v) => {
      ch(d, i).gate.on = v;
    },
  };
}
export function gateThreshold(i: number): ParamDesc {
  return {
    id: 'gate.threshold',
    label: 'Threshold',
    unit: 'dB',
    min: -72,
    max: 0,
    default: -50,
    scale: 'lin',
    step: 1,
    format: (v) => fmtDb(v, 1),
    get: (s) => ch(s, i).gate.thresholdDb,
    set: (d, v) => {
      ch(d, i).gate.thresholdDb = v;
    },
  };
}
export function gateDepth(i: number): ParamDesc {
  return {
    id: 'gate.depth',
    label: 'Depth',
    unit: 'dB',
    min: 0,
    max: 60,
    default: 40,
    scale: 'lin',
    step: 1,
    format: (v) => fmtDb(v, 0),
    get: (s) => ch(s, i).gate.depthDb,
    set: (d, v) => {
      ch(d, i).gate.depthDb = v;
    },
  };
}
export function gateAttack(i: number): ParamDesc {
  return {
    id: 'gate.attack',
    label: 'Attack',
    unit: msUnit,
    min: 0.05,
    max: 300,
    default: 0.5,
    scale: 'log',
    step: 0.05,
    format: fmtMs,
    parse: parseMs,
    get: (s) => ch(s, i).gate.attackMs,
    set: (d, v) => {
      ch(d, i).gate.attackMs = v;
    },
  };
}
export function gateHold(i: number): ParamDesc {
  return {
    id: 'gate.hold',
    label: 'Hold',
    unit: msUnit,
    min: 10,
    max: 5000,
    default: 100,
    scale: 'log',
    step: 0.05,
    format: fmtMs,
    parse: parseMs,
    get: (s) => ch(s, i).gate.holdMs,
    set: (d, v) => {
      ch(d, i).gate.holdMs = v;
    },
  };
}
export function gateRelease(i: number): ParamDesc {
  return {
    id: 'gate.release',
    label: 'Release',
    unit: msUnit,
    min: 10,
    max: 1000,
    default: 150,
    scale: 'log',
    step: 0.05,
    format: fmtMs,
    parse: parseMs,
    get: (s) => ch(s, i).gate.releaseMs,
    set: (d, v) => {
      ch(d, i).gate.releaseMs = v;
    },
  };
}

// ---- PEQ --------------------------------------------------------------------

export function peqOn(i: number): ToggleDesc {
  return {
    id: 'peq.on',
    label: 'In',
    title: 'PEQ in',
    get: (s) => ch(s, i).peq.on,
    set: (d, v) => {
      ch(d, i).peq.on = v;
    },
  };
}
export function bandColor(b: number): string {
  return `var(--band-${b + 1})`;
}
export function peqFreq(i: number, b: 0 | 1 | 2 | 3, color?: string): ParamDesc {
  const defaults = [100, 400, 2500, 8000];
  return {
    id: `peq.${b}.freq`,
    label: `${BAND_NAMES[b]} Freq`,
    unit: freqUnit,
    min: 20,
    max: 20000,
    default: defaults[b] ?? 1000,
    scale: 'log',
    step: 0.03,
    format: fmtFreq,
    get: (s) => ch(s, i).peq.bands[b].freq,
    set: (d, v) => {
      ch(d, i).peq.bands[b].freq = v;
    },
    ...(color ? { color } : {}),
  };
}
export function peqGain(i: number, b: 0 | 1 | 2 | 3, color?: string): ParamDesc {
  return {
    id: `peq.${b}.gain`,
    label: `${BAND_NAMES[b]} Gain`,
    unit: 'dB',
    min: -15,
    max: 15,
    default: 0,
    scale: 'lin',
    step: 0.5,
    format: (v) => fmtDbSigned(v, 1),
    get: (s) => ch(s, i).peq.bands[b].gainDb,
    set: (d, v) => {
      ch(d, i).peq.bands[b].gainDb = v;
    },
    ...(color ? { color } : {}),
  };
}
export function peqQ(i: number, b: 0 | 1 | 2 | 3, color?: string): ParamDesc {
  return {
    id: `peq.${b}.q`,
    label: `${BAND_NAMES[b]} Width`,
    unit: 'Q',
    min: 0.1,
    max: 4,
    default: b === 0 || b === 3 ? 0.7 : 1.0,
    scale: 'log',
    step: 0.05,
    format: fmtQ,
    get: (s) => ch(s, i).peq.bands[b].q,
    set: (d, v) => {
      ch(d, i).peq.bands[b].q = v;
    },
    ...(color ? { color } : {}),
  };
}
/** Shelf/bell selector; only valid for LF (0) and HF (3). on = shelf. */
export function peqShelf(i: number, b: 0 | 3): ToggleDesc {
  return {
    id: `peq.${b}.type`,
    label: `${BAND_NAMES[b]} Type`,
    segments: ['Bell', 'Shelf'],
    caption: true,
    get: (s) => ch(s, i).peq.bands[b].type === 'shelf',
    set: (d, v) => {
      ch(d, i).peq.bands[b].type = v ? 'shelf' : 'bell';
    },
  };
}

// ---- Compressor -------------------------------------------------------------

export function compOn(i: number): ToggleDesc {
  return {
    id: 'comp.on',
    label: 'In',
    title: 'Compressor in',
    get: (s) => ch(s, i).comp.on,
    set: (d, v) => {
      ch(d, i).comp.on = v;
    },
  };
}
export function compThreshold(i: number): ParamDesc {
  return {
    id: 'comp.threshold',
    label: 'Threshold',
    unit: 'dB',
    min: -46,
    max: 18,
    default: -10,
    scale: 'lin',
    step: 1,
    format: (v) => fmtDbSigned(v, 1),
    get: (s) => ch(s, i).comp.thresholdDb,
    set: (d, v) => {
      ch(d, i).comp.thresholdDb = v;
    },
  };
}
export function compRatio(i: number): ParamDesc {
  return {
    id: 'comp.ratio',
    label: 'Ratio',
    min: 1,
    max: 100,
    default: 3,
    scale: 'lin',
    step: 1,
    values: RATIO_VALUES,
    format: fmtRatio,
    parse: parseRatio,
    get: (s) => ch(s, i).comp.ratio,
    set: (d, v) => {
      ch(d, i).comp.ratio = v;
    },
  };
}
export function compAttack(i: number): ParamDesc {
  return {
    id: 'comp.attack',
    label: 'Attack',
    unit: msUnit,
    min: 0.3,
    max: 300,
    default: 10,
    scale: 'log',
    step: 0.05,
    format: fmtMs,
    parse: parseMs,
    get: (s) => ch(s, i).comp.attackMs,
    set: (d, v) => {
      ch(d, i).comp.attackMs = v;
    },
  };
}
export function compRelease(i: number): ParamDesc {
  return {
    id: 'comp.release',
    label: 'Release',
    unit: msUnit,
    min: 100,
    max: 2000,
    default: 200,
    scale: 'log',
    step: 0.05,
    format: fmtMs,
    parse: parseMs,
    get: (s) => ch(s, i).comp.releaseMs,
    set: (d, v) => {
      ch(d, i).comp.releaseMs = v;
    },
  };
}
export function compMakeup(i: number): ParamDesc {
  return {
    id: 'comp.makeup',
    label: 'Makeup',
    unit: 'dB',
    min: 0,
    max: 18,
    default: 0,
    scale: 'lin',
    step: 0.5,
    format: (v) => fmtDbSigned(v, 1),
    get: (s) => ch(s, i).comp.makeupDb,
    set: (d, v) => {
      ch(d, i).comp.makeupDb = v;
    },
  };
}
/** on = soft knee */
export function compKnee(i: number): ToggleDesc {
  return {
    id: 'comp.knee',
    label: 'Knee',
    segments: ['Hard', 'Soft'],
    caption: true,
    get: (s) => ch(s, i).comp.knee === 'soft',
    set: (d, v) => {
      ch(d, i).comp.knee = v ? 'soft' : 'hard';
    },
  };
}
/** on = RMS detector */
export function compDetector(i: number): ToggleDesc {
  return {
    id: 'comp.detector',
    label: 'Detector',
    segments: ['Peak', 'RMS'],
    caption: true,
    get: (s) => ch(s, i).comp.detector === 'rms',
    set: (d, v) => {
      ch(d, i).comp.detector = v ? 'rms' : 'peak';
    },
  };
}
