// Practice scenarios as data: the text the tech sees, and the hidden faults and room each one loads.
// Text describes the sound, never the person. Checks live in checks.ts.
import type { FaultSpec, RoomPreset, ScenarioId } from './types';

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
  /** What the scenario needs on the desk. */
  needs: 'any' | 'bass' | 'vocal';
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
];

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

/** Small deterministic generator so a seed always gives the same fault. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Hidden faults for a scenario. Values never appear in the UI. */
export function scenarioFaults(id: ScenarioId, seed: number): FaultSpec[] {
  const r = rng(seed);
  switch (id) {
    case 'boomy-room':
      return [{ kind: 'peak', freq: Math.round(125 + r() * 75), q: 1.4, gainDb: 6 }];
    case 'vocal-lost':
      return [{ kind: 'loud-expand', ratio: 1.6, loudCutDb: 4 }];
    case 'edgy-notes':
      return [{ kind: 'dyn-peak', freq: Math.round(2600 + r() * 1300), q: 4, maxGainDb: 7 }];
    case 'quiet-intro':
      return [{ kind: 'soft-dip', dipDb: 10 }];
    case 'bright-vocal':
      return [{ kind: 'shelf', freq: 5000, gainDb: 3.5 }];
    case 'hot-inputs':
    case 'thin-vocal':
      return []; // visible setup only (see setups in checks.ts)
  }
}

export function scenarioRoom(id: ScenarioId): RoomPreset | null {
  return id === 'boomy-room' ? BOOMY_ROOM : null;
}
