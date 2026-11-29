// "How to get songs": the steps shown in the Songs dialog and the README.

export interface HowToStep {
  title: string;
  body: string;
}

export const HOW_TO_GET_SONGS_TITLE = 'How to get songs';

export const HOW_TO_GET_SONGS_INTRO = 'Mixbench ships without songs. Bring your own multitracks; the audio stays on your computer.';

export const HOW_TO_GET_SONGS_STEPS: readonly HowToStep[] = [
  {
    title: 'Download a free multitrack',
    body: 'The Cambridge Music Technology library (cambridge-mt.com/ms/mtk) has free multitracks. Drop the zip on the page; no need to unzip.',
  },
  {
    title: 'Record your own band',
    body: 'Most digital consoles record every input to a USB drive. Copy the folder to your computer and load it.',
  },
  {
    title: 'Load from a link',
    body: 'Paste a link to a song pack, a zip of stems or an audio file. If the site blocks it (CORS), download the files and drop them in.',
  },
];

/** The same steps as one block of text, for a README or a toast. */
export function howToGetSongsText(): string {
  const lines = [HOW_TO_GET_SONGS_INTRO, ''];
  HOW_TO_GET_SONGS_STEPS.forEach((s, i) => lines.push(`${i + 1}. ${s.title}: ${s.body}`));
  return lines.join('\n');
}
