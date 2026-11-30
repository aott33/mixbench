// Practice scenarios as data: the text the tech sees, and the hidden faults and room each one loads.
// Text describes the sound, never the person. Checks live in checks.ts.
import type { FaultSpec, Level4ScenarioId, RoomPreset, ScenarioId } from './types';

export interface ScenarioText {
  id: ScenarioId;
  title: string;
  /** What the tech hears and what to fix. */
  brief: string;
  /** One line. "{ch}" is the target channel's name. */
  task: string;
  /** Gentle to direct; shown one at a time. */
  hints: [string, string, string];
  pass: string;
  /**
   * What the scenario needs on the desk. 'snare': a snare (or tom) and a kick, both with stems;
   * 'vocal-bass': a lead vocal (the target) and a bass.
   */
  needs: 'any' | 'bass' | 'vocal' | 'snare' | 'vocal-bass';
  /** false: course only, not listed on the Practice tab (quick-fixes runs as timed course steps). */
  practice?: false;
}

export const SCENARIOS: readonly ScenarioText[] = [
  {
    id: 'hot-inputs',
    title: 'Inputs too hot',
    brief: 'The mix sounds harsh and Pk lamps keep lighting. The faders are almost at the bottom to keep it quiet. Fix the gain structure, not just the volume.',
    task: 'Play the song and set every channel so peaks sit between -6 and +12 with no Pk, and faders sit between -10 and +5.',
    hints: [
      'A low fader does not fix a hot input. Look at where the level comes in.',
      'Sel each channel with a lit Pk lamp and open the Preamp tab.',
      'Lower Preamp Gain until peaks sit between -6 and +12, then bring the fader up to near 0.',
    ],
    pass: 'Gains are clean and the faders have room to move.',
    needs: 'any',
  },
  {
    id: 'boomy-room',
    title: 'Boomy room',
    brief: 'The low end is thick and muddy, and the bass covers the kick and the vocal. Room sim is on, so the room adds to the build-up. Clean up the low mids.',
    task: 'Cut {ch} by at least 3 dB between 100 and 250 Hz, and put the HPF in on every channel except {ch} and Kick.',
    hints: [
      'Mud lives in the low mids. Which channel carries the most of it?',
      'Sel {ch} and open PEQ. The LM band is a good place to start.',
      'Cut LM by 3 to 6 dB with its Freq between 100 and 250 Hz. Then press HPF In on the other channels.',
    ],
    pass: 'The low end is tighter and the kick and vocal come through.',
    needs: 'bass',
  },
  {
    id: 'vocal-lost',
    title: 'Vocal gets lost',
    brief: 'The vocal is fine in quiet parts but drops behind the band when it gets loud. The level jumps around too much for the fader to follow. Even it out so it stays on top.',
    task: 'Set the Comp on {ch} so GR reads 3 to 8 dB on loud phrases, and the vocal sits above the band.',
    hints: [
      'The fader moves the whole vocal. You need something that controls the loud phrases only.',
      'Sel {ch}, open Comp and press In. Watch the GR meter on a loud phrase.',
      'Ratio about 3:1, lower Threshold until GR reads 3 to 8 dB on loud phrases, then add Gain until the vocal sits on top.',
    ],
    pass: 'The vocal holds its place through the loud parts.',
    needs: 'vocal',
  },
  {
    id: 'thin-vocal',
    title: 'Vocal sounds thin',
    brief: 'The vocal sounds small and papery, with no warmth or body. Something early in the chain is taking too much away.',
    task: 'Set the HPF on {ch} so its cutoff sits between 80 and 150 Hz.',
    hints: [
      'Body in a vocal sits in the low mids and upper bass. What removes lows?',
      'Sel {ch} and check the HPF tab.',
      'Lower HPF Freq to about 100 Hz. Keep In pressed.',
    ],
    pass: 'The vocal has its body back and rumble stays out.',
    needs: 'vocal',
  },
  {
    id: 'edgy-notes',
    title: 'Edgy loud notes',
    brief: 'The vocal turns sharp and piercing on loud notes. Quiet phrases sound fine. Find the edge and take it out without dulling the whole vocal.',
    task: 'On {ch}, set a narrow HM cut of at least 2 dB between 2.5 and 4 kHz.',
    hints: [
      'The edge is a narrow band in the upper mids. A wide cut will dull the vocal.',
      'Sel {ch} and open PEQ. Boost HM narrow and sweep the Freq on a loud phrase until the edge jumps out.',
      'Set HM Width to 1/2 oct or narrower, Freq between 2.5 and 4 kHz, and Gain at -2 to -4 dB.',
    ],
    pass: 'The loud notes stay clear without the edge.',
    needs: 'vocal',
  },
  {
    id: 'quiet-intro',
    title: 'Quiet intro',
    brief: 'The vocal is clear in the full sections but hard to hear in the soft ones. Raising the fader for the intro makes the loud parts too much. Even out the vocal so both work.',
    task: 'Set the Comp on {ch} so loud phrases show 3 to 8 dB of GR, then add make-up Gain until the soft phrases are clear against the band.',
    hints: [
      'You want the loud phrases down and the soft ones up. One control set does both.',
      'Sel {ch}, open Comp and press In. Lower Threshold until loud phrases show GR.',
      'Ratio about 3:1, GR 3 to 8 dB on loud phrases, then raise Comp Gain by about the same amount so the soft phrases come up.',
    ],
    pass: 'The soft phrases are clear and the loud ones stay in place.',
    needs: 'vocal',
  },
  {
    id: 'bright-vocal',
    title: 'Bright vocal',
    brief: 'The vocal is a little bright in the upper mids and highs. It is not wrong, just tiring after a while. Soften the top without losing clarity.',
    task: 'On {ch}, cut HM or HF by 2 to 4 dB between 4 and 8 kHz, with no cut below 2 kHz.',
    hints: [
      'The brightness is high up, above where the vocal has its body and words.',
      'Sel {ch} and open PEQ. Try HM as a Bell or HF as a Shelf.',
      'Cut 2 to 4 dB with the Freq between 4 and 8 kHz. Leave LF and LM alone.',
    ],
    pass: 'The top is smoother and the words are still clear.',
    needs: 'vocal',
  },
  // ---- Level 4 (course Level 4 "Advanced") ----
  {
    id: 'muddy-vocal',
    title: 'Muddy vocal',
    brief: 'The vocal sounds boxy and dull, as if it is behind a curtain. The words are hard to follow under the band. The HPF is out as well. Clean it up from the start of the chain.',
    task: 'On {ch}, put the HPF in at 80 to 150 Hz, cut the low mid mud between 200 and 500 Hz, and lift the presence between 2.5 and 5 kHz.',
    hints: [
      'Start at the bottom of the chain and work up. What should every vocal have in?',
      'Sel {ch}, press HPF In. Then open PEQ, boost LM narrow and sweep between 200 and 500 Hz until it sounds boxiest.',
      'Turn that LM boost into a 3 to 5 dB cut at a 1 oct Width, then raise HM 2 to 3 dB around 3 kHz.',
    ],
    pass: 'The vocal is clear and forward without sounding thin or harsh.',
    needs: 'vocal',
  },
  {
    id: 'snare-spill',
    title: 'Snare spill',
    brief: 'The snare channel carries a lot of kick, so the low end flams and gets muddy every time the snare fader comes up. A gate should help, but set the usual way it either chops soft snare hits or lets the kick through.',
    task: 'Put the Gate in on {ch} so each snare hit opens it and kick hits do not, with Depth 15 dB or more.',
    hints: [
      "PAFL {ch} and watch the gate's Open lamp. When does it light without a snare hit?",
      'Sel {ch}, open Gate, press In and set Threshold so snare hits open it. Then press SC HPF In.',
      'Raise SC HPF Freq until the Open lamp stays dark on kick hits, about 300 to 600 Hz, then lower Threshold until every snare hit opens it.',
    ],
    pass: 'The snare opens cleanly on every hit and the kick stays out of it.',
    needs: 'snare',
  },
  {
    id: 'ringing-room',
    title: 'Ringing room',
    brief: 'The room is hard and live today. One vocal mic picks up a ringing tone that hangs on after phrases end, like feedback about to start.',
    task: 'Cut the ring on {ch} by 5 dB or more with a narrow PEQ band, and keep its fader within 3 dB of where it was.',
    hints: [
      'Listen at the ends of phrases. Which vocal channel has the tone hanging on?',
      'PAFL {ch}, boost HM about 8 dB at its narrowest Width and sweep Freq slowly. The ring leaps out when you cross it.',
      'Make it a 6 to 9 dB cut, Width 1/3 oct or narrower. Leave the fader where it is.',
    ],
    pass: 'The ring is gone and the vocal keeps its level and tone.',
    needs: 'vocal',
  },
  {
    id: 'problem-song',
    title: 'Problem song',
    brief: 'This song has three problems at once: something distorts, the vocal is buried and the low end is boomy. Work through them in order of what hurts the service most.',
    task: 'Clear every Pk with Gain (peaks -6 to +12), bring {ch} up so it sits above the band, and cut the bass 3 dB or more between 100 and 250 Hz.',
    hints: [
      'Open the Overview and play. Look for the worst problem first: a lit Pk.',
      'Lower Gain on the channel hitting Pk until it peaks between -6 and +12. Then raise the {ch} fader until the words are clear on loud phrases.',
      'Last, Sel the bass, open PEQ and cut LM 3 to 6 dB with its Freq between 100 and 250 Hz.',
    ],
    pass: 'Nothing distorts, the words are clear and the low end is tight.',
    needs: 'vocal-bass',
  },
  {
    id: 'quick-fixes',
    title: 'Quick fixes',
    brief: 'Nothing is wrong yet. Play the song and stay ready: three problems arrive while it plays. Each one has a time limit, as it would in a service.',
    task: 'Fix a channel hitting Pk within 15 s, a vocal that drops out within 10 s, and act on the cue within 5 s.',
    hints: [
      'Keep your eyes moving across the meters, not on one channel.',
      'Open the Overview: a lit Pk or a dark meter stands out across 8 channels at once.',
      'A vocal that goes silent with a moving song is usually a mute. Look for a lit Mute key or a red edge tab.',
    ],
    pass: 'Three problems, three quick fixes. That is the speed a service needs.',
    needs: 'vocal',
    practice: false,
  },
];

