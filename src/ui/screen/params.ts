// Parameter descriptors for the selected channel. Thresholds are console meter units (0 = -18 dBFS); the engine converts to dBFS.
import type { AppState, BandType, ChannelState, HpfSlope } from '../../state/model';
import { COMP_SC_HPF, FX_SEND_MAX_DB, FX_SEND_OFF_DB, GATE_SC_HPF, GATE_SC_LPF, HPF_SLOPES, REVERB_RANGES } from '../../state/model';
import { dbToFaderPos, faderPosToDb, octavesToQ, qToOctaves, WIDTH_OCT_MAX, WIDTH_OCT_MIN } from '../../audio/dsp/math';
import type { ChoiceDesc, ParamDesc, ToggleDesc } from '../widgets/valuebox';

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
/** 3 significant digits for log-scaled times; sub-millisecond values are shown in microseconds. */
export function fmtMs(v: number): string {
  if (v >= 1000) return (v / 1000).toFixed(2);
  if (v >= 100) return v.toFixed(0);
  if (v >= 10) return v.toFixed(1);
  if (v >= 1) return v.toFixed(2);
  return Math.round(v * 1000).toFixed(0); // µs
}
export function msUnit(v: number): string {
  return v >= 1000 ? 's' : v >= 1 ? 'ms' : 'µs';
}
export function fmtRatio(v: number): string {
  if (v >= 100) return '∞:1';
  return (Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1)) + ':1';
}
export function fmtQ(v: number): string {
  return v.toFixed(2);
}
/**
 * Bell width in octaves, console style: whole/half octaves as decimals
 * ("1.5", "1", "0.5"), narrower widths as fractions ("1/3", "1/9").
 */
export function fmtOctaves(n: number): string {
  if (n >= 0.5 - 1e-3) {
    const r = Math.round(n * 100) / 100;
    return Number.isInteger(r) ? r.toFixed(0) : String(r);
  }
  const inv = 1 / n;
  const k = Math.round(inv);
  if (Math.abs(inv - k) < 0.08 * k) return `1/${k}`;
  return n.toFixed(2);
}
/** Width in octaves for a stored Q, formatted. */
export function fmtWidthFromQ(q: number): string {
  return fmtOctaves(qToOctaves(q));
}

