// Level 4 scenario checks (muddy-vocal, snare-spill, ringing-room, problem-song) and the Quick fixes steps.
import { describe, expect, it } from 'vitest';
import { defaultAppState, type AppState } from '../../src/state/model';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { dbToFaderPos, faderPosToDb, octavesToQ } from '../../src/audio/dsp/math';
import type { MeterHistory } from '../../src/course/monitor';
import {
  buildScenario,
  checkScenario,
  pickProblemHot,
  scenarioTarget,
  unavailableReason,
  type EngineInfo,
  type ScenarioCheckCtx,
} from '../../src/scenarios/checks';
import { PRACTICE_SCENARIOS, SCENARIOS } from '../../src/scenarios/catalog';
import type { GateSimResult, ScenarioId, ScenarioState } from '../../src/scenarios/types';
import { findKick, findSnare } from '../../src/course/targets';
import { lessonsOf, lessonTask, LEVELS } from '../../src/course/levels';
import { checkQuickCue, checkQuickDrop, checkQuickHot, pickQuickHot, quickFixSteps, QUICK_FIX_CUE } from '../../src/course/quickfixes';
import { QUICK_FIX_CUE_LIMIT_S, QUICK_FIX_HOT_LIMIT_S, QUICK_FIX_MUTE_LIMIT_S } from '../../src/course/steps';

const KICK = 0, SNARE = 1, BASS = 5, GTR = 8, VOX = 15, VOX2 = 16;

function desk(stems: number[] = [KICK, SNARE, BASS, GTR, VOX, VOX2], files: Record<number, string> = {}): AppState {
  const st = defaultAppState();
  applyPreset(st, WORSHIP_24);
  for (const id of stems) {
    const c = st.mix.channels[id]!;
    c.source = 'stem';
    c.stemId = files[id] ?? `${id}.wav`;
    c.fader = dbToFaderPos(0);
  }
  return st;
}

interface FakeOpts {
  span?: number;
  peaks?: Record<number, number>;
  level?: Record<number, number>;
  frameS?: number;
  played?: number;
}
function meters(o: FakeOpts = {}): MeterHistory {
  const frames = [0, 1, 2];
  return {
    maxPeak: (ch) => o.peaks?.[ch] ?? -Infinity,
    hitPk: (ch) => (o.peaks?.[ch] ?? -Infinity) >= 15,
    span: () => o.span ?? 10,
    framesIn: () => frames,
    framesSeconds: () => o.frameS ?? 5,
    medianGr: () => NaN,
    levelDb: (ch) => o.level?.[ch] ?? -Infinity,
    bandLevelDb: () => -Infinity,
    lastChangeMs: () => -Infinity,
    lastInputChangeMs: () => -Infinity,
    playedSince: () => o.played ?? o.span ?? 10,
  };
}

function start(id: ScenarioId, st: AppState, engine: EngineInfo = { inputPeakAtUnityDb: () => -24 }, seed = 7): { ctx: ScenarioCheckCtx; state: ScenarioState } {
  const r = buildScenario(id, st, engine, 'practice', seed);
  if (!r.ok) throw new Error(r.reason);
  r.setup?.(st.mix);
  return { ctx: { ...r.ctx, phrases: { duration: 30, phrases: [[0, 30]], loud: [[0, 10]], soft: [[20, 30]] } }, state: r.state };
}

const hint = (id: ScenarioId, st: AppState, m: MeterHistory, ctx: ScenarioCheckCtx): string | undefined => {
  const r = checkScenario(id, st, m, ctx);
  return r.done ? 'DONE' : r.hint;
};

