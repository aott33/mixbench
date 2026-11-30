import { describe, expect, it } from 'vitest';
import { defaultAppState, type AppState } from '../../src/state/model';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { dbToFaderPos, octavesToQ } from '../../src/audio/dsp/math';
import type { MeterHistory } from '../../src/course/monitor';
import { buildScenario, checkScenario, unavailableReason, type ScenarioCheckCtx } from '../../src/scenarios/checks';
import { SCENARIOS, scenarioFaults } from '../../src/scenarios/catalog';
import type { ScenarioId } from '../../src/scenarios/types';

const KICK = 0, BASS = 5, GTR = 8, VOX = 15;

function desk(stems: number[] = [KICK, BASS, GTR, VOX]): AppState {
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  for (const id of stems) {
    const c = st.mix.channels[id]!;
    c.source = 'stem';
    c.stemId = `${id}.wav`;
    c.fader = dbToFaderPos(0);
  }
  return st;
}

interface FakeOpts {
  span?: number;
  peaks?: Record<number, number>;
  gr?: number;
  level?: Record<number, number>;
  band?: number;
  frameS?: number;
}
function meters(o: FakeOpts = {}): MeterHistory {
  const frames = [0, 1, 2];
  return {
    maxPeak: (ch) => o.peaks?.[ch] ?? -Infinity,
    hitPk: (ch) => (o.peaks?.[ch] ?? -Infinity) >= 15,
    span: () => o.span ?? 10,
    framesIn: () => frames,
    framesSeconds: () => o.frameS ?? 5,
    medianGr: () => o.gr ?? NaN,
    levelDb: (ch) => o.level?.[ch] ?? -Infinity,
    bandLevelDb: () => o.band ?? -Infinity,
    lastChangeMs: () => -Infinity,
    lastInputChangeMs: () => -Infinity,
    playedSince: () => o.span ?? 10,
  };
}

function start(id: ScenarioId, st: AppState, peaks?: Record<string, number>): ScenarioCheckCtx {
  const r = buildScenario(id, st, { inputPeakAtUnityDb: (s) => peaks?.[s] ?? -24 }, 'practice', 7);
  if (!r.ok) throw new Error(r.reason);
  r.setup?.(st.mix);
  return { ...r.ctx, phrases: { duration: 30, phrases: [[0, 30]], loud: [[0, 10]], soft: [[20, 30]] } };
}

describe('scenario catalog', () => {
  it('has the 12 scenarios with 3 hints each and no fault values in the text', () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual([
      'hot-inputs', 'boomy-room', 'vocal-lost', 'thin-vocal', 'edgy-notes', 'quiet-intro', 'bright-vocal',
      'muddy-vocal', 'snare-spill', 'ringing-room', 'problem-song', 'quick-fixes',
    ]);
    for (const s of SCENARIOS) {
      expect(s.hints).toHaveLength(3);
      const text = [s.title, s.brief, s.task, ...s.hints, s.pass].join(' ');
      expect(text).not.toMatch(/singer|drummer|player|\bhe\b|\bshe\b|female|male|!/i);
    }
  });
  it('faults are repeatable per seed and edgy sits in 2.5 to 4 kHz', () => {
    expect(scenarioFaults('edgy-notes', 3)).toEqual(scenarioFaults('edgy-notes', 3));
    for (let seed = 1; seed < 50; seed++) {
      const f = scenarioFaults('edgy-notes', seed)[0]!;
      expect(f.kind === 'dyn-peak' && f.freq >= 2500 && f.freq <= 4000).toBe(true);
    }
  });
});

describe('availability', () => {
  it('needs a song, a bass for boomy room and a lead vocal for vocal scenarios', () => {
    expect(unavailableReason('hot-inputs', desk([]))).toBe('Load a song first.');
    expect(unavailableReason('boomy-room', desk([KICK, VOX]))).toBe('Needs a bass channel.');
    expect(unavailableReason('bright-vocal', desk([KICK, BASS]))).toBe('Needs a lead vocal channel.');
    expect(unavailableReason('bright-vocal', desk())).toBeNull();
  });
});

describe('inputs too hot', () => {
  it('setup lands each stem over Pk and pulls faders down', () => {
    const st = desk();
    start('hot-inputs', st, { '0.wav': -24, '15.wav': -38 }); // dBFS: -6 and -20 on the meter
    expect(st.mix.channels[KICK]!.preamp.gainDb).toBe(24);
    expect(st.mix.channels[VOX]!.preamp.gainDb).toBe(38);
    expect(st.mix.channels[KICK]!.fader).toBeCloseTo(dbToFaderPos(-28));
  });
  it('passes only with peaks -6 to +12, no Pk and faders in range', () => {
    const st = desk();
    const ctx = start('hot-inputs', st);
    const ok = { [KICK]: 6, [BASS]: 3, [GTR]: 0, [VOX]: 9 };
    expect(checkScenario('hot-inputs', st, meters({ peaks: { ...ok, [VOX]: 16 } }), ctx).hint).toBe('VOX 1 is hitting Pk; lower its Gain.');
    expect(checkScenario('hot-inputs', st, meters({ peaks: { ...ok, [GTR]: -9 } }), ctx).hint).toMatch(/below -6/);
    expect(checkScenario('hot-inputs', st, meters({ peaks: ok }), ctx).hint).toMatch(/4 faders outside/);
    for (const c of st.mix.channels) if (c.source === 'stem') c.fader = dbToFaderPos(-2);
    expect(checkScenario('hot-inputs', st, meters({ peaks: ok }), ctx).done).toBe(true);
  });
});