function parseMs(text: string): number | null {
  const t = text.trim().toLowerCase();
  const m = /^([+-]?\d*\.?\d+)\s*(ms|s|us|µs|μs)?$/.exec(t);
  if (!m || m[1] === undefined) return null;
  const v = parseFloat(m[1]);
  if (m[2] === 's') return v * 1000;
  if (m[2] === 'us' || m[2] === 'µs' || m[2] === 'μs') return v / 1000;
  return v;
}
function parseRatio(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (t.startsWith('inf') || t.startsWith('∞')) return 100;
  const m = /^(\d*\.?\d+)/.exec(t);
  if (!m || m[1] === undefined) return null;
  return parseFloat(m[1]);
}
/** Accepts "1/3", "0.33", "1.5 oct". */
function parseOctaves(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/oct.*$/, '').trim();
  const frac = /^(\d*\.?\d+)\s*\/\s*(\d*\.?\d+)$/.exec(t);
  if (frac && frac[1] !== undefined && frac[2] !== undefined) {
    const d = parseFloat(frac[2]);
    return d > 0 ? parseFloat(frac[1]) / d : null;
  }
  const m = /^(\d*\.?\d+)$/.exec(t);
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
    min: 0,
    max: 60,
    default: 0,
    scale: 'lin',
    step: 1,
    fineStep: 0.5,
    format: (v) => fmtDbSigned(v, 1),
    get: (s) => ch(s, i).preamp.gainDb,
    set: (d, v) => {
      ch(d, i).preamp.gainDb = v;
    },
  };
}
export function preampTrim(i: number): ParamDesc {
  return {
    id: 'preamp.trim',
    label: 'Trim',
    unit: 'dB',
    min: -24,
    max: 24,
    default: 0,
    scale: 'lin',
    step: 1,
    fineStep: 0.5,
    format: (v) => fmtDbSigned(v, 1),
    get: (s) => ch(s, i).preamp.trimDb,
    set: (d, v) => {
      ch(d, i).preamp.trimDb = v;
    },
  };
}
export function preampPad(i: number): ToggleDesc {
  return {
    id: 'preamp.pad',
    label: 'Pad',
    get: (s) => ch(s, i).preamp.pad,
    set: (d, v) => {
      ch(d, i).preamp.pad = v;
    },
  };
}
export function preampPolarity(i: number): ToggleDesc {
  return {
    id: 'preamp.polarity',
    label: 'Pol',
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
/** Slope as a stepped value (12 / 18 / 24) so the rotary and knobs can edit it. */
export function hpfSlope(i: number): ParamDesc {
  return {
    id: 'hpf.slope',
    label: 'Slope',
    unit: 'dB/oct',
    min: 12,
    max: 24,
    default: 12,
    scale: 'lin',
    step: 6,
    values: HPF_SLOPES,
    format: (v) => v.toFixed(0),
    get: (s) => ch(s, i).hpf.slope,
    set: (d, v) => {
      ch(d, i).hpf.slope = (HPF_SLOPES.find((x) => x === v) ?? 12) as HpfSlope;
    },
  };
}
/** The same slope as a 3-way choice for touch. */
export function hpfSlopeChoice(i: number): ChoiceDesc<'12' | '18' | '24'> {
  return {
    id: 'hpf.slope',
    label: 'Slope',
    caption: true,
    options: [
      { value: '12', label: '12' },
      { value: '18', label: '18' },
      { value: '24', label: '24' },
    ],
    get: (s) => String(ch(s, i).hpf.slope) as '12' | '18' | '24',
    set: (d, v) => {
      ch(d, i).hpf.slope = Number(v) as HpfSlope;
    },
  };
}

// ---- Gate -------------------------------------------------------------------

export function gateOn(i: number): ToggleDesc {
  return {
    id: 'gate.on',
    label: 'In',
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
    max: 18,
    default: -40,
    scale: 'lin',
    step: 1,
    format: (v) => fmtDbSigned(v, 1),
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

/** Side-chain filter In keys. The ids end in ".on" so a lit key is green like the block In keys. */
export function gateScHpfOn(i: number): ToggleDesc {
  return {
    id: 'gate.scHpf.on',
    label: 'In',
    ariaLabel: 'Gate side-chain HPF in',
    get: (s) => ch(s, i).gate.scHpfOn,
    set: (d, v) => {
      ch(d, i).gate.scHpfOn = v;
    },
  };
}
export function gateScHpfFreq(i: number): ParamDesc {
  return {
    id: 'gate.scHpf.freq',
    label: 'SC HPF',
    unit: freqUnit,
    min: GATE_SC_HPF.min,
    max: GATE_SC_HPF.max,
    default: GATE_SC_HPF.def,
    scale: 'log',
    step: 0.03,
    format: fmtFreq,
    get: (s) => ch(s, i).gate.scHpfFreq,
    set: (d, v) => {
      ch(d, i).gate.scHpfFreq = v;
    },
  };
}
export function gateScLpfOn(i: number): ToggleDesc {
  return {
    id: 'gate.scLpf.on',
    label: 'In',
    ariaLabel: 'Gate side-chain LPF in',
    get: (s) => ch(s, i).gate.scLpfOn,
    set: (d, v) => {
      ch(d, i).gate.scLpfOn = v;
    },
  };
}
export function gateScLpfFreq(i: number): ParamDesc {
  return {
    id: 'gate.scLpf.freq',
    label: 'SC LPF',
    unit: freqUnit,
    min: GATE_SC_LPF.min,
    max: GATE_SC_LPF.max,
    default: GATE_SC_LPF.def,
    scale: 'log',
    step: 0.03,
    format: fmtFreq,
    get: (s) => ch(s, i).gate.scLpfFreq,
    set: (d, v) => {
      ch(d, i).gate.scLpfFreq = v;
    },
  };
}

// ---- PEQ --------------------------------------------------------------------

export function peqOn(i: number): ToggleDesc {
  return {
    id: 'peq.on',
    label: 'In',
    get: (s) => ch(s, i).peq.on,
    set: (d, v) => {
      ch(d, i).peq.on = v;
    },
  };
}
export function bandColor(b: number): string {
  return `var(--band-${b + 1})`;
}
/** Band types that have no gain control (the band is a filter). */
export function isFilterBand(type: BandType): boolean {
  return type === 'hpf' || type === 'lpf';
}
/** Band types that have no width control. */
export function hasNoWidth(type: BandType): boolean {
  return type !== 'bell';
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
/**
 * Bell width, shown and edited in octaves (1.5 widest .. 1/9 narrowest) like the
 * console. The model keeps Q; this descriptor converts both ways.
 */
export function peqQ(i: number, b: 0 | 1 | 2 | 3, color?: string): ParamDesc {
  return {
    id: `peq.${b}.q`,
    label: `${BAND_NAMES[b]} Width`,
    unit: 'oct',
    min: WIDTH_OCT_MIN,
    max: WIDTH_OCT_MAX,
    default: 1,
    scale: 'log',
    step: 0.05,
    format: fmtOctaves,
    parse: parseOctaves,
    get: (s) => qToOctaves(ch(s, i).peq.bands[b].q),
    set: (d, v) => {
      ch(d, i).peq.bands[b].q = octavesToQ(v);
    },
    ...(color ? { color } : {}),
  };
}
/** Band type: LF is Shelf | Bell | HPF, HF is Shelf | Bell | LPF. */
export function peqBandType(i: number, b: 0 | 3): ChoiceDesc<BandType> {
  const filter: BandType = b === 0 ? 'hpf' : 'lpf';
  return {
    id: `peq.${b}.type`,
    label: `${BAND_NAMES[b]} Type`,
    caption: true,
    options: [
      { value: 'shelf', label: 'Shelf' },
      { value: 'bell', label: 'Bell' },
      { value: filter, label: filter.toUpperCase() },
    ],
    get: (s) => ch(s, i).peq.bands[b].type,
    set: (d, v) => {
      ch(d, i).peq.bands[b].type = v;
    },
  };
}

// ---- Compressor -------------------------------------------------------------

export function compOn(i: number): ToggleDesc {
  return {
    id: 'comp.on',
    label: 'In',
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
    default: 0,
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
    min: 0.03, // 30 µs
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
    min: 50,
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
/** Make-up gain, labelled "Gain" as on the console. */
export function compMakeup(i: number): ParamDesc {
  return {
    id: 'comp.makeup',
    label: 'Gain',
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
/** Side-chain HPF on the compressor's detector. */
export function compScHpfOn(i: number): ToggleDesc {
  return {
    id: 'comp.scHpf.on',
    label: 'In',
    ariaLabel: 'Comp side-chain HPF in',
    get: (s) => ch(s, i).comp.scHpfOn,
    set: (d, v) => {
      ch(d, i).comp.scHpfOn = v;
    },
  };
}
export function compScHpfFreq(i: number): ParamDesc {
  return {
    id: 'comp.scHpf.freq',
    label: 'SC HPF',
    unit: freqUnit,
    min: COMP_SC_HPF.min,
    max: COMP_SC_HPF.max,
    default: COMP_SC_HPF.def,
    scale: 'log',
    step: 0.03,
    format: fmtFreq,
    get: (s) => ch(s, i).comp.scHpfFreq,
    set: (d, v) => {
      ch(d, i).comp.scHpfFreq = v;
    },
  };
}
/** Parallel path: wet share in percent. 100 = normal compression, 0 = dry. */
export function compMix(i: number): ParamDesc {
  return {
    id: 'comp.mix',
    label: 'Mix',
    unit: '%',
    min: 0,
    max: 100,
    default: 100,
    scale: 'lin',
    step: 5,
    fineStep: 1,
    format: (v) => v.toFixed(0),
    get: (s) => ch(s, i).comp.mix,
    set: (d, v) => {
      ch(d, i).comp.mix = Math.round(v);
    },
  };
}
/** Alias with the console's name. */
export const compGain = compMakeup;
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

// ---- FX (the one reverb) ------------------------------------------------------

/** "-inf" for an FX send or fader at the bottom, else signed dB. */
export function fmtSendDb(db: number): string {
  return !Number.isFinite(db) || db <= FX_SEND_OFF_DB ? '-inf' : fmtDbSigned(db, 1);
}

/** Typed dB for a send or fader: "-inf", "off" or a number. Returns a fader position (0..1). */
export function parseDbToPos(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (/^-?\s*(inf|∞)|^off$/.test(t)) return 0;
  const m = /^([+-]?\d*\.?\d+)/.exec(t);
  if (!m || m[1] === undefined) return null;
  const db = parseFloat(m[1]);
  return Number.isFinite(db) ? dbToFaderPos(Math.min(FX_SEND_MAX_DB, db)) : null;
}

/** dB unit, hidden at -inf. */
function posUnit(pos: number): string {
  return pos <= 0 ? '' : 'dB';
}

/**
 * Selected channel's FX send. Edited on the fader taper (so the rotary feels like a
 * fader: fine around 0 dB, -inf at the bottom); stored in dB, rounded to 0.1 dB.
 */
export function fxSend(i: number): ParamDesc {
  return {
    id: 'fx.send',
    label: 'FX Send',
    unit: posUnit,
    min: 0,
    max: 1,
    default: 0,
    scale: 'lin',
    step: 0.01,
    fineStep: 0.002,
    format: (pos) => fmtSendDb(faderPosToDb(pos)),
    parse: parseDbToPos,
    get: (s) => dbToFaderPos(ch(s, i).fxSendDb),
    set: (d, pos) => {
      const db = faderPosToDb(pos);
      ch(d, i).fxSendDb = !Number.isFinite(db) || db <= FX_SEND_OFF_DB ? FX_SEND_OFF_DB : Math.round(db * 10) / 10;
    },
  };
}

/** FX return level (the FX strip's fader), as on the FX page. */
export function fxReturnLevel(): ParamDesc {
  return {
    id: 'fx.return',
    label: 'Level',
    unit: posUnit,
    min: 0,
    max: 1,
    default: 0.75,
    scale: 'lin',
    step: 0.01,
    fineStep: 0.002,
    format: (pos) => fmtSendDb(faderPosToDb(pos)),
    parse: parseDbToPos,
    get: (s) => s.mix.fx.returnFader,
    set: (d, pos) => {
      d.mix.fx.returnFader = pos;
    },
  };
}

export function fxDecay(): ParamDesc {
  const r = REVERB_RANGES.decayS;
  return {
    id: 'fx.decay',
    label: 'Decay',
    unit: 's',
    min: r.min,
    max: r.max,
    default: 1.8,
    scale: 'log',
    step: 0.03,
    format: (v) => v.toFixed(2),
    parse: (t) => {
      const m = /^(\d*\.?\d+)\s*(ms|s)?/.exec(t.trim().toLowerCase());
      if (!m || m[1] === undefined) return null;
      const v = parseFloat(m[1]);
      return m[2] === 'ms' ? v / 1000 : v;
    },
    get: (s) => s.mix.fx.reverb.decayS,
    set: (d, v) => {
      d.mix.fx.reverb.decayS = v;
    },
  };
}

export function fxPreDelay(): ParamDesc {
  const r = REVERB_RANGES.preDelayMs;
  return {
    id: 'fx.predelay',
    label: 'Pre-delay',
    unit: 'ms',
    min: r.min,
    max: r.max,
    default: 20,
    scale: 'lin',
    step: 1,
    fineStep: 0.5,
    format: (v) => v.toFixed(0),
    parse: parseMs,
    get: (s) => s.mix.fx.reverb.preDelayMs,
    set: (d, v) => {
      d.mix.fx.reverb.preDelayMs = v;
    },
  };
}

export function fxHpf(): ParamDesc {
  const r = REVERB_RANGES.hpfHz;
  return {
    id: 'fx.hpf',
    label: 'HPF',
    unit: freqUnit,
    min: r.min,
    max: r.max,
    default: 150,
    scale: 'log',
    step: 0.03,
    format: fmtFreq,
    get: (s) => s.mix.fx.reverb.hpfHz,
    set: (d, v) => {
      d.mix.fx.reverb.hpfHz = v;
    },
  };
}

export function fxLpf(): ParamDesc {
  const r = REVERB_RANGES.lpfHz;
  return {
    id: 'fx.lpf',
    label: 'LPF',
    unit: freqUnit,
    min: r.min,
    max: r.max,
    default: 8000,
    scale: 'log',
    step: 0.03,
    format: fmtFreq,
    get: (s) => s.mix.fx.reverb.lpfHz,
    set: (d, v) => {
      d.mix.fx.reverb.lpfHz = v;
    },
  };
}