describe('Level 4 catalog and lessons', () => {
  it('quick-fixes is course only; the other four are on the Practice tab', () => {
    expect(PRACTICE_SCENARIOS.map((s) => s.id)).toEqual(SCENARIOS.filter((s) => s.id !== 'quick-fixes').map((s) => s.id));
  });
  it('five lessons, intros of at most 3 lines, no exclamation marks, no fault values', () => {
    const ls = lessonsOf(4);
    expect(ls.map((l) => l.id)).toEqual(['l4-clear-vocal', 'l4-snare-gate', 'l4-ringing-room', 'l4-problem-song', 'l4-quick-fixes']);
    expect(LEVELS.find((l) => l.level === 4)!.summary).toBe('Vocal clarity, the gate, a ringing room, a problem song, quick fixes.');
    const st = desk();
    for (const l of ls) {
      expect(l.intro.split('\n').length).toBeLessThanOrEqual(3);
      const text = [l.intro, l.task, ...(l.steps ?? []).flatMap((s) => [s.task, s.label, s.waitHint ?? ''])].join(' ');
      expect(text).not.toMatch(/!|singer|drummer|player|\bhe\b|\bshe\b/i);
      expect(lessonTask(l, st)).not.toContain('{ch}');
    }
    expect(lessonTask(ls[1]!, st)).toBe('Gate Snare so every snare hit opens it and the kick does not. Use SC HPF.');
    expect(lessonTask(ls[3]!, st)).toContain('bring VOX 1 above the band');
  });
});

describe('targets and availability', () => {
  it('snare: named Snare, then a snare stem, then a tom on Tom/OH; needs a kick too', () => {
    expect(findSnare(desk())).toBe(SNARE);
    expect(findKick(desk())).toBe(KICK);
    expect(unavailableReason('snare-spill', desk())).toBeNull();
    expect(unavailableReason('snare-spill', desk([SNARE, VOX]))).toBe('Needs Kick and Snare channels.');
    expect(unavailableReason('snare-spill', desk([KICK, VOX]))).toBe('Needs Kick and Snare channels.');
    // A snare stem on another channel.
    const moved = desk([KICK, GTR], { [GTR]: '02_SnareTop.wav' });
    expect(findSnare(moved)).toBe(GTR);
    // No snare: a tom on Tom/OH counts, a hat there does not.
    expect(findSnare(desk([KICK, 2], { 2: '03_Toms.wav' }))).toBe(2);
    expect(findSnare(desk([KICK, 2], { 2: '03_HiHat.wav' }))).toBeNull();
  });
  it('problem-song needs a lead vocal and a bass', () => {
    expect(unavailableReason('problem-song', desk([KICK, VOX]))).toBe('Needs a bass channel.');
    expect(unavailableReason('problem-song', desk([KICK, BASS]))).toBe('Needs a lead vocal channel.');
    expect(scenarioTarget('problem-song', desk())).toBe(VOX);
  });
});

describe('muddy vocal (Clear vocal)', () => {
  it('setup takes the HPF out; pass needs HPF 80-150, a mud cut, not gutted, and 1.5 to 6 dB presence', () => {
    const st = desk();
    st.mix.channels[VOX]!.hpf.on = true;
    const { ctx, state } = start('muddy-vocal', st);
    const mud = state.faults.find((f) => f.kind === 'peak')!;
    expect(mud.kind === 'peak' && mud.freq >= 250 && mud.freq <= 450).toBe(true);
    const freq = mud.kind === 'peak' ? mud.freq : 0;
    const c = st.mix.channels[VOX]!;
    const m = meters();
    expect(c.hpf.on).toBe(false);
    expect(hint('muddy-vocal', st, m, ctx)).toBe('The HPF on VOX 1 is out. Press In on the HPF tab.');
    c.hpf.on = true;
    c.hpf.freq = 200;
    expect(hint('muddy-vocal', st, m, ctx)).toMatch(/above 150 Hz/);
    c.hpf.freq = 60;
    expect(hint('muddy-vocal', st, m, ctx)).toMatch(/below 80 Hz/);
    c.hpf.freq = 100;
    c.peq.on = false;
    expect(hint('muddy-vocal', st, m, ctx)).toBe('Press In on the PEQ tab for VOX 1.');
    c.peq.on = true;
    expect(hint('muddy-vocal', st, m, ctx)).toMatch(/The mud is still there/);
    // A cut an octave away from the mud does not count.
    const lm = c.peq.bands[1];
    lm.freq = freq * 2.5;
    lm.gainDb = -4;
    lm.q = octavesToQ(1);
    expect(hint('muddy-vocal', st, m, ctx)).toMatch(/The mud is still there/);
    // Hint 3: a 3 to 5 dB cut at 1 oct, then HM +2 to +3 dB around 3 kHz.
    lm.freq = freq;
    expect(hint('muddy-vocal', st, m, ctx)).toBe('The vocal still sounds dull. Lift HM a little between 2.5 and 5 kHz.');
    lm.gainDb = -10;
    expect(hint('muddy-vocal', st, m, ctx)).toMatch(/too deep/);
    lm.gainDb = -4;
    const hm = c.peq.bands[2];
    hm.freq = 3000;
    hm.gainDb = 2.5;
    hm.q = octavesToQ(1);
    expect(hint('muddy-vocal', st, m, ctx)).toBe('DONE');
    hm.gainDb = 9;
    expect(hint('muddy-vocal', st, m, ctx)).toMatch(/presence lift is too much/);
    // An HF shelf lift counts as presence too.
    hm.gainDb = 0;
    const hf = c.peq.bands[3];
    hf.type = 'shelf';
    hf.freq = 2500;
    hf.gainDb = 3;
    expect(hint('muddy-vocal', st, m, ctx)).toBe('DONE');
  });
});

