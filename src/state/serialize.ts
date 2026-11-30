// Export / import a mix as JSON (settings only, stems by file name). Import validates, clamps and fills defaults. Pure.
import {
  COMP_SC_HPF,
  defaultChannel,
  defaultFx,
  defaultRecallSafe,
  FX_SEND_MAX_DB,
  FX_SEND_OFF_DB,
  GATE_SC_HPF,
  GATE_SC_LPF,
  HPF_SLOPES,
  REVERB_RANGES,
  type AppState,
  type BandType,
  type ChannelState,
  type CompState,
  type FxState,
  type GateState,
  type HpfSlope,
  type HpfState,
  type MainState,
  type MixState,
  type PeqBand,
  type PeqState,
  type PreampState,
  type RecallSafeState,
  type ReverbState,
  type SourceKind,
} from './model';
import { defaultLayers, sanitizeLayers, type Layers } from './layers';
import type { MuteGroup } from './mutegroups';

export const MIX_FILE_APP = 'mixbench';
export const MIX_FILE_KIND = 'mix';
export const MIX_FILE_VERSION = 1;

/** Per-channel settings as stored in the file (no runtime ids). */
export type ChannelSettings = Omit<ChannelState, 'id' | 'stemId'>;

/** FX settings as stored in the file: the listen key is not part of a saved mix. */
export type SavedFx = Omit<FxState, 'returnPafl'>;

export interface MixFile {
  app: typeof MIX_FILE_APP;
  kind: typeof MIX_FILE_KIND;
  version: number;
  savedAt: string; // ISO 8601
  mix: {
    channels: ChannelSettings[];
    main: MainState;
    /** Fader layers: which channel each strip slot shows (see state/layers.ts). */
    layers?: Layers;
    /** Mute groups (soft keys). Optional; older files have none. */
    muteGroups?: MuteGroup[];
    /** Reverb and FX return (PAFL is not saved). Optional; older files have none (defaults). */
    fx?: SavedFx;
    /** Scene recall safes. Optional; older files get the default (Preamp safe on). */
    recallSafe?: RecallSafeState;
  };
  /** Channel index (as a string key) -> stem file name, for channels playing a stem. */
  stems: Record<string, string>;
}

export interface LoadedStem {
  id: string;
  fileName: string;
  channels?: 1 | 2;
}

export interface ImportResult {
  state: AppState;
  warnings: string[];
  /** Stem file names the mix refers to that are not loaded. */
  missingStems: string[];
}

export interface ExportOptions {
  /** Resolve a channel's stemId to its file name. Default: the id itself (ids derive from file names). */
  stemName?: (stemId: string) => string | undefined;
  now?: () => Date;
}

// ---- Export -----------------------------------------------------------------

export function exportMix(state: Readonly<AppState>, opts: ExportOptions = {}): MixFile {
  const stems: Record<string, string> = {};
  const channels: ChannelSettings[] = state.mix.channels.map((c) => {
    const { id, stemId, ...rest } = c;
    if (c.source === 'stem' && stemId) {
      const name = opts.stemName?.(stemId) ?? stemId;
      stems[String(id)] = name;
    }
    return structuredClone(rest);
  });
  const { returnPafl: _listen, ...fx } = state.mix.fx;
  const mix: MixFile['mix'] = {
    channels,
    main: structuredClone(state.mix.main),
    layers: structuredClone(state.mix.layers),
    muteGroups: structuredClone(state.mix.muteGroups),
    fx: structuredClone(fx),
    recallSafe: { ...state.mix.recallSafe },
  };
  return {
    app: MIX_FILE_APP,
    kind: MIX_FILE_KIND,
    version: MIX_FILE_VERSION,
    savedAt: (opts.now?.() ?? new Date()).toISOString(),
    mix,
    stems,
  };
}

/** File name for a download, e.g. mixbench-mix-2026-11-29.json */
export function mixFileName(date: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `mixbench-mix-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}.json`;
}

// ---- Import -----------------------------------------------------------------

type Rec = Record<string, unknown>;

