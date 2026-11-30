import { describe, expect, it } from 'vitest';
import { defaultAppState, defaultChannel, NUM_CHANNELS } from '../../src/state/model';
import { defaultLayers } from '../../src/state/layers';
import { exportMix, importMix, importMixText, MIX_FILE_VERSION, mixFileName, type MixFile } from '../../src/state/serialize';

function richState() {
  const st = defaultAppState();
  const c0 = st.mix.channels[0]!;
  c0.name = 'Kick';
  c0.color = '#e5484d';
  c0.source = 'stem';
  c0.stemId = 'Kick.wav';
  c0.stereo = false;
  c0.preamp = { gainDb: 32, trimDb: -3, pad: true, polarity: true };
  c0.hpf = { on: true, freq: 60, slope: 18 };
  c0.gate = { on: true, thresholdDb: -30, depthDb: 50, attackMs: 0.2, holdMs: 250, releaseMs: 300, scHpfOn: true, scHpfFreq: 250, scLpfOn: true, scLpfFreq: 6000 };
  c0.peq.on = false;
  c0.peq.bands[0] = { freq: 80, gainDb: 3, q: 1.2, type: 'hpf' };
  c0.peq.bands[1] = { freq: 400, gainDb: -4, q: 3, type: 'bell' };
  c0.comp = { on: true, thresholdDb: -6, ratio: 100, attackMs: 5, releaseMs: 120, makeupDb: 4, knee: 'hard', detector: 'rms', scHpfOn: true, scHpfFreq: 150, mix: 60 };
  c0.mute = true;
  c0.fader = 0.6;
  c0.pan = -0.3;
  const c1 = st.mix.channels[1]!;
  c1.source = 'sine';
  c1.name = 'Sine 1k';
  c1.fader = 0.75;
  st.mix.main = { fader: 0.5, mute: true };
  return st;
}

describe('exportMix', () => {
  it('writes the envelope, settings and stem names, no ids', () => {
    const file = exportMix(richState(), { now: () => new Date('2026-11-29T10:00:00Z'), stemName: (id) => (id === 'Kick.wav' ? '01 Kick.wav' : undefined) });
    expect(file.app).toBe('mixbench');
    expect(file.kind).toBe('mix');
    expect(file.version).toBe(MIX_FILE_VERSION);
    expect(file.savedAt).toBe('2026-11-29T10:00:00.000Z');
    expect(file.stems).toEqual({ '0': '01 Kick.wav' });
    expect(file.mix.channels).toHaveLength(defaultAppState().mix.channels.length);
    const c0 = file.mix.channels[0]! as unknown as Record<string, unknown>;
    expect(c0['id']).toBeUndefined();
    expect(c0['stemId']).toBeUndefined();
    expect(c0['name']).toBe('Kick');
    expect(file.mix.main).toEqual({ fader: 0.5, mute: true });
    // JSON-safe: no Infinity, no functions.
    expect(JSON.parse(JSON.stringify(file))).toEqual(file);
  });
  it('names the download by date', () => {
    expect(mixFileName(new Date(2026, 0, 5))).toBe('mixbench-mix-2026-01-05.json');
  });
});