describe('snare spill (Snare gate)', () => {
  const sim = (r: Partial<GateSimResult>): GateSimResult => ({
    snareOpenShare: 1, kickOpenShare: 0, tailDb: 0, tailOk: true, snareCount: 20, kickCount: 15, ...r,
  });
  it('builds the spill fault from the Kick stem and judges with the gate simulation', () => {
    const st = desk();
    let next: GateSimResult | null = null;
    const seen: unknown[] = [];
    const engine: EngineInfo = { scenarioGateSim: (s) => (seen.push(s), next) };
    const { ctx, state } = start('snare-spill', st, engine);
    expect(state.target).toBe(SNARE);
    expect(state.faults).toEqual([{ kind: 'spill', fromStemId: `${KICK}.wav`, lpfHz: 1500, delayMs: 2 }]);
    const c = st.mix.channels[SNARE]!;
    expect(hint('snare-spill', st, meters(), ctx)).toBe('The Gate on Snare is out. Press In.');
    c.gate.on = true;
    c.gate.depthDb = 10;
    expect(hint('snare-spill', st, meters(), ctx)).toMatch(/Depth is under 15 dB/);
    c.gate.depthDb = 30;
    expect(hint('snare-spill', st, meters({ span: 0 }), ctx)).toBe('Press Play.');
    expect(hint('snare-spill', st, meters({ played: 1 }), ctx)).toBe('Keep playing a few seconds after your last change.');
    expect(hint('snare-spill', st, meters(), ctx)).toBe('Preparing...');
    next = sim({ kickOpenShare: 0.5 });
    expect(hint('snare-spill', st, meters(), ctx)).toBe('Kick hits still open the gate. Press SC HPF In and raise its Freq.');
    c.gate.scHpfOn = true;
    expect(hint('snare-spill', st, meters(), ctx)).toBe('Kick hits still open the gate. Raise SC HPF Freq or Threshold a little.');
    next = sim({ snareOpenShare: 0.8 });
    expect(hint('snare-spill', st, meters(), ctx)).toBe('Some snare hits do not open the gate. Lower Threshold.');
    next = sim({ tailDb: -6, tailOk: false });
    expect(hint('snare-spill', st, meters(), ctx)).toBe('The snare tail is cut short. Raise Hold or Release.');
    next = sim({ kickOpenShare: 0.1, snareOpenShare: 0.9 });
    expect(hint('snare-spill', st, meters(), ctx)).toBe('DONE');
    // The simulation is run on the channel's own settings.
    expect(seen.at(-1)).toBe(c);
  });
});

describe('ringing room', () => {
  it('needs a cut of 5 dB at the ring, narrow, with the fader kept within 3 dB', () => {
    const st = desk();
    const { ctx, state } = start('ringing-room', st);
    const ring = state.faults[0]!;
    expect(ring.kind).toBe('ring');
    const f = ring.kind === 'ring' ? ring.freq : 0;
    expect(f >= 500 && f <= 2000).toBe(true);
    const c = st.mix.channels[VOX]!;
    const m = meters();
    c.peq.on = false;
    expect(hint('ringing-room', st, m, ctx)).toBe('Press In on the PEQ tab for VOX 1.');
    c.peq.on = true;
    expect(hint('ringing-room', st, m, ctx)).toMatch(/The ring is still there/);
    const hm = c.peq.bands[2];
    hm.freq = f * 1.15; // close but not deep enough there
    hm.gainDb = -3;
    hm.q = octavesToQ(1 / 3);
    expect(hint('ringing-room', st, m, ctx)).toBe('Close. Cut a little deeper on that note.');
    // Hint 3: 6 to 9 dB, 1/3 oct or narrower, on the note.
    hm.freq = f;
    hm.gainDb = -8;
    expect(hint('ringing-room', st, m, ctx)).toBe('DONE');
    hm.q = octavesToQ(1.5);
    expect(hint('ringing-room', st, m, ctx)).toMatch(/too wide/);
    hm.q = octavesToQ(1 / 3);
    c.fader = dbToFaderPos(-5);
    expect(hint('ringing-room', st, m, ctx)).toBe('Keep the vocal up. Fix the ring with EQ, not the fader.');
    c.fader = dbToFaderPos(-2.5);
    expect(hint('ringing-room', st, m, ctx)).toBe('DONE');
  });
});

