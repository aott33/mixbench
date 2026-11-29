// "How to get songs": plain-language steps shown in the Songs dialog. Exported
// as data so the README can carry the same text.

export interface HowToStep {
  title: string;
  body: string;
}

export const HOW_TO_GET_SONGS_TITLE = 'How to get songs';

export const HOW_TO_GET_SONGS_INTRO =
  'Mixbench ships without songs. Bring your own multitracks; the audio stays on your computer and is never uploaded.';

export const HOW_TO_GET_SONGS_STEPS: readonly HowToStep[] = [
  {
    title: 'Download a free multitrack',
    body:
      'Sites such as the Cambridge Music Technology multitrack library (cambridge-mt.com/ms/mtk) offer full multitracks for mixing practice. ' +
      'Download the zip and drop it on the page (no need to unzip), or use Load stems and pick the zip. ' +
      'Files named Kick, Snare, OH L, Bass, LeadVox and so on land on the matching desk channels.',
  },
  {
    title: 'Record your own band',
    body:
      'Most digital consoles record a multitrack of the inputs to a USB drive or card. ' +
      'Record a rehearsal or a service, copy the folder to your computer and load it the same way. ' +
      'Practising on your own room, players and microphones is the most useful material there is.',
  },
  {
    title: 'Load from a link',
    body:
      'If a site allows browser downloads, paste a link to a Mixbench song pack, a zip of stems or a single audio file under From a link. ' +
      'Many sites block this (CORS); when that happens, download the files and drop them in instead.',
  },
];

/** The same steps as one block of text, for a README or a toast. */
export function howToGetSongsText(): string {
  const lines = [HOW_TO_GET_SONGS_INTRO, ''];
  HOW_TO_GET_SONGS_STEPS.forEach((s, i) => lines.push(`${i + 1}. ${s.title}: ${s.body}`));
  return lines.join('\n');
}