/** Scenarios listed on the Practice tab (quick-fixes is course only). */
export const PRACTICE_SCENARIOS: readonly ScenarioText[] = SCENARIOS.filter((s) => s.practice !== false);

export function scenarioText(id: ScenarioId): ScenarioText {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`unknown scenario ${id}`);
  return s;
}

/** Room for Boomy room: low-mid build-up after Main LR. */
export const BOOMY_ROOM: RoomPreset = {
  bands: [
    { freq: 125, q: 2, gainDb: 5 },
    { freq: 250, q: 1.4, gainDb: 3 },
    { freq: 4000, q: 0.7, gainDb: 0 },
  ],
  wet: 0.12,
};

/** Room for Ringing room: hard and live, a little bright, more tail. The ring itself is baked into the vocal. */
export const LIVE_ROOM: RoomPreset = {
  bands: [
    { freq: 250, q: 1, gainDb: 0 },
    { freq: 1000, q: 1, gainDb: 0 },
    { freq: 3000, q: 0.7, gainDb: 2 },
  ],
  wet: 0.25,
};

/** Small deterministic generator so a seed always gives the same fault. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Other stems a scenario's faults read, found on the desk by the caller (null: not on this desk). */
export interface FaultStems {
  /** The Kick channel's stem, for the snare spill. */
  kickStemId?: string | null;
}