describe('importMix round trip', () => {
  it('restores every setting and re-attaches loaded stems by file name', () => {
    const src = richState();
    const file = exportMix(src, { stemName: () => '01 Kick.wav' });
    const json = JSON.parse(JSON.stringify(file)) as unknown;
    const current = defaultAppState();
    const res = importMix(json, current, [{ id: 'kick#2', fileName: '01 Kick.wav', channels: 1 }]);
    expect(res.warnings).toEqual([]);
    expect(res.missingStems).toEqual([]);
    const c0 = res.state.mix.channels[0]!;
    expect(c0.stemId).toBe('kick#2');
    expect(c0.source).toBe('stem');
    // Everything except the runtime id and the (never saved) PAFL key round-trips.
    const expected = { ...src.mix.channels[0]!, stemId: 'kick#2', pafl: false };
    expect(c0).toEqual(expected);
    expect(res.state.mix.channels[1]).toEqual(src.mix.channels[1]);
    expect(res.state.mix.main).toEqual(src.mix.main);
    // ui / transport untouched
    expect(res.state.ui).toEqual(current.ui);
    expect(res.state.transport).toEqual(current.transport);
  });

  it('reports missing stems and keeps the file name as the pending stem id', () => {
    const file = exportMix(richState());
    const res = importMix(JSON.parse(JSON.stringify(file)), defaultAppState(), []);
    expect(res.missingStems).toEqual(['Kick.wav']);
    expect(res.state.mix.channels[0]!.source).toBe('stem');
    expect(res.state.mix.channels[0]!.stemId).toBe('Kick.wav');
  });

  it('matches stems case-insensitively and takes stereo from the loaded stem', () => {
    const file = exportMix(richState());
    const res = importMix(file, defaultAppState(), [{ id: 'KICK.WAV', fileName: 'KICK.WAV', channels: 2 }]);
    expect(res.state.mix.channels[0]!.stemId).toBe('KICK.WAV');
    expect(res.state.mix.channels[0]!.stereo).toBe(true);
  });

  it('refuses other apps and kinds with a clear error', () => {
    expect(() => importMix({ app: 'otherdaw', kind: 'session' }, defaultAppState())).toThrow(/otherdaw/);
    expect(() => importMix({ app: 'mixbench', kind: 'scene' }, defaultAppState())).toThrow(/not a Mixbench mix/);
    expect(() => importMix(null, defaultAppState())).toThrow(/not a Mixbench mix/);
    expect(() => importMix([], defaultAppState())).toThrow();
    expect(() => importMix('{}', defaultAppState())).toThrow();
    expect(() => importMixText('not json', defaultAppState())).toThrow(/valid JSON/);
  });

  it('clamps every number to its console range and snaps enums', () => {
    const file = exportMix(richState());
    const c0 = file.mix.channels[0]! as unknown as Record<string, Record<string, unknown>>;
    c0['preamp'] = { gainDb: 999, trimDb: -99, pad: 'yes', polarity: 1 };
    c0['hpf'] = { on: true, freq: 5, slope: 17 };
    c0['gate'] = { thresholdDb: 40, depthDb: -5, attackMs: 0, holdMs: 1e9, releaseMs: 'fast', scHpfOn: 'yes', scHpfFreq: 1, scLpfOn: 1, scLpfFreq: 1e6 };
    c0['comp'] = { thresholdDb: -100, ratio: 'inf', attackMs: 0.001, releaseMs: 5, makeupDb: 30, knee: 'medium', detector: 'avg', scHpfOn: 'on', scHpfFreq: 99999, mix: -20 };
    c0['peq'] = { on: 'no', bands: [{ freq: 1, gainDb: 40, q: -1, type: 'lpf' }, { type: 'shelf' }, null, { type: 'lpf', freq: 99999 }] };
    (c0 as Record<string, unknown>)['fader'] = 2;
    (c0 as Record<string, unknown>)['pan'] = -9;
    (c0 as Record<string, unknown>)['color'] = 'javascript:alert(1)';
    (c0 as Record<string, unknown>)['name'] = '   ';
    (file.mix as { main: unknown }).main = { fader: 7, mute: 'x' };
    const res = importMix(file, defaultAppState());
    const c = res.state.mix.channels[0]!;
    const def = defaultChannel(0);
    expect(c.preamp).toEqual({ gainDb: 60, trimDb: -24, pad: def.preamp.pad, polarity: def.preamp.polarity });
    expect(c.hpf).toEqual({ on: true, freq: 20, slope: 18 });
    expect(c.gate).toEqual({ on: def.gate.on, thresholdDb: 18, depthDb: 0, attackMs: 0.05, holdMs: 5000, releaseMs: def.gate.releaseMs, scHpfOn: false, scHpfFreq: 20, scLpfOn: false, scLpfFreq: 20000 });
    expect(c.comp).toEqual({ on: def.comp.on, thresholdDb: -46, ratio: 100, attackMs: 0.03, releaseMs: 50, makeupDb: 18, knee: def.comp.knee, detector: def.comp.detector, scHpfOn: false, scHpfFreq: 2000, mix: 0 });
    expect(c.peq.on).toBe(def.peq.on);
    expect(c.peq.bands[0]).toEqual({ freq: 20, gainDb: 15, q: 0.3, type: def.peq.bands[0].type }); // LF cannot be lpf
    expect(c.peq.bands[1]!.type).toBe('bell'); // LM is bell only
    expect(c.peq.bands[2]).toEqual(def.peq.bands[2]);
    expect(c.peq.bands[3]).toEqual({ ...def.peq.bands[3], type: 'lpf', freq: 20000 });
    expect(c.fader).toBe(1);
    expect(c.pan).toBe(-1);
    expect(c.color).toBe(def.color);
    expect(c.name).toBe(def.name);
    expect(res.state.mix.main).toEqual({ fader: 1, mute: false });
  });

  it('fills missing fields from defaults and ignores unknown ones (forward compatible)', () => {
    const current = defaultAppState();
    const json = {
      app: 'mixbench',
      kind: 'mix',
      version: 7,
      futureThing: { a: 1 },
      mix: {
        channels: [{ name: 'Vox', preamp: { gainDb: 24, sparkle: 3 }, comp: { on: true }, newBlock: {} }],
        main: { fader: 0.6, extra: true },
      },
      stems: {},
    };
    const res = importMix(json, current);
    expect(res.warnings.some((w) => /newer Mixbench/.test(w))).toBe(true);
    const c0 = res.state.mix.channels[0]!;
    expect(c0.name).toBe('Vox');
    expect(c0.preamp).toEqual({ ...defaultChannel(0).preamp, gainDb: 24 });
    expect(c0.comp).toEqual({ ...defaultChannel(0).comp, on: true });
    expect(c0.hpf).toEqual(defaultChannel(0).hpf);
    expect((c0 as unknown as Record<string, unknown>)['newBlock']).toBeUndefined();
    // Channels the file does not mention are reset to defaults.
    expect(res.state.mix.channels[5]).toEqual(defaultChannel(5));
    expect(res.state.mix.main).toEqual({ fader: 0.6, mute: false });
  });

  it('reads a file saved before side-chain filters and Mix existed: they come in off, Mix 100 %', () => {
    const json = {
      app: 'mixbench',
      kind: 'mix',
      version: 1,
      mix: {
        channels: [
          {
            gate: { on: true, thresholdDb: -20, depthDb: 30, attackMs: 1, holdMs: 50, releaseMs: 100 },
            comp: { on: true, thresholdDb: -4, ratio: 4, attackMs: 5, releaseMs: 150, makeupDb: 3, knee: 'hard', detector: 'peak' },
          },
        ],
        main: { fader: 0.75, mute: false },
      },
      stems: {},
    };
    const res = importMix(json, defaultAppState());
    const c0 = res.state.mix.channels[0]!;
    const def = defaultChannel(0);
    expect(c0.gate).toEqual({ on: true, thresholdDb: -20, depthDb: 30, attackMs: 1, holdMs: 50, releaseMs: 100, scHpfOn: false, scHpfFreq: def.gate.scHpfFreq, scLpfOn: false, scLpfFreq: def.gate.scLpfFreq });
    expect(c0.comp.scHpfOn).toBe(false);
    expect(c0.comp.scHpfFreq).toBe(def.comp.scHpfFreq);
    expect(c0.comp.mix).toBe(100);
    expect(res.warnings).toEqual([]);
  });

  it('round-trips side-chain filters and Mix through export and import', () => {
    const st = defaultAppState();
    const c = st.mix.channels[3]!;
    c.gate = { ...c.gate, scHpfOn: true, scHpfFreq: 300, scLpfOn: true, scLpfFreq: 4000 };
    c.comp = { ...c.comp, scHpfOn: true, scHpfFreq: 180, mix: 35 };
    const back = importMix(JSON.parse(JSON.stringify(exportMix(st))), defaultAppState()).state.mix.channels[3]!;
    expect(back.gate).toEqual(c.gate);
    expect(back.comp).toEqual(c.comp);
  });

  it('copes with an old file that has no version, no stems and a stem channel without a name', () => {
    const json = { app: 'mixbench', kind: 'mix', mix: { channels: [{ source: 'stem', name: 'Kick' }] } };
    const res = importMix(json, defaultAppState());
    expect(res.warnings.some((w) => /no version/.test(w))).toBe(true);
    expect(res.state.mix.channels[0]!.source).toBe('none'); // nothing to attach
    expect(res.missingStems).toEqual([]);
  });

  it('warns when the file has more channels than the desk and when there is no mix section', () => {
    const many = { app: 'mixbench', kind: 'mix', version: 1, mix: { channels: Array.from({ length: 200 }, () => ({})) }, stems: {} };
    expect(importMix(many, defaultAppState()).warnings.some((w) => /200 channels/.test(w))).toBe(true);
    const none = { app: 'mixbench', kind: 'mix', version: 1 };
    const res = importMix(none, defaultAppState());
    expect(res.warnings.some((w) => /no mix section/.test(w))).toBe(true);
    expect(res.state.mix.channels[0]).toEqual(defaultChannel(0));
  });

  it('round-trips fader layers, keeps what it can of damaged ones, and uses the factory layout for missing ones', () => {
    const st = defaultAppState();
    st.mix.layers[2]![0] = 7; // layer C, slot 1 shows channel 8
    st.mix.layers[0]![3] = null;
    const file = exportMix(st);
    expect(file.mix.layers).toEqual(st.mix.layers);
    const ok = importMix(JSON.parse(JSON.stringify(file)), defaultAppState());
    expect(ok.state.mix.layers).toEqual(st.mix.layers);
    expect(ok.warnings).toEqual([]);

    // A short table: layer A's three slots are kept, its tail is empty, B-F get the factory layout.
    const bad: MixFile = { ...file, mix: { ...file.mix, layers: [[0, 1, 2]] as never } };
    const res = importMix(bad, defaultAppState());
    const want = defaultLayers(NUM_CHANNELS);
    want[0] = [0, 1, 2, ...Array<null>(21).fill(null)];
    expect(res.state.mix.layers).toEqual(want);
    expect(res.warnings.some((w) => /layer assignments/i.test(w))).toBe(true);

    // One unreadable slot (out of range, or a slot type this build does not know) is emptied; the rest stay.
    const outOfRange = structuredClone(file);
    outOfRange.mix.layers![0]![0] = NUM_CHANNELS + 5;
    (outOfRange.mix.layers![2] as unknown[])[1] = { kind: 'fxret', n: 1 };
    const res3 = importMix(outOfRange, defaultAppState());
    const want3 = structuredClone(st.mix.layers);
    want3[0]![0] = null;
    want3[2]![1] = null;
    expect(res3.state.mix.layers).toEqual(want3);
    expect(res3.warnings.some((w) => /layer assignments/i.test(w))).toBe(true);

    // Not a table at all: factory layout with a warning.
    const junk = importMix({ ...file, mix: { ...file.mix, layers: 'A' as never } }, defaultAppState());
    expect(junk.state.mix.layers).toEqual(defaultLayers(NUM_CHANNELS));
    expect(junk.warnings.some((w) => /factory layout/.test(w))).toBe(true);

    const old = { app: 'mixbench', kind: 'mix', version: 1, mix: { channels: [], main: { fader: 0.75, mute: false } }, stems: {} };
    const res2 = importMix(old, defaultAppState());
    expect(res2.state.mix.layers).toEqual(defaultLayers(NUM_CHANNELS));
    expect(res2.warnings).toEqual([]);
  });
});

describe('recall safe', () => {
  it('defaults to Preamp safe on', () => {
    expect(defaultAppState().mix.recallSafe).toEqual({ preamp: true });
  });

  it('round-trips through a mix file, on and off', () => {
    for (const on of [true, false]) {
      const st = defaultAppState();
      st.mix.recallSafe.preamp = on;
      const file = exportMix(st);
      expect(file.mix.recallSafe).toEqual({ preamp: on });
      const back = importMix(JSON.parse(JSON.stringify(file)), defaultAppState());
      expect(back.state.mix.recallSafe).toEqual({ preamp: on });
      expect(back.warnings).toEqual([]);
    }
  });

  it('old files without it, or with junk, load the default (on)', () => {
    const cur = defaultAppState();
    cur.mix.recallSafe.preamp = false;
    const file = exportMix(defaultAppState()) as unknown as { mix: Record<string, unknown> };
    delete file.mix['recallSafe'];
    expect(importMix(file, cur).state.mix.recallSafe).toEqual({ preamp: true });
    file.mix['recallSafe'] = { preamp: 'yes' };
    expect(importMix(file, cur).state.mix.recallSafe).toEqual({ preamp: true });
  });
});
