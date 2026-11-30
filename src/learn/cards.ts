// Learn cards: one per processing block or surface control. Lines are at most LEARN_LINE_MAX characters.

export type LearnCardId =
  | 'preamp'
  | 'hpf'
  | 'gate'
  | 'peq'
  | 'comp'
  | 'overview'
  | 'fader'
  | 'pan'
  | 'mute'
  | 'pafl'
  | 'mainlr'
  | 'meters'
  | 'layers'
  | 'setup-layers'
  | 'fx'
  | 'scenes'
  | 'library';

export interface LearnCard {
  id: LearnCardId;
  title: string;
  /** Optional: how to work the control on screen (gestures the console does not have). */
  how?: string;
  /** What it is. */
  what: string;
  /** Why it matters in the chain. */
  why: string;
  /** A good starting point. */
  start: string;
  /** A common mistake. */
  mistake: string;
  /** Optional: one extra control worth knowing (side-chain filter, Mix). */
  more?: string;
}

/** Longest allowed line, in characters. */
export const LEARN_LINE_MAX = 120;

export const LEARN_CARDS: readonly LearnCard[] = [
  {
    id: 'preamp',
    title: 'Preamp',
    what: 'Gain (0 to +60 dB) sets input level. Trim (+/-24 dB) adjusts after it. Pad cuts 20 dB. Pol flips polarity.',
    why: 'A clean level here keeps every later stage away from noise and clipping.',
    start: 'Play the loudest part. Raise Gain until peaks reach 0 to +12 on the meter and Pk (peak light) stays dark.',
    mistake: 'Fixing a quiet channel with the fader. Set Gain first, then use the fader for the mix.',
  },
  {
    id: 'hpf',
    title: 'HPF',
    how: 'Drag the graph left or right to move the cutoff. Scroll a value to nudge it, Shift for fine steps.',
    what: 'HPF (high-pass filter) removes sound below its cutoff, 20 Hz to 2 kHz, at 12, 18 or 24 dB per octave.',
    why: 'It cuts rumble, handling noise and mud that eat headroom.',
    start: 'Vocals and guitars 80 to 120 Hz. Snare and toms 60 to 100 Hz. Kick and bass 30 to 40 Hz, or off.',
    mistake: 'Setting it too high. Raise the cutoff until the sound thins, then back off a little.',
  },
  {
    id: 'gate',
    title: 'Gate',
    what: 'A gate closes a channel when it falls below Threshold (-72 to +18 dB). Depth (0 to 60 dB) sets how far it closes.',
    why: 'It removes spill and hum between hits, for example on toms, so the mix stays tight.',
    start: 'Set Threshold just above the spill so only real hits open it. Depth 20 to 30 dB, fast attack.',
    mistake: 'Threshold too high. Quiet notes and tails get chopped. Watch the Open lamp.',
    more: 'SC HPF and LPF filter only what the gate listens to. Raise SC HPF so the kick does not open a tom or snare gate.',
  },
  {
    id: 'peq',
    title: 'PEQ',
    how: 'Drag a marker for Freq and Gain, scroll over it for Width, double-click it to reset Gain. F expands the graph.',
    what: 'PEQ (parametric EQ) has 4 bands with Freq, Gain (+/-15 dB) and Width (1/9 to 1.5 oct). LF and HF can be shelf or bell.',
    why: 'It cuts frequencies that clash and shapes tone so instruments fit together.',
    start: 'To find a problem, boost narrow and sweep Freq, then cut 2 to 4 dB. A shelf lifts or cuts everything past its Freq.',
    mistake: 'Boosting to add level. Cut what clashes first. Boosts add level and noise.',
  },
  {
    id: 'comp',
    title: 'Compressor',
    what: 'Above Threshold, level is turned down by Ratio. Attack and Release set how fast. GR is the dB being removed.',
    why: 'It evens out loud and quiet parts, such as a dynamic vocal, so you ride the fader less.',
    start: 'Ratio 3:1, Attack 10 to 30 ms, Release 150 to 300 ms. Lower Threshold until GR reads 3 to 6 dB, then add Gain.',
    mistake: 'Too much GR, or a very fast Attack on drums. The punch goes and the sound pumps.',
    more: 'SC HPF stops kick and bass from pumping the comp. Mix below 100% blends in the dry signal: parallel, keeps transients.',
  },
  {
    id: 'overview',
    title: 'Overview',
    how: 'Touch a block in a column to Sel that channel and open its page. The bank keys choose which 8 strips show.',
    what: 'The overview shows 8 channels side by side: Gain, HPF, Gate, a small PEQ curve, Comp GR and the input meter.',
    why: 'You can compare a whole bank at a glance and spot a hot input, a missing HPF or a comp left out.',
    start: 'Check it after gain staging: peaks 0 to +12, HPF in on vocals and guitars, GR only where you expect it.',
    mistake: 'Judging EQ by the curve alone. Open the page, listen, and use PAFL to hear the channel.',
  },
  {
    id: 'fader',
    title: 'Fader',
    what: 'The fader sets this channel’s level in the mix, after the processing. Gain sets the level going in.',
    why: 'Gain keeps the signal clean. The fader balances channels against each other.',
    start: 'Set Gain first, then mix with faders near 0 dB so you can move both up and down.',
    mistake: 'Using the fader to fix a hot or weak input. That costs range and headroom. Fix it with Gain.',
  },
  {
    id: 'pan',
    title: 'Pan',
    what: 'Pan places the channel left or right in the Main LR stereo mix.',
    why: 'Spreading sources gives each one its own space and makes the mix clearer.',
    start: 'Kick, bass and lead vocal in the centre. Spread guitars, keys and backing vocals a little either way.',
    mistake: 'Panning hard in a room where seats at the side hear only one speaker.',
  },
  {
    id: 'mute',
    title: 'Mute',
    what: 'Mute silences a channel in the mix. A mute group (soft keys row) mutes several channels with one key.',
    why: 'Closing unused mics removes noise and feedback risk, and ends a song cleanly.',
    start: 'Mute every channel not in use. Put the band, or the vocals, in a group so one key handles them.',
    mistake: 'Pulling a fader down instead of muting, then forgetting the mic is still open.',
  },
  {
    id: 'pafl',
    title: 'PAFL',
    what: 'PAFL (pre or after fader listen) solos one channel in the headphones without changing the Main LR mix.',
    why: 'You can check a source, find a noise or set Gain without the congregation hearing it.',
    start: 'Press PAFL on a channel and adjust it, then PFL Clear. Add lets several channels be soloed together.',
    mistake: 'Forgetting it is on, then hearing one channel and not the mix. Look for the PAFL lamp.',
  },
  {
    id: 'mainlr',
    title: 'Main LR',
    what: 'Main LR is the final stereo mix that goes to the speakers. Its fader and Mute set the overall output.',
    why: 'Everything the room hears passes through it, so it is the last check on headroom.',
    start: 'Main fader near 0 dB. Mix so peaks on the Main meter stay between 0 and +6, below Pk.',
    mistake: 'Raising Main to cover low channel gains. Check gain staging first.',
  },
  {
    id: 'meters',
    title: 'Meters',
    what: 'The meters read on a console scale: 0 is -18 dBFS (digital full scale is 0 dBFS). Pk lights at -3 dBFS.',
    why: 'They show whether a signal is too weak, healthy or close to clipping (harsh distortion) before you hear it.',
    start: 'Aim for peaks between 0 and +12 on channel meters. Pk should stay dark.',
    mistake: 'Setting Gain from the output meter. Use the input meter, before the processing.',
  },
  {
    id: 'layers',
    title: 'Layers',
    what: 'Layer keys A to F choose which 24 channels the strips show. The channels stay put; only the view changes.',
    why: 'The desk has fewer strips than channels. Layers let you reach all 48.',
    start: 'Keep the band on layer A and use the others for spare channels. Press 1 to 8 to Sel a strip.',
    mistake: 'Hunting for a channel on the wrong layer. Edge tabs point to muted or PAFL strips scrolled off screen.',
  },
  {
    id: 'setup-layers',
    title: 'Layer setup',
    how: 'Pick a layer key, touch a strip, then choose a channel or None. Reset layer puts the layer back.',
    what: 'Sets which channel each of the 24 strips shows on layers A to F. One channel can sit on more than one layer.',
    why: 'Grouping the channels you touch most onto one layer saves paging during the service.',
    start: 'Band and vocals on layer A in stage order. Put the lead vocal and pastor mic where your hand rests.',
    mistake: 'Moving a strip and losing track of a channel. The strip number shows the channel number it holds.',
  },
  {
    id: 'fx',
    title: 'FX (reverb)',
    how: 'Sel a channel, then set its FX Send here. The FX strip beside Main LR is the reverb return.',
    what: 'Each channel sends to one reverb, after its fader. The reverb returns on the FX strip, which feeds Main LR.',
    why: 'A little reverb puts dry sources in a space and helps vocals sit in the mix.',
    start: 'Decay 1.5 to 2 s, Pre-delay 20 ms. Send vocals around -10 dB, then bring the FX fader up until you just hear it.',
    mistake: 'Too much reverb on everything, or on kick and bass. The mix gets washy. Mute FX between songs for talk.',
  },
  {
    id: 'scenes',
    title: 'Scenes',
    how: 'Open the Scenes screen key. Up and Down select, Enter recalls, Ctrl+S stores over the current scene, N recalls the next.',
    what: 'A scene stores the whole desk: faders, mutes, mute groups, processing, FX and layers. The list keeps up to 50.',
    why: 'One scene per part of the service (walk-in, songs, talk) sets the desk in one press, in order.',
    start: 'Set the desk for a part, press Store and Rename it. Use Up and Down to put the list in service order.',
    mistake: 'Turning Recall safe Preamp off. With it on (the default) a recall keeps every Gain, so the soundcheck stays.',
    more: 'Export all saves the list as a file; Import adds a file to the list, so a team can share scenes.',
  },
  {
    id: 'library',
    title: 'Library',
    how: 'Press Library on the Preamp or HPF page for a whole channel, or Lib on the Gate, PEQ or Comp head for one block.',
    what: 'A Channel entry keeps HPF, Gate, PEQ, Comp and pan. A Gate, PEQ or Comp entry keeps that block only.',
    why: 'Set a good vocal chain once and recall it on any channel, any week, instead of starting from flat.',
    start: 'Store new with a clear name. Recall onto a channel, then set Gain: Preamp is a Recall also item, off by default.',
    mistake: 'Recalling and not checking Gain. Every voice and mic needs its own Gain, so the entry leaves it alone.',
    more: 'Overwrite updates an entry after a change. Export and Import carry your entries to another browser.',
  },
];

export function getLearnCard(id: LearnCardId): LearnCard {
  const c = LEARN_CARDS.find((x) => x.id === id);
  if (!c) throw new Error(`Unknown learn card: ${id}`);
  return c;
}
