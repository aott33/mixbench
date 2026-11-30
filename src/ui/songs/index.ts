// Songs feature entry points: top bar key, now-loaded line, dialog opener.
import type { UiContext } from '../context';
import { createButton, type Button } from '../widgets/button';
import { nowLoaded, nowLoadedText, onNowLoadedChange } from '../../songs/nowloaded';
import { openSongsDialog } from './dialog';
import { expandZipFiles } from './unzip';
import { lastFolder } from './folder';
import './songs.css';

export { openSongsDialog } from './dialog';
export { expandZipFiles } from './unzip';
export { lastFolder, reopenLabel, reopenLastFolder } from './folder';
export { nowLoadedText } from '../../songs/nowloaded';
export { HOW_TO_GET_SONGS_STEPS, HOW_TO_GET_SONGS_TITLE, howToGetSongsText } from '../../songs/howto';

/** A "Songs" key in the shared control style; `className` lets the top bar add tb-btn. */
export function mountSongsButton(container: HTMLElement, ctx: UiContext, className = 'tb-btn'): Button {
  const b = createButton('Songs', {
    className,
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

/** window.__mixbenchSongs for tests and the console; "#songs" in the URL opens the dialog. */
export function mountSongs(ctx: UiContext): void {
  const api = { open: () => openSongsDialog(ctx), expandZipFiles, nowLoadedText };
  (window as unknown as { __mixbenchSongs: typeof api }).__mixbenchSongs = api;
  void lastFolder?.ready(); // read the remembered folder now, so a Reopen click can ask for permission at once
  if (location.hash === '#songs') queueMicrotask(() => openSongsDialog(ctx));
}