/** Kick spill into the snare mic: low-passed, 2 ms late, level set by the engine from a hit analysis. */
export function snareSpillFault(kickStemId: string): FaultSpec {
  return { kind: 'spill', fromStemId: kickStemId, lpfHz: 1500, delayMs: 2 };
}

/** The boomy low-mid peak on the bass (Boomy room, Problem song, the run-through). */
function boomyPeak(r: () => number): FaultSpec {
  return { kind: 'peak', freq: Math.round(125 + r() * 75), q: 1.4, gainDb: 6 };
}

/** Hidden faults on the scenario's target. Values never appear in the UI. */
export function scenarioFaults(id: ScenarioId | Level4ScenarioId, seed: number, stems: FaultStems = {}): FaultSpec[] {
  const r = rng(seed);
  switch (id) {
    case 'boomy-room':
      return [boomyPeak(r)];
    case 'vocal-lost':
      return [{ kind: 'loud-expand', ratio: 1.6, loudCutDb: 4 }];
    case 'edgy-notes':
      return [{ kind: 'dyn-peak', freq: Math.round(2600 + r() * 1300), q: 4, maxGainDb: 7 }];
    case 'quiet-intro':
      return [{ kind: 'soft-dip', dipDb: 10 }];
    case 'bright-vocal':
      return [{ kind: 'shelf', freq: 5000, gainDb: 3.5 }];
    case 'muddy-vocal':
      return [
        { kind: 'peak', freq: Math.round(250 * 2 ** (r() * 0.85)), q: 1.4, gainDb: 6 }, // 250..450 Hz
        { kind: 'shelf', freq: 2500, gainDb: -4 },
      ];
    case 'snare-spill':
      return stems.kickStemId ? [snareSpillFault(stems.kickStemId)] : [];
    case 'ringing-room':
      return [{ kind: 'ring', freq: Math.round(500 * 2 ** (r() * 2)), q: 30, gainDb: 9, decayS: 0.6 }]; // 500 Hz..2 kHz
    case 'hot-inputs':
    case 'thin-vocal':
    case 'problem-song': // the bass fault is in scenarioExtraFaults
    case 'quick-fixes':
      return []; // visible setup only (see setups in checks.ts)
  }
}

