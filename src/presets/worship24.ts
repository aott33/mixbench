// Default desk layout: a 24-input worship band (names and colour groups only). Channel numbers are 1-based.

export interface PresetChannel {
  ch: number; // 1-based channel number
  name: string; // scribble strip text, max ~8 chars like the console
  color: string; // scribble strip colour
}

export interface DeskPreset {
  id: string;
  title: string;
  channels: PresetChannel[];
  /** channels are 1-based; fx: the group also mutes the FX return. */
  muteGroups: { name: string; channels: number[]; fx?: true }[];
  /**
   * Optional fader layers, A first: 1-based channel numbers per strip, null for
   * an empty strip. Layers or slots left out get the factory layout.
   */
  layers?: ReadonlyArray<ReadonlyArray<number | null>>;
}

const DRUMS = '#3fd0e8'; // cyan
const BAND = '#e04fd8'; // magenta
const KEYS = '#2f6bff'; // blue
const VOX = '#2fd65a'; // green
const RED = '#ff3b4f';
const YELLOW = '#f5d63c';

export const WORSHIP_24: DeskPreset = {
  id: 'worship-24',
  title: 'Worship band (24 ch)',
  channels: [
    { ch: 1, name: 'Kick', color: DRUMS },
    { ch: 2, name: 'Snare', color: DRUMS },
    { ch: 3, name: 'Tom/OH', color: DRUMS },
    { ch: 4, name: 'OH L', color: DRUMS },
    { ch: 5, name: 'OH R', color: DRUMS },
    { ch: 6, name: 'Bass', color: BAND },
    { ch: 7, name: 'Inst 1', color: BAND },
    { ch: 8, name: 'Inst 2', color: BAND },
    { ch: 9, name: 'Gtr 1', color: BAND },
    { ch: 10, name: 'Gtr 2', color: BAND },
    { ch: 11, name: 'Gtr 3', color: BAND },
    { ch: 12, name: 'SynBs', color: BAND },
    { ch: 13, name: 'Piano', color: KEYS },
    { ch: 14, name: 'Synth', color: KEYS },
    { ch: 15, name: 'Trax', color: KEYS },
    { ch: 16, name: 'VOX 1', color: VOX },
    { ch: 17, name: 'VOX 2', color: VOX },
    { ch: 18, name: 'VOX 3', color: VOX },
    { ch: 19, name: 'VOX 4', color: VOX },
    { ch: 20, name: 'MC', color: VOX },
    { ch: 21, name: 'Headst', color: VOX },
    { ch: 22, name: 'VoxVB', color: RED },
    { ch: 23, name: 'RESI', color: BAND },
    { ch: 24, name: 'COMP', color: YELLOW },
  ],
  muteGroups: [
    { name: 'VOX', channels: [16, 17, 18, 19, 20, 21] },
    { name: 'BAND', channels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] },
    // The reverb return (FX strip beside Main LR).
    { name: 'FX', channels: [], fx: true },
  ],
};