export function isRec(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function oneOf<T extends string | number>(v: unknown, options: readonly T[], fallback: T): T {
  return (options as readonly unknown[]).includes(v) ? (v as T) : fallback;
}

export function str(v: unknown, fallback: string, maxLen: number): string {
  if (typeof v !== 'string') return fallback;
  const t = v.trim().slice(0, maxLen);
  return t || fallback;
}

export const COLOR_RE = /^#[0-9a-f]{6}$|^#[0-9a-f]{3}$|^#[0-9a-f]{8}$/i;

const SOURCES: readonly SourceKind[] = ['none', 'stem', 'pink', 'sine', 'sweep'];

export function importPreamp(v: unknown, def: PreampState): PreampState {
  const r = isRec(v) ? v : {};
  return {
    gainDb: num(r['gainDb'], def.gainDb, 0, 60),
    trimDb: num(r['trimDb'], def.trimDb, -24, 24),
    pad: bool(r['pad'], def.pad),
    polarity: bool(r['polarity'], def.polarity),
  };
}

export function importHpf(v: unknown, def: HpfState): HpfState {
  const r = isRec(v) ? v : {};
  const slopeRaw = num(r['slope'], def.slope, 12, 24);
  // Snap to the nearest console slope.
  let slope: HpfSlope = def.slope;
  let best = Infinity;
  for (const s of HPF_SLOPES) {
    const d = Math.abs(s - slopeRaw);
    if (d < best) {
      best = d;
      slope = s;
    }
  }
  return {
    on: bool(r['on'], def.on),
    freq: num(r['freq'], def.freq, 20, 2000),
    slope,
  };
}

export function importGate(v: unknown, def: GateState): GateState {
  const r = isRec(v) ? v : {};
  return {
    on: bool(r['on'], def.on),
    thresholdDb: num(r['thresholdDb'], def.thresholdDb, -72, 18),
    depthDb: num(r['depthDb'], def.depthDb, 0, 60),
    attackMs: num(r['attackMs'], def.attackMs, 0.05, 300),
    holdMs: num(r['holdMs'], def.holdMs, 10, 5000),
    releaseMs: num(r['releaseMs'], def.releaseMs, 10, 1000),
    // Side-chain filters: added after file version 1 shipped; older files get the defaults (off).
    scHpfOn: bool(r['scHpfOn'], def.scHpfOn),
    scHpfFreq: num(r['scHpfFreq'], def.scHpfFreq, GATE_SC_HPF.min, GATE_SC_HPF.max),
    scLpfOn: bool(r['scLpfOn'], def.scLpfOn),
    scLpfFreq: num(r['scLpfFreq'], def.scLpfFreq, GATE_SC_LPF.min, GATE_SC_LPF.max),
  };
}

function bandTypes(b: number): readonly BandType[] {
  if (b === 0) return ['shelf', 'bell', 'hpf'];
  if (b === 3) return ['shelf', 'bell', 'lpf'];
  return ['bell'];
}

function importBand(v: unknown, def: PeqBand, b: number): PeqBand {
  const r = isRec(v) ? v : {};
  return {
    freq: num(r['freq'], def.freq, 20, 20000),
    gainDb: num(r['gainDb'], def.gainDb, -15, 15),
    q: num(r['q'], def.q, 0.3, 20),
    type: oneOf(r['type'], bandTypes(b), def.type),
  };
}

export function importPeq(v: unknown, def: PeqState): PeqState {
  const r = isRec(v) ? v : {};
  const bands = Array.isArray(r['bands']) ? r['bands'] : [];
  return {
    on: bool(r['on'], def.on),
    bands: [
      importBand(bands[0], def.bands[0], 0),
      importBand(bands[1], def.bands[1], 1),
      importBand(bands[2], def.bands[2], 2),
      importBand(bands[3], def.bands[3], 3),
    ],
  };
}

export function importComp(v: unknown, def: CompState): CompState {
  const r = isRec(v) ? v : {};
  // Ratio: Infinity is not valid JSON; files may carry null or a string. >= 100 means inf.
  let ratio = num(r['ratio'], def.ratio, 1, 100);
  if (r['ratio'] === null || (typeof r['ratio'] === 'string' && /inf/i.test(r['ratio']))) ratio = 100;
  return {
    on: bool(r['on'], def.on),
    thresholdDb: num(r['thresholdDb'], def.thresholdDb, -46, 18),
    ratio,
    attackMs: num(r['attackMs'], def.attackMs, 0.03, 300),
    releaseMs: num(r['releaseMs'], def.releaseMs, 50, 2000),
    makeupDb: num(r['makeupDb'], def.makeupDb, 0, 18),
    knee: oneOf(r['knee'], ['hard', 'soft'] as const, def.knee),
    detector: oneOf(r['detector'], ['peak', 'rms'] as const, def.detector),
    // Side-chain HPF and parallel Mix: older files get the defaults (off, 100 %).
    scHpfOn: bool(r['scHpfOn'], def.scHpfOn),
    scHpfFreq: num(r['scHpfFreq'], def.scHpfFreq, COMP_SC_HPF.min, COMP_SC_HPF.max),
    mix: num(r['mix'], def.mix, 0, 100),
  };
}

/** FX send in dB; null (or "-inf") from a hand-edited file means off. */
export function importFxSend(v: unknown, fallback: number): number {
  if (v === null || (typeof v === 'string' && /inf|off/i.test(v))) return FX_SEND_OFF_DB;
  return num(v, fallback, FX_SEND_OFF_DB, FX_SEND_MAX_DB);
}

export function importReverb(v: unknown, def: ReverbState): ReverbState {
  const r = isRec(v) ? v : {};
  const R = REVERB_RANGES;
  return {
    decayS: num(r['decayS'], def.decayS, R.decayS.min, R.decayS.max),
    preDelayMs: num(r['preDelayMs'], def.preDelayMs, R.preDelayMs.min, R.preDelayMs.max),
    hpfHz: num(r['hpfHz'], def.hpfHz, R.hpfHz.min, R.hpfHz.max),
    lpfHz: num(r['lpfHz'], def.lpfHz, R.lpfHz.min, R.lpfHz.max),
  };
}

/** FX section of a file; missing or broken fields take the defaults. The listen key always starts off. */
export function importFx(v: unknown): FxState {
  const def = defaultFx();
  const r = isRec(v) ? v : {};
  return {
    reverb: importReverb(r['reverb'], def.reverb),
    returnFader: num(r['returnFader'], def.returnFader, 0, 1),
    returnMute: bool(r['returnMute'], def.returnMute),
    returnPafl: false,
  };
}

/** Recall safes; missing or broken fields take the default. */
export function importRecallSafe(v: unknown): RecallSafeState {
  const def = defaultRecallSafe();
  const r = isRec(v) ? v : {};
  return { preamp: bool(r['preamp'], def.preamp) };
}

function importChannel(v: unknown, id: number): ChannelState {
  const def = defaultChannel(id);
  const r = isRec(v) ? v : {};
  const color = typeof r['color'] === 'string' && COLOR_RE.test(r['color'].trim()) ? r['color'].trim() : def.color;
  return {
    id,
    name: str(r['name'], def.name, 32),
    color,
    source: oneOf(r['source'], SOURCES, def.source),
    stemId: null,
    stereo: bool(r['stereo'], def.stereo),
    preamp: importPreamp(r['preamp'], def.preamp),
    hpf: importHpf(r['hpf'], def.hpf),
    gate: importGate(r['gate'], def.gate),
    peq: importPeq(r['peq'], def.peq),
    comp: importComp(r['comp'], def.comp),
    mute: bool(r['mute'], def.mute),
    pafl: false, // listen keys are not part of a saved mix
    fader: num(r['fader'], def.fader, 0, 1),
    pan: num(r['pan'], def.pan, -1, 1),
    fxSendDb: importFxSend(r['fxSendDb'], def.fxSendDb),
  };
}

/** Stems the current state already plays: used when the caller has no engine list. */
function stemsFromState(state: Readonly<AppState>): LoadedStem[] {
  const out: LoadedStem[] = [];
  for (const c of state.mix.channels) {
    if (c.source === 'stem' && c.stemId) out.push({ id: c.stemId, fileName: c.stemId, channels: c.stereo ? 2 : 1 });
  }
  return out;
}

function findStem(name: string, loaded: readonly LoadedStem[]): LoadedStem | undefined {
  const exact = loaded.find((s) => s.fileName === name || s.id === name);
  if (exact) return exact;
  const lower = name.toLowerCase();
  return loaded.find((s) => s.fileName.toLowerCase() === lower || s.id.toLowerCase() === lower);
}

/**
 * Build a new AppState from a parsed mix file. Throws on files that are not a
 * Mixbench mix; everything else is repaired and reported in `warnings`.
 * `loadedStems` lists what the engine has decoded (id + file name); without it
 * the current state's stem channels are assumed loaded.
 */
export function importMix(json: unknown, current: Readonly<AppState>, loadedStems?: readonly LoadedStem[]): ImportResult {
  if (!isRec(json)) throw new Error('This is not a Mixbench mix file.');
  if (json['app'] !== MIX_FILE_APP) {
    const what = typeof json['app'] === 'string' ? `a ${json['app']} file, not a Mixbench mix file` : 'not a Mixbench mix file';
    throw new Error(`This is ${what}. Mixbench can only import mixes it exported.`);
  }
  if (json['kind'] !== MIX_FILE_KIND) {
    const kind = typeof json['kind'] === 'string' ? json['kind'] : 'unknown';
    throw new Error(`This is a Mixbench ${kind} file, not a Mixbench mix file.`);
  }
  const warnings: string[] = [];
  const version = typeof json['version'] === 'number' ? json['version'] : 0;
  if (version > MIX_FILE_VERSION) warnings.push(`Saved by a newer Mixbench (file version ${version}); unknown settings were ignored.`);
  else if (version < 1) warnings.push('File has no version; settings were checked field by field.');

  const mixIn = isRec(json['mix']) ? json['mix'] : {};
  if (!isRec(json['mix'])) warnings.push('File has no mix section; channels were reset to defaults.');
  const chIn = Array.isArray(mixIn['channels']) ? mixIn['channels'] : [];
  const stemsIn = isRec(json['stems']) ? json['stems'] : {};
  const loaded = loadedStems ?? stemsFromState(current);

  const state: AppState = structuredClone(current) as AppState;
  const n = current.mix.channels.length;
  if (chIn.length > n) warnings.push(`File has ${chIn.length} channels; only the first ${n} were imported.`);
  const missing: string[] = [];
  const channels: ChannelState[] = [];
  for (let i = 0; i < n; i++) {
    const ch = importChannel(chIn[i], i);
    if (ch.source === 'stem') {
      const name = stemsIn[String(i)];
      if (typeof name === 'string' && name) {
        const found = findStem(name, loaded);
        if (found) {
          ch.stemId = found.id;
          if (found.channels) ch.stereo = found.channels === 2;
        } else {
          // Keep the reference so the engine attaches the stem when it is loaded later.
          ch.stemId = name;
          if (!missing.includes(name)) missing.push(name);
        }
      } else {
        ch.source = 'none';
      }
    }
    channels.push(ch);
  }
  const mainIn = isRec(mixIn['main']) ? mixIn['main'] : {};
  const main: MainState = {
    fader: num(mainIn['fader'], current.mix.main.fader, 0, 1),
    mute: bool(mainIn['mute'], false),
  };
  // Fader layers: older files have none (factory layout). A damaged table keeps
  // what it can: unreadable slots are emptied, missing layers get factory slots.
  let layers: Layers;
  const readLayers = sanitizeLayers(mixIn['layers'], n);
  if (readLayers) {
    layers = readLayers.layers;
    if (readLayers.fixed) warnings.push('Some layer assignments in the file were not valid and were cleared.');
  } else {
    layers = defaultLayers(n);
    if (mixIn['layers'] !== undefined) warnings.push('Layer assignments in the file were not valid; the factory layout was used.');
  }
  const muteGroups = readMuteGroups(mixIn['muteGroups'], n, warnings);
  if (mixIn['fx'] !== undefined && !isRec(mixIn['fx'])) warnings.push('FX settings in the file were not valid; the defaults were used.');
  const fx = importFx(mixIn['fx']);
  const recallSafe = importRecallSafe(mixIn['recallSafe']);
  const mix: MixState = { channels, main, layers, muteGroups, fx, recallSafe };
  state.mix = mix;
  if (state.ui.selected >= n) state.ui.selected = 0;
  return { state, warnings, missingStems: missing };
}

/** Parse text and import; wraps JSON errors in a friendly message. */
export function importMixText(text: string, current: Readonly<AppState>, loadedStems?: readonly LoadedStem[]): ImportResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Could not read this file: it is not valid JSON.');
  }
  return importMix(json, current, loadedStems);
}

/** Validate mute groups from a file: max 16 groups, names trimmed to 12 chars, channel ids in range, fx only when true. */
function readMuteGroups(v: unknown, numChannels: number, warnings: string[]): MuteGroup[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) {
    warnings.push('Mute groups in the file were not valid and were skipped.');
    return [];
  }
  const out: MuteGroup[] = [];
  for (const g of v.slice(0, 16)) {
    if (typeof g !== 'object' || g === null) continue;
    const r = g as Record<string, unknown>;
    const name = typeof r['name'] === 'string' ? r['name'].slice(0, 12) : `Group ${out.length + 1}`;
    const chans = Array.isArray(r['channels'])
      ? [...new Set(r['channels'].filter((c): c is number => Number.isInteger(c) && c >= 0 && c < numChannels))]
      : [];
    out.push({ name, channels: chans, on: r['on'] === true, ...(r['fx'] === true ? { fx: true as const } : {}) });
  }
  return out;
}
