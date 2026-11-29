// "How to get songs": the steps shown in the Songs dialog and the README.

export interface HowToStep {
  title: string;
  body: string;
}

export const HOW_TO_GET_SONGS_TITLE = 'How to get songs';

export const HOW_TO_GET_SONGS_STEPS: readonly HowToStep[] = [
  {
    title: 'Download a free multitrack',
    body: 'The Cambridge Music Technology library (cambridge-mt.com/ms/mtk) has free multitracks. Drop the zip on the page; no need to unzip.',
  },
  {
    title: 'Record your own band',
    body: 'Most digital consoles record every input to a USB drive. Copy the folder to your computer and load it.',
  },
];

/** The same steps as one block of text, for a README or a toast. */
export function howToGetSongsText(): string {
  const lines: string[] = [];
  HOW_TO_GET_SONGS_STEPS.forEach((s, i) => lines.push(`${i + 1}. ${s.title}: ${s.body}`));
  return lines.join('\n');
}