describe('problem song', () => {
  it('setup: one channel outside the vocal bank over Pk, VOX 1 down 8 dB, a boomy fault on the bass', () => {
    const st = desk();
    const { ctx, state } = start('problem-song', st, { inputPeakAtUnityDb: () => -24 });
    expect(state.target).toBe(VOX);
    expect(state.extraFaults).toEqual([{ target: BASS, stemId: `${BASS}.wav`, faults: [expect.objectContaining({ kind: 'peak', gainDb: 6 })] }]);
    expect(ctx.bass).toBe(BASS);
    expect([KICK, SNARE]).toContain(ctx.hot); // bank 1-8, not the bass; GTR (ch 9) shares VOX 1's bank
    expect(st.mix.channels[ctx.hot!]!.preamp.gainDb).toBe(24); // -24 dBFS at unity is -6 on the meter: +24 lands at +18
    expect(faderPosToDb(st.mix.channels[VOX]!.fader)).toBeCloseTo(-8, 1);
    for (let seed = 1; seed < 40; seed++) expect([KICK, SNARE]).toContain(pickProblemHot(st, VOX, BASS, seed / 40));
  });
  it('reports the highest-priority problem first: Pk, then the hot peak range, the vocal, then the bass', () => {
    const st = desk();
    const { ctx } = start('problem-song', st);
    const hot = ctx.hot!;
    const name = st.mix.channels[hot]!.name;
    const band = { [KICK]: -20, [SNARE]: -20, [BASS]: -20, [GTR]: -22, [VOX2]: -30 };
    const ok = { [KICK]: 4, [SNARE]: 4, [BASS]: 2, [GTR]: 0, [VOX]: 3, [VOX2]: 0 };
    expect(hint('problem-song', st, meters({ span: 0 }), ctx)).toBe('Press Play.');
    expect(hint('problem-song', st, meters({ peaks: { ...ok, [hot]: 18 } }), ctx)).toBe(`${name} is hitting Pk; lower its Gain.`);
    expect(hint('problem-song', st, meters({ peaks: { ...ok, [hot]: 13 } }), ctx)).toBe(`${name} peaks over +12; lower its Gain a little more.`);
    expect(hint('problem-song', st, meters({ peaks: { ...ok, [hot]: -9 } }), ctx)).toBe(`${name} peaks below -6; raise its Gain.`);
    expect(hint('problem-song', st, meters({ peaks: ok, frameS: 1 }), ctx)).toBe('Keep playing through a few loud phrases.');
    expect(hint('problem-song', st, meters({ peaks: ok, level: { ...band, [VOX]: -28 } }), ctx)).toBe('The vocal is still under the band; raise VOX 1.');
    // Pulling the band down instead of lifting the vocal.
    const down = structuredClone(st);
    for (const id of [KICK, SNARE, BASS, GTR, VOX2]) down.mix.channels[id]!.fader = dbToFaderPos(-15);
    expect(hint('problem-song', down, meters({ peaks: ok, level: { ...band, [VOX]: -20 } }), ctx)).toMatch(/Keep the band up/);
    st.mix.channels[VOX]!.fader = dbToFaderPos(0);
    const good = meters({ peaks: ok, level: { ...band, [VOX]: -21 } });
    expect(hint('problem-song', st, good, ctx)).toBe('Bass needs a cut of at least 3 dB; deepen the Gain.');
    const lm = st.mix.channels[BASS]!.peq.bands[1];
    lm.freq = 160;
    lm.gainDb = -4;
    st.mix.channels[BASS]!.peq.on = true;
    expect(hint('problem-song', st, good, ctx)).toBe('DONE');
  });
});

