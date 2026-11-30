// Factory library entries. Thresholds are console meter units and assume inputs peaking around 0 to +6, so the comps sit at 3 to 6 dB of GR.
import { octavesToQ } from '../audio/dsp/math';
import { defaultChannel, type BandType, type CompState, type GateState, type HpfState, type PeqBand, type PeqState } from '../state/model';
import type { ChannelLibData, LibraryEntry } from './model';

const SAVED_AT = '2026-01-01T00:00:00.000Z';
const DEF = defaultChannel(0);

function band(freq: number, gainDb: number, type: BandType = 'bell', widthOct = 1): PeqBand {
  return { freq, gainDb, q: octavesToQ(widthOct), type };
}

function peq(lf: PeqBand, lm: PeqBand, hm: PeqBand, hf: PeqBand): PeqState {
  return { on: true, bands: [lf, lm, hm, hf] };
}

function hpf(freq: number, slope: HpfState['slope'] = 12): HpfState {
  return { on: true, freq, slope };
}

function comp(
  thresholdDb: number,
  ratio: number,
  attackMs: number,
  releaseMs: number,
  makeupDb: number,
  extra: Partial<Pick<CompState, 'knee' | 'detector' | 'scHpfOn' | 'scHpfFreq' | 'mix'>> = {},
): CompState {
  return { ...DEF.comp, on: true, thresholdDb, ratio, attackMs, releaseMs, makeupDb, knee: 'soft', detector: 'peak', ...extra };
}

function gate(
  thresholdDb: number,
  depthDb: number,
  attackMs: number,
  holdMs: number,
  releaseMs: number,
  extra: Partial<Pick<GateState, 'scHpfOn' | 'scHpfFreq' | 'scLpfOn' | 'scLpfFreq'>> = {},
): GateState {
  return { ...DEF.gate, on: true, thresholdDb, depthDb, attackMs, holdMs, releaseMs, ...extra };
}

// ---- Block presets, reused by the channel presets ----

const VOCAL_CLARITY_PEQ = peq(band(100, 0, 'shelf'), band(300, -3), band(3000, 2), band(10000, 1.5, 'shelf'));
const VOCAL_HPF = hpf(100, 18);
const KICK_PUNCH_PEQ = peq(band(60, 3), band(350, -4), band(3500, 3), band(10000, 0, 'shelf'));
const KICK_HPF = hpf(40);
const MUD_CUT_PEQ = peq(band(100, 0, 'shelf'), band(250, -4), band(2500, 0), band(8000, 0, 'shelf'));

const VOCAL_GENTLE = comp(-2, 3, 10, 200, 3);
const VOCAL_FIRM = comp(-2, 4, 5, 150, 4);
const BASS_EVEN = comp(-4, 4, 20, 250, 3, { detector: 'rms' });
const SPEECH_COMP = comp(-4, 4, 10, 200, 4);

const TOM_GATE = gate(-16, 40, 0.5, 200, 300);
const KICK_TIGHT_GATE = gate(-12, 60, 0.1, 60, 80);

// ---- Channel presets ----

function channel(partial: Partial<ChannelLibData>): ChannelLibData {
  return { hpf: DEF.hpf, gate: DEF.gate, peq: DEF.peq, comp: DEF.comp, pan: 0, ...partial };
}

const CHANNELS: ReadonlyArray<[string, ChannelLibData]> = [
  ['Lead vocal', channel({ hpf: VOCAL_HPF, peq: VOCAL_CLARITY_PEQ, comp: VOCAL_GENTLE })],
  ['Backing vocal', channel({ hpf: hpf(120, 18), peq: peq(band(120, 0, 'shelf'), band(300, -2), band(3000, 1), band(10000, 1, 'shelf')), comp: comp(0, 4, 10, 200, 2) })],
  [
    'Kick',
    channel({
      hpf: KICK_HPF,
      gate: gate(-20, 40, 0.5, 100, 150),
      peq: KICK_PUNCH_PEQ,
      comp: comp(4, 4, 15, 100, 2, { knee: 'hard' }), // 15 ms attack lets the beater click through
    }),
  ],
  [
    'Snare',
    channel({
      hpf: hpf(80),
      gate: gate(-16, 30, 0.5, 150, 200),
      peq: peq(band(200, 2), band(450, -3), band(4000, 2), band(10000, 1, 'shelf')),
      comp: comp(4, 3, 10, 120, 2, { knee: 'hard' }),
    }),
  ],
  ['Bass DI', channel({ hpf: hpf(40), peq: peq(band(80, 1, 'shelf'), band(250, -2), band(800, 2), band(8000, 0, 'shelf')), comp: BASS_EVEN })],
  [
    'Acoustic guitar',
    channel({ hpf: hpf(100, 18), peq: peq(band(100, 0, 'shelf'), band(250, -3), band(3000, 1), band(10000, 2, 'shelf')), comp: comp(0, 3, 15, 200, 2, { detector: 'rms' }) }),
  ],
  // Amp already compresses, so the comp stays out.
  ['Electric guitar', channel({ hpf: hpf(100), peq: peq(band(100, 0, 'shelf'), band(400, -2), band(3500, -2, 'bell', 0.5), band(8000, -2, 'shelf')) })],
  ['Keys', channel({ hpf: hpf(60), peq: peq(band(100, 0, 'shelf'), band(300, -2), band(2500, 0), band(10000, 1, 'shelf')), comp: comp(2, 3, 30, 300, 1, { detector: 'rms' }) })],
  ['Speech', channel({ hpf: hpf(120, 18), peq: peq(band(120, 0, 'shelf'), band(250, -3), band(3000, 2), band(8000, 1, 'shelf')), comp: SPEECH_COMP })],
];

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

function entry(kind: LibraryEntry['kind'], name: string, data: LibraryEntry['data']): LibraryEntry {
  return structuredClone({ id: `f-${kind}-${slug(name)}`, kind, name, savedAt: SAVED_AT, factory: true, data }) as LibraryEntry;
}

export const FACTORY_ENTRIES: readonly LibraryEntry[] = [
  ...CHANNELS.map(([name, data]) => entry('channel', name, data)),
  entry('gate', 'Tom', { gate: TOM_GATE }),
  entry('gate', 'Kick tight', { gate: KICK_TIGHT_GATE }),
  entry('peq', 'Vocal clarity', { peq: VOCAL_CLARITY_PEQ, hpf: VOCAL_HPF }),
  entry('peq', 'Kick punch', { peq: KICK_PUNCH_PEQ, hpf: KICK_HPF }),
  entry('peq', 'Mud cut', { peq: MUD_CUT_PEQ }),
  entry('comp', 'Vocal gentle 3:1', { comp: VOCAL_GENTLE }),
  entry('comp', 'Vocal firm 4:1', { comp: VOCAL_FIRM }),
  entry('comp', 'Bass even', { comp: BASS_EVEN }),
  entry('comp', 'Speech', { comp: SPEECH_COMP }),
];
