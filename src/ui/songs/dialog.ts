// Songs dialog: local files, song packs from links (with offline copies), test signals, how to get songs.
import type { UiContext } from '../context';
import { addTestSignal, TEST_SIGNAL_LABEL, type TestKind } from '../testsignal';
import { toast } from '../toast';
import { cacheAvailable, cachedBytes, clearSongCache, deleteSong, isCached } from '../../songs/cache';
import { DEFAULT_PACK_URL, normaliseLink, onCatalogueChange, packSources, removePackUrl, savePackUrl } from '../../songs/catalogue';
import { HOW_TO_GET_SONGS_STEPS, HOW_TO_GET_SONGS_TITLE } from '../../songs/howto';
import { downloadSong, fetchPack, loadSongIntoDesk, SongLoadError, type DownloadProgress } from '../../songs/loader';
import { formatBytes, formatDuration, isHttpUrl, songBytes, type Song, type SongPack } from '../../songs/manifest';
import { nowLoaded, onNowLoadedChange } from '../../songs/nowloaded';
import { chooseZipGroup } from './chooser';
import { lastFolder, pickFolder, reopenLabel, reopenLastFolder } from './folder';
import { el, key, openModal } from './modal';
import { unzipProgressText } from './unzip';

export const CACHE_OFF_NOTE = 'Offline copies are off in this browser; songs download again each time.';
export const LINK_PLACEHOLDER = 'https://… song pack, zip or audio file';
export const NOT_A_LINK_MSG = 'That is not a web link. Paste an http(s) address.';

interface PackState {
  url: string;
  status: 'loading' | 'ok' | 'error';
  pack?: SongPack;
  error?: string;
}

type Phase = 'download' | 'unzip' | 'decode';

interface Job {
  song: Song;
  kind: 'load' | 'download';
  controller: AbortController;
  phase: Phase;
  progress: DownloadProgress | null;
  unzipText: string;
}

const packs = new Map<string, PackState>();
const jobs = new Map<string, Job>();
const rowErrors = new Map<string, string>();
const cachedState = new Map<string, boolean>();
/** The open dialog's re-render hooks (null when closed). */
let live: { render(): void; patch(key: string): void } | null = null;

export function songKey(song: Pick<Song, 'packUrl' | 'id'>): string {
  return `${song.packUrl}#${song.id}`;
}

async function loadPack(url: string, force = false): Promise<void> {
  const cur = packs.get(url);
  if (cur && !force && cur.status !== 'error') return;
  packs.set(url, { url, status: 'loading' });
  live?.render();
  try {
    const pack = await fetchPack(url);
    packs.set(url, { url, status: 'ok', pack });
    void refreshCached(pack.songs);
  } catch (err) {
    packs.set(url, { url, status: 'error', error: err instanceof Error ? err.message : String(err) });
  }
  live?.render();
}

async function refreshCached(songs: Song[]): Promise<void> {
  if (!cacheAvailable()) return;
  for (const s of songs) cachedState.set(songKey(s), await isCached(s));
  live?.render();
}