describe('boomy room', () => {
  it('needs a 3 dB bass cut in 100 to 250 Hz and the HPF on all but bass and kick', () => {
    const st = desk();
    const ctx = start('boomy-room', st);
    expect(ctx.target).toBe(BASS);
    const lm = st.mix.channels[BASS]!.peq.bands[1];
    lm.gainDb = -4;
    lm.freq = 500;
    expect(checkScenario('boomy-room', st, meters(), ctx).hint).toMatch(/above 250 Hz/);
    lm.freq = 160;
    expect(checkScenario('boomy-room', st, meters(), ctx).hint).toBe('2 channels still have the HPF out. Press In on the HPF tab.');
    st.mix.channels[GTR]!.hpf.on = true;
    st.mix.channels[VOX]!.hpf.on = true;
    expect(checkScenario('boomy-room', st, meters(), ctx).done).toBe(true);
    lm.gainDb = -2;
    expect(checkScenario('boomy-room', st, meters(), ctx).done).toBe(false);
  });
});

describe('thin vocal', () => {
  it('setup puts the vocal HPF at 250 Hz; pass at 80 to 150 Hz', () => {
    const st = desk();
    const ctx = start('thin-vocal', st);
    const hpf = st.mix.channels[VOX]!.hpf;
    expect(hpf.freq).toBe(250);
    expect(checkScenario('thin-vocal', st, meters(), ctx).hint).toMatch(/above 150 Hz/);
    hpf.freq = 60;
    expect(checkScenario('thin-vocal', st, meters(), ctx).hint).toMatch(/below 80 Hz/);
    hpf.freq = 100;
    expect(checkScenario('thin-vocal', st, meters(), ctx).done).toBe(true);
  });
});

describe('edgy loud notes', () => {
  it('needs an HM cut of 2 dB or more, 2.5 to 4 kHz, 1/2 oct or narrower', () => {
    const st = desk();
    const ctx = start('edgy-notes', st);
    const hm = st.mix.channels[VOX]!.peq.bands[2];
    hm.gainDb = -3;
    hm.freq = 3200;
    expect(checkScenario('edgy-notes', st, meters(), ctx).hint).toMatch(/too wide/);
    hm.q = octavesToQ(0.5);
    expect(checkScenario('edgy-notes', st, meters(), ctx).done).toBe(true);
    hm.gainDb = 2;
    expect(checkScenario('edgy-notes', st, meters(), ctx).hint).toMatch(/boosting/);
  });
});

describe('bright vocal', () => {
  it('needs a 2 to 4 dB HM or HF cut at 4 to 8 kHz and no cut below 2 kHz', () => {
    const st = desk();
    const ctx = start('bright-vocal', st);
    const peq = st.mix.channels[VOX]!.peq;
    peq.bands[3].gainDb = -3;
    peq.bands[3].freq = 6000;
    expect(checkScenario('bright-vocal', st, meters(), ctx).done).toBe(true);
    peq.bands[3].gainDb = -6;
    expect(checkScenario('bright-vocal', st, meters(), ctx).hint).toMatch(/over 4 dB/);
    peq.bands[3].gainDb = -3;
    peq.bands[1].gainDb = -2;
    expect(checkScenario('bright-vocal', st, meters(), ctx).hint).toMatch(/below 2 kHz/);
    // The channel HPF is not a PEQ cut.
    peq.bands[1].gainDb = 0;
    st.mix.channels[VOX]!.hpf.on = true;
    expect(checkScenario('bright-vocal', st, meters(), ctx).done).toBe(true);
  });
});

describe('vocal gets lost', () => {
  it('needs 3 to 8 dB GR on loud phrases and the vocal near the loudest other channel, band kept up', () => {
    const st = desk();
    const ctx = start('vocal-lost', st);
    st.mix.channels[VOX]!.comp.on = true;
    const level = { [KICK]: -20, [BASS]: -18, [GTR]: -22, [VOX]: -24 };
    expect(checkScenario('vocal-lost', st, meters({ gr: -1, level }), ctx).hint).toMatch(/under 3 dB/);
    expect(checkScenario('vocal-lost', st, meters({ gr: -10, level }), ctx).hint).toMatch(/over 8 dB/);
    expect(checkScenario('vocal-lost', st, meters({ gr: -5, level }), ctx).hint).toMatch(/still under the band/);
    expect(checkScenario('vocal-lost', st, meters({ gr: -5, level: { ...level, [VOX]: -20 } }), ctx).done).toBe(true);
    st.mix.channels[BASS]!.mute = true;
    expect(checkScenario('vocal-lost', st, meters({ gr: -5, level: { ...level, [VOX]: -20 } }), ctx).hint).toMatch(/Keep the band up/);
  });
  it('waits for loud phrases after the last change', () => {
    const st = desk();
    const ctx = start('vocal-lost', st);
    st.mix.channels[VOX]!.comp.on = true;
    expect(checkScenario('vocal-lost', st, meters({ gr: -5, frameS: 1 }), ctx).hint).toMatch(/few loud phrases/);
  });
});

describe('quiet intro', () => {
  it('needs GR on loud phrases, make-up Gain +3 or more and soft phrases within 6 dB of the band', () => {
    const st = desk();
    const ctx = start('quiet-intro', st);
    const comp = st.mix.channels[VOX]!.comp;
    comp.on = true;
    expect(checkScenario('quiet-intro', st, meters({ gr: 0 }), ctx).hint).toMatch(/No GR/);
    expect(checkScenario('quiet-intro', st, meters({ gr: -5 }), ctx).hint).toMatch(/under \+3 dB/);
    comp.makeupDb = 4;
    expect(checkScenario('quiet-intro', st, meters({ gr: -5, band: -14, level: { [VOX]: -24 } }), ctx).hint).toMatch(/soft phrases are still under/);
    expect(checkScenario('quiet-intro', st, meters({ gr: -5, band: -14, level: { [VOX]: -19 } }), ctx).done).toBe(true);
  });
});
