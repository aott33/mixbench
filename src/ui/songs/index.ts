// Songs feature entry points for the rest of the UI.
//
// Hook-up (after the UI polish lands):
//   top bar:      mountSongsButton(group, ctx)          a "Songs" key that opens the dialog
//                 mountNowLoaded(bar)                   "Now loaded: Title by Artist (licence)"
//   welcome card: a button calling openSongsDialog(ctx)
//   More menu:    an item calling openSongsDialog(ctx)
import type { UiContext } from '../context';
import { createButton, type Button } from '../widgets/button';
import { nowLoaded, nowLoadedText, onNowLoadedChange } from '../../songs/nowloaded';
import { openSongsDialog } from './dialog';
import { expandZipFiles } from './unzip';
import './songs.css';

export { openSongsDialog } from './dialog';
export { expandZipFiles } from './unzip';
export { nowLoadedText } from '../../songs/nowloaded';
export { HOW_TO_GET_SONGS_INTRO, HOW_TO_GET_SONGS_STEPS, HOW_TO_GET_SONGS_TITLE, howToGetSongsText } from '../../songs/howto';

/** A "Songs" key in the shared control style; `className` lets the top bar add tb-btn. */
export function mountSongsButton(container: HTMLElement, ctx: UiContext, className = 'tb-btn'): Button {
  const b = createButton('Songs', {
    className,
    title: 'Load a song from a link, or see how to get multitracks',
    onClick: () => openSongsDialog(ctx),
  });
  b.el.dataset['testid'] = 'songs-open';
  container.appendChild(b.el);
  return b;
}

/**
 * Small attribution line that follows the loaded song; hidden while none is
 * loaded. Returns a function that removes it.
 */
export function mountNowLoaded(container: HTMLElement): () => void {
  const line = document.createElement('span');
  line.className = 'songs-now';
  line.dataset['testid'] = 'songs-now';
  const apply = (): void => {
    const now = nowLoaded();
    line.hidden = !now;
    line.title = now ? now.attribution : '';
    line.innerHTML = '';
    if (!now) return;
    line.append(document.createTextNode('Now loaded: '));
    const b = document.createElement('b');
    b.textContent = now.title;
    line.append(b, document.createTextNode(` by ${now.artist} (${now.licence})`));
    line.setAttribute('aria-label', nowLoadedText(now));
  };
  apply();
  const off = onNowLoadedChange(apply);
  container.appendChild(line);
  return () => {
    off();
    line.remove();
  };
}

/**
 * Install the feature: a window hook (window.__mixbenchSongs) that tests and
 * the console can use to open the dialog until the top-bar key exists, and
 * "#songs" in the URL opens it on load.
 */
export function mountSongs(ctx: UiContext): void {
  const api = { open: () => openSongsDialog(ctx), expandZipFiles, nowLoadedText };
  (window as unknown as { __mixbenchSongs: typeof api }).__mixbenchSongs = api;
  if (location.hash === '#songs') queueMicrotask(() => openSongsDialog(ctx));
}