describe('quick fixes steps', () => {
  it('three steps at 25/55/85 % with the 15/10/5 s limits', () => {
    const steps = quickFixSteps();
    expect(steps.map((s) => [s.id, s.at, s.limitS])).toEqual([
      ['hot', 0.25, QUICK_FIX_HOT_LIMIT_S],
      ['drop', 0.55, QUICK_FIX_MUTE_LIMIT_S],
      ['cue', 0.85, QUICK_FIX_CUE_LIMIT_S],
    ]);
  });
  it('hot: a band channel outside the selected bank, Gain up over Pk; fixed when Gain is back and no Pk for 3 s', () => {
    const st = desk();
    st.ui.selected = KICK;
    const steps = quickFixSteps();
    const eff = steps[0]!.enter!({ state: st, engine: { inputPeakAtUnityDb: () => -24 }, history: { events: [], target: null }, rnd: () => 0.3 })!;
    const data = eff.data as { ch: number; before: number };
    expect(data.ch).toBe(GTR); // band stems: Kick, Snare, Bass in bank 1-8 (selected), Gtr 1 in 9-16
    expect(pickQuickHot(st, 0.9)).toBe(GTR);
    eff.mix!(st.mix);
    expect(st.mix.channels[GTR]!.preamp.gainDb).toBe(Math.max(data.before + 15, 24));
    expect(checkQuickHot(st, meters({ peaks: { [GTR]: 18 } }), data).hint).toBe('Something is hitting Pk. Find it and lower its Gain.');
    st.mix.channels[GTR]!.preamp.gainDb = data.before + 2;
    expect(checkQuickHot(st, meters({ played: 1 }), data).hint).toBe('Keep playing a few seconds.');
    expect(checkQuickHot(st, meters({ peaks: { [GTR]: 16 } }), data).done).toBe(false);
    expect(checkQuickHot(st, meters({ peaks: { [GTR]: 6 } }), data).done).toBe(true);
  });
  it('drop: VOX 1 muted, fixed when it is open (own mute and groups)', () => {
    const st = desk();
    const eff = quickFixSteps()[1]!.enter!({ state: st, engine: {}, history: { events: [], target: null }, rnd: () => 0 })!;
    eff.mix!(st.mix);
    expect(st.mix.channels[VOX]!.mute).toBe(true);
    expect(checkQuickDrop(st, VOX).hint).toBe('A vocal has gone quiet. Find it.');
    st.mix.channels[VOX]!.mute = false;
    st.mix.muteGroups.find((g) => g.name === 'VOX')!.on = true;
    expect(checkQuickDrop(st, VOX).done).toBe(false);
    st.mix.muteGroups.find((g) => g.name === 'VOX')!.on = false;
    expect(checkQuickDrop(st, VOX).done).toBe(true);
  });
  it('cue: shows the cue, opens the band, fixed when the band is muted and the vocals open', () => {
    const st = desk();
    const bandGroup = st.mix.muteGroups.find((g) => g.name === 'BAND')!;
    bandGroup.on = true; // left on from earlier: the cue opens it first
    const eff = quickFixSteps()[2]!.enter!({ state: st, engine: {}, history: { events: [], target: null }, rnd: () => 0 })!;
    expect(eff.cue).toBe(QUICK_FIX_CUE);
    eff.mix!(st.mix);
    expect(bandGroup.on).toBe(false);
    expect(checkQuickCue(st, VOX).hint).toBe('Mute the band now. The BAND mute group does it with one key.');
    bandGroup.on = true;
    expect(checkQuickCue(st, VOX).done).toBe(true);
    st.mix.muteGroups.find((g) => g.name === 'VOX')!.on = true;
    expect(checkQuickCue(st, VOX).cue).toBe('Keep the vocals open; only the band should be muted.');
    // Channel mutes count too, on a desk with no BAND group.
    const plain = desk();
    plain.mix.muteGroups = [];
    expect(checkQuickCue(plain, VOX).hint).toBe('Mute every band channel now.');
    for (const c of plain.mix.channels) if (c.source !== 'none' && !/vox/i.test(c.name)) c.mute = true;
    expect(checkQuickCue(plain, VOX).done).toBe(true);
  });
});
