// "Which song?" for a zip whose audio sits in several folders.
import { formatBytes } from '../../songs/manifest';
import type { ZipGroup } from '../../songs/zip';
import { el, key, openModal } from './modal';

/** Resolve with the chosen folder, an "everything" group, or null when dismissed. */
export function chooseZipGroup(groups: ZipGroup[], zipName: string): Promise<ZipGroup | null> {
  return new Promise((resolve) => {
    let answered = false;
    const modal = openModal({ title: 'Which folder to load?', testid: 'zip-chooser', className: 'songs-chooser', sticky: true });
    const intro = el('p', 'songs-intro');
    intro.textContent = `${zipName} has audio in ${groups.length} folders. Pick the song to load, or load everything.`;
    modal.body.appendChild(intro);
    const list = el('div', 'songs-groups');
    list.setAttribute('role', 'list');
    const pick = (g: ZipGroup): void => {
      answered = true;
      modal.close();
      resolve(g);
    };
    for (const g of groups) {
      const b = el('button', 'songs-group');
      b.type = 'button';
      b.setAttribute('role', 'listitem');
      b.dataset['folder'] = g.folder;
      const name = el('span', 'songs-group-name', g.label);
      const path = el('span', 'songs-group-path', g.folder === '' ? '/' : g.folder);
      const meta = el('span', 'songs-group-meta', `${g.entries.length} file${g.entries.length === 1 ? '' : 's'} · ${formatBytes(g.bytes)}`);
      b.append(name, path, meta);
      b.addEventListener('click', () => pick(g));
      list.appendChild(b);
    }
    modal.body.appendChild(list);
    const all: ZipGroup = {
      folder: '*',
      label: 'Everything',
      entries: groups.flatMap((g) => g.entries),
      bytes: groups.reduce((n, g) => n + g.bytes, 0),
    };
    modal.foot.append(
      key('Cancel', { onClick: () => modal.close() }),
      key(`Load everything (${all.entries.length} files)`, { accent: true, testid: 'zip-load-all', onClick: () => pick(all) }),
    );
    modal.onClose(() => {
      if (!answered) resolve(null);
    });
  });
}