function errorText(err: unknown): string {
  if (err instanceof SongLoadError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

/** Start a load or a download; one job per song at a time. */
function startJob(ctx: UiContext, song: Song, kind: Job['kind']): void {
  const k = songKey(song);
  if (jobs.has(k)) return;
  const controller = new AbortController();
  const job: Job = { song, kind, controller, phase: 'download', progress: null, unzipText: '' };
  jobs.set(k, job);
  rowErrors.delete(k);
  live?.render();
  const common = {
    signal: controller.signal,
    onProgress: (p: DownloadProgress) => {
      job.progress = p;
      live?.patch(k);
    },
    chooseZipGroup: (groups: Parameters<typeof chooseZipGroup>[0]) => chooseZipGroup(groups, song.title),
    onUnzip: (i: number, n: number, name: string) => {
      job.phase = 'unzip';
      job.unzipText = unzipProgressText(i, n, name);
      live?.patch(k);
    },
  };
  const run =
    kind === 'load'
      ? loadSongIntoDesk(ctx, song, {
          ...common,
          onDecoding: () => {
            job.phase = 'decode';
            live?.patch(k);
          },
        })
      : downloadSong(song, common).then(() => undefined);
  void run
    .then(() => {
      if (kind === 'download') toast(`${song.title}: saved for offline use`, { variant: 'success' });
    })
    .catch((err: unknown) => {
      if (err instanceof SongLoadError && err.kind === 'aborted') {
        toast(`${song.title}: cancelled`, { duration: 2500 });
        return;
      }
      const msg = errorText(err);
      rowErrors.set(k, msg);
      toast(`${song.title}: ${msg}`, { variant: 'error' });
    })
    .finally(() => {
      jobs.delete(k);
      void refreshCached([song]);
      live?.render();
    });
}

function progressText(job: Job): string {
  if (job.phase === 'decode') return 'Decoding…';
  if (job.phase === 'unzip') return job.unzipText;
  const p = job.progress;
  if (!p) return 'Starting…';
  const fromCache = p.fromCache && p.done === p.count ? ' (offline copy)' : '';
  if (p.totalBytes !== null && p.totalBytes > 0) return `${formatBytes(p.loadedBytes)} of ${formatBytes(p.totalBytes)} · ${p.done}/${p.count} stems${fromCache}`;
  return `${formatBytes(p.loadedBytes)} · ${p.done}/${p.count} stems${fromCache}`;
}

function progressFraction(job: Job): number | null {
  if (job.phase !== 'download') return null;
  const p = job.progress;
  if (!p || p.totalBytes === null || p.totalBytes <= 0) return null;
  return Math.min(1, p.loadedBytes / p.totalBytes);
}

function link(href: string | undefined, text: string, className: string): HTMLElement {
  if (href && isHttpUrl(href)) {
    const a = el('a', className, text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  return el('span', className, text);
}

/** Open the Songs dialog (one at a time). */
export function openSongsDialog(ctx: UiContext): void {
  if (live) return;
  const modal = openModal({ title: 'Songs', testid: 'songs-dialog', className: 'songs-dialog' });
  const body = modal.body;
  const rows = new Map<string, { bar: HTMLElement; fill: HTMLElement; text: HTMLElement }>();

  // ---- "Now loaded" attribution ----
  const attrib = el('div', 'songs-attrib');
  attrib.dataset['testid'] = 'songs-attrib';
  const renderAttrib = (): void => {
    const now = nowLoaded();
    attrib.hidden = !now;
    attrib.innerHTML = '';
    if (!now) return;
    attrib.append(el('b', '', `Now loaded: ${now.title}`), link(now.licenceUrl, now.licence, 'songs-badge'));
    // The attribution usually names the artist already; add "by" only when it does not.
    if (!now.attribution.toLowerCase().includes(now.artist.toLowerCase())) attrib.appendChild(el('span', '', `by ${now.artist}`));
    attrib.appendChild(el('span', '', now.attribution));
    if (now.sourceUrl) attrib.appendChild(link(now.sourceUrl, 'Source', ''));
  };

  // ---- From this computer ----
  const local = el('section', 'songs-section');
  local.dataset['testid'] = 'songs-local';
  local.append(el('h3', '', 'From this computer'));
  const localRow = el('div', 'songs-keyrow');
  const filesInput = el('input');
  filesInput.type = 'file';
  filesInput.multiple = true;
  filesInput.accept = 'audio/*,.wav,.flac,.mp3,.ogg,.aif,.aiff,.m4a,.zip';
  filesInput.hidden = true;
  filesInput.dataset['testid'] = 'songs-files';
  // One picker for zips and audio files. Browsers can't pick files and folders
  // in one dialog, so folders come in by the folder picker (Chrome, Edge) or drag and drop.
  filesInput.addEventListener('change', () => {
    const files = Array.from(filesInput.files ?? []);
    filesInput.value = '';
    modal.close();
    void ctx.loadFiles(files);
  });
  localRow.append(
    key('Load song…', { accent: true, testid: 'songs-load-files', onClick: () => filesInput.click() }),
    filesInput,
  );
  if (lastFolder) {
    localRow.append(
      key('Load folder…', {
        testid: 'songs-load-folder',
        onClick: () => {
          modal.close();
          void pickFolder(ctx);
        },
      }),
    );
  }
  // "Reopen <folder>" while a folder is remembered; the click starts the permission prompt.
  const reopenKey = key('', {
    testid: 'songs-reopen-folder',
    className: 'songs-reopen',
    onClick: () => {
      modal.close();
      void reopenLastFolder(ctx);
    },
  });
  const renderReopen = (): void => {
    const name = lastFolder?.name() ?? null;
    reopenKey.hidden = !name;
    reopenKey.textContent = name ? reopenLabel(name) : '';
  };
  renderReopen();
  if (lastFolder) localRow.append(reopenKey);
  const offFolder = lastFolder?.onChange(renderReopen);
  void lastFolder?.ready();
  local.append(
    localRow,
    el(
      'p',
      'songs-note',
      lastFolder
        ? 'Pick a zip, audio files or a folder, or drag them onto the page. Audio stays on your computer.'
        : 'Pick a zip or audio files. For a folder, drag it onto the page. Audio stays on your computer.',
    ),
  );

  // ---- From a link ----
  const linkSection = el('section', 'songs-section');
  linkSection.append(el('h3', '', 'From a link'));
  const linkRow = el('div', 'songs-linkrow');
  const url = el('input', 'songs-url');
  url.type = 'url';
  url.placeholder = LINK_PLACEHOLDER;
  url.setAttribute('aria-label', 'Link to a song pack, zip or audio file');
  url.dataset['testid'] = 'songs-url';
  url.autocomplete = 'off';
  url.spellcheck = false;
  const linkError = el('p', 'songs-error');
  linkError.hidden = true;
  linkError.dataset['testid'] = 'songs-link-error';
  const submit = async (): Promise<void> => {
    const norm = normaliseLink(url.value);
    if (!norm) {
      linkError.textContent = NOT_A_LINK_MSG;
      linkError.hidden = false;
      return;
    }
    linkError.hidden = true;
    loadBtn.disabled = true;
    try {
      const pack = await fetchPack(norm);
      savePackUrl(norm);
      packs.set(norm, { url: norm, status: 'ok', pack });
      url.value = '';
      void refreshCached(pack.songs);
      render();
    } catch (err) {
      linkError.textContent = errorText(err);
      linkError.hidden = false;
    } finally {
      loadBtn.disabled = false;
    }
  };
  const loadBtn = key('Load', { accent: true, testid: 'songs-link-load', onClick: () => void submit() });
  url.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void submit();
    }
  });
  linkRow.append(url, loadBtn);
  const linkNote = el('p', 'songs-note', 'Links are remembered in this browser.');
  const packList = el('div', 'songs-section');
  packList.dataset['testid'] = 'songs-packs';
  linkSection.append(linkRow, linkError, linkNote, packList);

  // ---- How to get songs ----
  const howto = el('section', 'songs-section');
  howto.dataset['testid'] = 'songs-howto';
  howto.append(el('h3', '', HOW_TO_GET_SONGS_TITLE));
  const steps = el('ol', 'songs-howto');
  for (const s of HOW_TO_GET_SONGS_STEPS) {
    const li = el('li');
    li.append(el('b', '', s.title), document.createTextNode(s.body));
    steps.appendChild(li);
  }
  howto.appendChild(steps);

  // ---- Test signals ----
  const signals = el('section', 'songs-section');
  signals.append(el('h3', '', 'Test signals'));
  const sigRow = el('div', 'songs-keyrow');
  for (const k of ['pink', 'sine', 'sweep'] as const satisfies readonly TestKind[]) {
    sigRow.appendChild(
      key(TEST_SIGNAL_LABEL[k], {
        testid: `test-signal-${k}`,
        onClick: () => {
          modal.close();
          addTestSignal(ctx, k);
        },
      }),
    );
  }
  signals.appendChild(sigRow);

  body.append(attrib, local, linkSection, signals, howto);

  // ---- footer: offline copies ----
  const note = el('span', 'songs-foot-note');
  note.dataset['testid'] = 'songs-cache-note';
  const clearBtn = key('Clear copies', {
    danger: true,
    testid: 'songs-cache-clear',
    onClick: () => {
      void clearSongCache().then(() => {
        cachedState.clear();
        toast('Offline copies removed', { variant: 'success' });
        render();
      });
    },
  });
  modal.foot.append(note, clearBtn, key('Close', { onClick: () => modal.close() }));
  const renderFoot = (): void => {
    // Offline-copy line only while a song list is showing.
    const listing = packSources().some((u) => packs.get(u)?.status === 'ok');
    note.hidden = !listing;
    if (!cacheAvailable()) {
      note.textContent = listing ? CACHE_OFF_NOTE : '';
      clearBtn.hidden = true;
      return;
    }
    void cachedBytes().then((n) => {
      note.textContent = n > 0 ? `Offline copies in this browser: ${formatBytes(n)}` : 'Download keeps a song in this browser for next time.';
      clearBtn.hidden = n === 0;
    });
  };

  // ---- song rows ----
  const songRow = (song: Song): HTMLElement => {
    const k = songKey(song);
    const row = el('div', 'songs-row');
    row.dataset['testid'] = 'song-row';
    row.dataset['song'] = song.id;
    const main = el('div', 'songs-row-main');
    main.append(el('span', 'songs-row-title', song.title), el('span', 'songs-row-artist', song.artist), link(song.licenceUrl, song.licence, 'songs-badge'));
    const meta = el('div', 'songs-row-meta');
    const bytes = songBytes(song);
    const parts: string[] = [`${song.stems.length} stem${song.stems.length === 1 ? '' : 's'}`];
    if (bytes !== null) parts.push(formatBytes(bytes));
    if (song.durationSec !== undefined) parts.push(formatDuration(song.durationSec));
    if (song.bpm !== undefined) parts.push(`${song.bpm} bpm`);
    if (song.key) parts.push(`key ${song.key}`);
    for (const p of parts) meta.appendChild(el('span', '', p));
    const cached = cachedState.get(k) === true;
    if (cached) {
      const tick = el('span', 'is-cached', '✓ offline copy');
      tick.dataset['testid'] = 'song-cached';
      meta.appendChild(tick);
    }
    const keys = el('div', 'songs-row-keys');
    const job = jobs.get(k);
    if (job) {
      keys.appendChild(key('Cancel', { testid: 'song-cancel', onClick: () => job.controller.abort() }));
    } else {
      keys.appendChild(key('Load', { accent: true, testid: 'song-load', onClick: () => startJob(ctx, song, 'load') }));
      if (cacheAvailable() && !cached) {
        keys.appendChild(key('Download', { testid: 'song-download', onClick: () => startJob(ctx, song, 'download') }));
      }
      if (cached) {
        keys.appendChild(
          key('Remove', {
            danger: true,
            testid: 'song-remove',
            onClick: () => {
              void deleteSong(song).then(() => {
                cachedState.set(k, false);
                render();
              });
            },
          }),
        );
      }
    }
    row.append(main, keys, meta);
    if (job) {
      const prog = el('div', 'songs-progress');
      prog.dataset['testid'] = 'song-progress';
      const bar = el('div', 'songs-bar');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', `Downloading ${song.title}`);
      const fill = el('div');
      bar.appendChild(fill);
      const text = el('span', 'songs-progress-text');
      prog.append(bar, text);
      row.appendChild(prog);
      rows.set(k, { bar, fill, text });
      patch(k);
    }
    const err = rowErrors.get(k);
    if (err) {
      const p = el('p', 'songs-error', err);
      p.dataset['testid'] = 'song-error';
      p.style.gridColumn = '1 / -1';
      row.appendChild(p);
    }
    return row;
  };

  const packBlock = (st: PackState): HTMLElement => {
    const box = el('div', 'songs-pack');
    box.dataset['testid'] = 'songs-pack';
    box.dataset['url'] = st.url;
    const head = el('div', 'songs-pack-head');
    const title = el('span', 'songs-pack-title', st.pack?.title ?? '');
    const urlEl = el('span', 'songs-pack-url', st.url);
    const status = el('span', 'songs-pack-status');
    if (st.status === 'loading') status.textContent = 'Loading…';
    else if (st.status === 'ok' && st.pack) status.textContent = `${st.pack.songs.length} song${st.pack.songs.length === 1 ? '' : 's'}`;
    else status.textContent = 'Failed';
    head.append(title, urlEl, status);
    if (st.status === 'error') head.appendChild(key('Retry', { onClick: () => void loadPack(st.url, true) }));
    if (st.url !== DEFAULT_PACK_URL) {
      head.appendChild(
        key('Remove', {
          danger: true,
          testid: 'pack-remove',
          onClick: () => {
            removePackUrl(st.url);
            packs.delete(st.url);
            render();
          },
        }),
      );
    }
    box.appendChild(head);
    if (st.status === 'error' && st.error) {
      const p = el('p', 'songs-error songs-pack-error', st.error);
      p.dataset['testid'] = 'pack-error';
      box.appendChild(p);
    }
    if (st.pack) {
      const list = el('div', 'songs-list');
      for (const s of st.pack.songs) list.appendChild(songRow(s));
      box.appendChild(list);
    }
    return box;
  };

  function patch(k: string): void {
    const r = rows.get(k);
    const job = jobs.get(k);
    if (!r || !job) return;
    const frac = progressFraction(job);
    r.bar.classList.toggle('is-indeterminate', frac === null);
    r.fill.style.width = frac === null ? '' : `${Math.round(frac * 100)}%`;
    if (frac !== null) r.bar.setAttribute('aria-valuenow', String(Math.round(frac * 100)));
    else r.bar.removeAttribute('aria-valuenow');
    r.text.textContent = progressText(job);
  }

  function render(): void {
    const focused = document.activeElement;
    rows.clear();
    renderAttrib();
    packList.innerHTML = '';
    const sources = packSources();
    for (const u of sources) {
      const st = packs.get(u);
      if (!st) {
        void loadPack(u);
        continue;
      }
      packList.appendChild(packBlock(st));
    }
    packList.hidden = sources.length === 0;
    renderFoot();
    if (focused instanceof HTMLElement && !focused.isConnected) url.focus();
  }

  live = { render, patch };
  const offCat = onCatalogueChange(render);
  const offNow = onNowLoadedChange(renderAttrib);
  modal.onClose(() => {
    offCat();
    offNow();
    offFolder?.();
    live = null;
  });
  render();
}

/** For tests: forget fetched packs so the next open refetches. */
export function resetSongsDialogState(): void {
  packs.clear();
  rowErrors.clear();
  cachedState.clear();
}