/** Faults a scenario puts on a channel other than its target; the caller pins the channel and stem. */
export interface ExtraFaultPreset {
  needs: 'bass' | 'vocal';
  faults: FaultSpec[];
}

/** Faults on channels other than the target (ScenarioState.extraFaults once resolved). */
export function scenarioExtraFaults(id: ScenarioId | Level4ScenarioId, seed: number): ExtraFaultPreset[] {
  if (id !== 'problem-song') return [];
  const r = rng(seed ^ 0x5bd1e995);
  return [{ needs: 'bass', faults: [boomyPeak(r)] }];
}

/** A mid-song fault starts at least this far from either end of the song. */
export const MID_SONG_MARGIN_S = 5;

/** Song position where a mid-song fault starts: 40 % in, at least 5 s from either end. */
export function midSongFromS(duration: number): number {
  const hi = Math.max(MID_SONG_MARGIN_S, duration - MID_SONG_MARGIN_S);
  return Math.min(Math.max(Math.round(0.4 * duration), MID_SONG_MARGIN_S), hi);
}

/**
 * The Sunday run-through's Song 1 fault (Level 5): an edgy lead vocal or a boomy bass, picked by seed from
 * what the desk has, starting at midSongFromS(duration). Null when the desk has neither.
 */
export function runThroughFault(seed: number, duration: number, has: { vocal: boolean; bass: boolean }): ExtraFaultPreset | null {
  const r = rng(seed);
  r(); // the first draw barely moves between nearby seeds
  const vocal = has.vocal && (!has.bass || r() < 0.5);
  if (!vocal && !has.bass) return null;
  const fromS = midSongFromS(duration);
  if (vocal) return { needs: 'vocal', faults: [{ kind: 'dyn-peak', freq: Math.round(2600 + r() * 1300), q: 4, maxGainDb: 7, fromS }] };
  return { needs: 'bass', faults: [{ ...boomyPeak(r), fromS }] };
}

export function scenarioRoom(id: ScenarioId | Level4ScenarioId): RoomPreset | null {
  if (id === 'boomy-room') return BOOMY_ROOM;
  if (id === 'ringing-room') return LIVE_ROOM;
  return null;
}
