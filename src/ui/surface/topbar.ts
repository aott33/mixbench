// Top bar: transport, scrubber, now-loaded line, PAFL chip, Songs, Learn, view mode, bell, More. Gestures here start the AudioContext.
import { openFeedback } from '../feedback';
import './surface.css';
import './topbar.css';
import { onFrame } from '../frames';
import type { UiContext } from '../context';
import type { AppState } from '../../state/model';
import { createButton } from '../widgets/button';
import { clamp } from '../../audio/dsp/math';
import { VIEW_MODES, VIEW_MODE_LABEL } from '../viewmode';
import type { StripMeters, ViewMode } from '../../state/model';
import { paflChannels } from '../../state/pafl';
import { mixFileName, type ImportResult, type MixFile } from '../../state/serialize';
import { clearToastHistory, markToastsRead, onToastHistory, relativeTime, toast, toastHistory, toastIcon, unreadToastCount } from '../toast';
import { applyPreset, currentPresetId, DESK_PRESETS, stemChannels } from '../../state/presets';
import type { DeskPreset } from '../../presets/worship24';
import { openMuteGroupEditor } from '../softkeys/softkeys';
import { STRIP_METERS_LABEL } from '../stripmeters';
import { mountNowLoaded, mountSongsButton } from '../songs';
import { isZipFile } from '../../songs/zip';
import { droppedFolderHandle } from '../../songs/folder';
import { rememberDroppedFolder } from '../songs/folder';
import { openShortcuts } from '../shortcuts';
import { isCourseOpen, onCourseOpen, onCourseRun, openCoursePanel, toggleCoursePanel } from '../course';
import { blockedReason } from '../../scenarios/controller';
import { roomChipText } from '../practice/roomchip';

export const NO_AUDIO_FILES_MSG = 'No audio files found. Mixbench accepts WAV, FLAC, MP3, OGG, M4A, AIFF, or a zip of them.';

/** Export/import plumbing supplied by main.ts (it knows the engine's stem names). */
export interface MixIo {
  exportFile(): MixFile;
  importText(text: string): ImportResult;
  /** Every channel back to the desk defaults, stems kept. One undo step. */
  newMix?(): void;
  /** Drop the kept copy of the last song's files. */
  forgetLastSong?(): Promise<void>;
}

/** "PAFL: Lead Vox" / "PAFL: 3" / '' when none. Pure for unit tests. */
export function paflChipText(state: Readonly<AppState>): string {
  const ids = paflChannels(state);
  const fx = state.mix.fx.returnPafl;
  if (fx) return ids.length === 0 ? 'PAFL: FX' : `PAFL: ${ids.length + 1}`;
  if (ids.length === 0) return '';
  if (ids.length === 1) {
    const c = state.mix.channels[ids[0] ?? -1];
    return `PAFL: ${c?.name ?? `Ch ${(ids[0] ?? 0) + 1}`}`;
  }
  return `PAFL: ${ids.length}`;
}

/** Trigger a browser download of a JSON document. */
export function downloadJson(fileName: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const APP_NAME = 'Mixbench';

const AUDIO_EXT = new Set(['wav', 'wave', 'flac', 'mp3', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'aifc', 'm4a', 'mp4', 'webm', 'caf']);

export function isAudioFile(f: File): boolean {
  if (f.name.startsWith('.')) return false; // macOS ._ sidecars etc.
  if (f.type && f.type.startsWith('audio/')) return true;
  const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
  return AUDIO_EXT.has(ext);
}

/** Audio files and zips of them are loadable; zips are unpacked by ctx.loadFiles. */
export function isLoadableFile(f: File): boolean {
  return isAudioFile(f) || isZipFile(f);
}

export function sortFiles(files: File[]): File[] {
  return files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

function readAllEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const out: FileSystemEntry[] = [];
  return new Promise((resolve) => {
    const step = (): void => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) resolve(out);
          else {
            out.push(...batch);
            step();
          }
        },
        () => resolve(out),
      );
    };
    step();
  });
}

function entryFile(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => entry.file(resolve, () => resolve(null)));
}

async function collect(entry: FileSystemEntry, out: File[], depth: number): Promise<void> {
  if (entry.isFile) {
    const f = await entryFile(entry as FileSystemFileEntry);
    if (f && isLoadableFile(f)) out.push(f);
  } else if (entry.isDirectory && depth < 6) {
    if (entry.name.startsWith('.')) return;
    const kids = await readAllEntries(entry as FileSystemDirectoryEntry);
    for (const k of kids) await collect(k, out, depth + 1);
  }
}

/** Audio files and zips from a drop, recursing into folders where the browser allows it. */
export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const out: File[] = [];
  const items = Array.from(dt.items ?? []);
  const canWalk = items.length > 0 && typeof items[0]?.webkitGetAsEntry === 'function';
  if (canWalk) {
    // Grab entries synchronously first: the item list is cleared after the event.
    const entries = items.map((it) => (it.kind === 'file' ? it.webkitGetAsEntry() : null));
    for (const e of entries) if (e) await collect(e, out, 0);
    if (out.length > 0 || entries.some((e) => e)) return sortFiles(out);
  }
  for (const f of Array.from(dt.files)) if (isLoadableFile(f)) out.push(f);
  return sortFiles(out);
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

export function mountTopbar(el: HTMLElement, ctx: UiContext, io?: MixIo): void {
  const { store, engine } = ctx;
  el.innerHTML = '';
  const bar = document.createElement('div');
  bar.className = 'topbar';
  el.appendChild(bar);

  const ensureStarted = async (): Promise<boolean> => {
    if (engine.started) return true;
    try {
      await engine.start();
      return true;
    } catch (err) {
      toast(`Audio failed to start: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
      return false;
    }
  };

  // ---- brand ----
  const brand = document.createElement('div');
  brand.className = 'brand';
  const brandName = document.createElement('span');
  brandName.className = 'brand-name';
  brandName.textContent = APP_NAME;
  brand.append(brandName);
  bar.appendChild(brand);

  // ---- transport ----
  const transport = group();
  const play = createButton('▶︎', {
    className: 'tb-btn tb-btn-icon tb-btn-play',
    toggle: true,
    ariaLabel: 'Play / Pause',
    onClick: () => {
      void (async () => {
        if (!(await ensureStarted())) return;
        store.update((d) => (d.transport.playing = !d.transport.playing));
      })();
    },
  });
  const stop = createButton('■', {
    className: 'tb-btn tb-btn-icon',
    ariaLabel: 'Stop',
    onClick: () => {
      void ensureStarted();
      store.update((d) => (d.transport.playing = false));
      engine.seek(0);
    },
  });
  const loop = createButton('Loop', {
    className: 'tb-btn',
    variant: 'accent',
    toggle: true,
    onClick: () => store.update((d) => (d.transport.loop = !d.transport.loop)),
  });
  transport.append(play.el, stop.el, loop.el);

  const time = document.createElement('div');
  time.className = 'tb-time';
  const timePos = document.createElement('span');
  const timeDur = document.createElement('span');
  timeDur.className = 'dim';
  time.append(timePos, timeDur);
  bar.appendChild(time);

  // ---- scrubber ----
  const scrub = document.createElement('div');
  scrub.className = 'scrub';
  scrub.setAttribute('role', 'slider');
  scrub.setAttribute('aria-label', 'Playback position');
  const scrubTrack = document.createElement('div');
  scrubTrack.className = 'scrub-track';
  const scrubFill = document.createElement('div');
  scrubFill.className = 'scrub-fill';
  scrubTrack.appendChild(scrubFill);
  const scrubHead = document.createElement('div');
  scrubHead.className = 'scrub-head';
  scrub.append(scrubTrack, scrubHead);
  bar.appendChild(scrub);

  let scrubbing = false;
  let scrubFrac = 0;
  let lastSeekAt = 0;
  const fracFromEvent = (ev: PointerEvent): number => {
    const r = scrub.getBoundingClientRect();
    return clamp((ev.clientX - r.left) / Math.max(1, r.width), 0, 1);
  };
  const seekTo = (frac: number): void => {
    const dur = store.get().transport.duration;
    if (dur > 0) engine.seek(frac * dur);
  };
  scrub.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || store.get().transport.duration <= 0) return;
    ev.preventDefault();
    void ensureStarted();
    scrubbing = true;
    scrubFrac = fracFromEvent(ev);
    scrub.setPointerCapture(ev.pointerId);
    lastSeekAt = performance.now();
    seekTo(scrubFrac);
  });
  scrub.addEventListener('pointermove', (ev) => {
    if (!scrubbing) return;
    scrubFrac = fracFromEvent(ev);
    const now = performance.now();
    if (now - lastSeekAt > 120) {
      lastSeekAt = now;
      seekTo(scrubFrac);
    }
  });
  const endScrub = (): void => {
    if (!scrubbing) return;
    scrubbing = false;
    seekTo(scrubFrac);
  };
  scrub.addEventListener('pointerup', endScrub);
  scrub.addEventListener('pointercancel', endScrub);
  scrub.addEventListener('lostpointercapture', endScrub);

  // ---- now loaded (small, dim, truncated) ----
  const nowWrap = document.createElement('div');
  nowWrap.className = 'tb-now';
  mountNowLoaded(nowWrap);
  bar.appendChild(nowWrap);

  // ---- PAFL chip (visible while any listen key is lit) ----
  const paflChip = document.createElement('div');
  paflChip.className = 'tb-pafl';
  paflChip.dataset['testid'] = 'pafl-chip';
  paflChip.hidden = true;
  const paflText = document.createElement('span');
  paflText.className = 'tb-pafl-text';
  paflChip.append(paflText);
  bar.appendChild(paflChip);

  // ---- Room sim chip (visible while a practice scenario has a room on Main LR) ----
  const roomChip = document.createElement('div');
  roomChip.className = 'tb-pafl tb-room';
  roomChip.dataset['testid'] = 'room-chip';
  roomChip.hidden = true;
  bar.appendChild(roomChip);

  // ---- Learn run chip (a practice scenario or lesson running with the Learn panel closed; opens it) ----
  const runChip = document.createElement('button');
  runChip.type = 'button';
  runChip.className = 'tb-pafl tb-room tb-run';
  runChip.dataset['testid'] = 'run-chip';
  runChip.hidden = true;
  const runTitle = document.createElement('span');
  runTitle.className = 'tb-run-title';
  const runPrefix = document.createElement('span');
  runPrefix.className = 'tb-run-prefix'; // "Practice: " / "Lesson: ", dropped under 1280 px
  const runName = document.createTextNode('');
  runTitle.append(runPrefix, runName);
  const runDetail = document.createElement('span');
  runDetail.className = 'tb-run-detail';
  runChip.append(runTitle, runDetail);
  runChip.addEventListener('click', () => openCoursePanel());
  onCourseRun((chip) => {
    runChip.hidden = chip === null;
    const title = chip?.title ?? '';
    const cut = title.indexOf(': ') + 2;
    runPrefix.textContent = title.slice(0, cut);
    runName.data = title.slice(cut);
    runDetail.textContent = chip?.detail ?? '';
    runDetail.hidden = !chip?.detail;
    runChip.classList.toggle('is-done', !!chip?.done);
    runChip.setAttribute('aria-label', chip ? `${chip.title}${chip.detail ? `, ${chip.detail}` : ''}. Open Learn` : 'Open Learn');
  });
  bar.appendChild(runChip);

  // ---- hidden file inputs (the Songs dialog and tests use them) ----
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.accept = 'audio/*,.wav,.flac,.mp3,.ogg,.aif,.aiff,.m4a,.zip';
  fileInput.hidden = true;
  fileInput.dataset['testid'] = 'load-files';
  const importInput = document.createElement('input');
  importInput.type = 'file';
  importInput.accept = '.json,application/json';
  importInput.hidden = true;
  importInput.dataset['testid'] = 'import-file';
  const loadFiles = async (files: File[]): Promise<number> => {
    try {
      await ensureStarted();
      return (await ctx.loadFiles(files))?.loaded ?? 0;
    } catch (err) {
      toast(`Load failed: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
      return 0;
    }
  };
  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = '';
    void loadFiles(files);
  });
  bar.append(fileInput, importInput);

  // ---- Songs ----
  const songsGroup = group();
  const songsBtn = mountSongsButton(songsGroup, ctx, 'tb-btn tb-songs');
  songsBtn.el.addEventListener('click', () => void ensureStarted());

  // ---- Learn ----
  const learnBtn = createButton('Learn', {
    className: 'tb-btn tb-learn',
    toggle: true,
    onClick: () => toggleCoursePanel(),
  });
  learnBtn.el.dataset['testid'] = 'learn-open';
  learnBtn.setActive(isCourseOpen());
  onCourseOpen((on) => learnBtn.setActive(on));
  songsGroup.appendChild(learnBtn.el);

  // ---- view mode ----
  const viewSeg = document.createElement('div');
  viewSeg.className = 'tb-seg';
  viewSeg.setAttribute('role', 'group');
  viewSeg.setAttribute('aria-label', 'View mode');
  viewSeg.dataset['testid'] = 'view-mode';
  const viewButtons = new Map<ViewMode, HTMLButtonElement>();
  for (const m of VIEW_MODES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = VIEW_MODE_LABEL[m];
    b.dataset['mode'] = m;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => store.update((d) => (d.ui.viewMode = m)));
    viewSeg.appendChild(b);
    viewButtons.set(m, b);
  }
  bar.appendChild(viewSeg);

  // ---- bell: message history ----
  const bellWrap = document.createElement('div');
  bellWrap.className = 'tb-bell-wrap';
  const bell = document.createElement('button');
  bell.type = 'button';
  bell.className = 'cbtn cbtn-plain tb-btn tb-btn-icon tb-bell';
  bell.setAttribute('aria-label', 'Messages');
  bell.setAttribute('aria-haspopup', 'dialog');
  bell.setAttribute('aria-expanded', 'false');
  bell.dataset['testid'] = 'bell';
  bell.innerHTML =
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1.5a4 4 0 0 0-4 4v2.6L2.6 10.5V12h10.8v-1.5L12 8.1V5.5a4 4 0 0 0-4-4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M6.4 13.6a1.7 1.7 0 0 0 3.2 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
    '<span class="tb-bell-dot" data-testid="bell-dot" hidden></span>';
  const bellDot = bell.querySelector<HTMLElement>('.tb-bell-dot')!;
  const pop = document.createElement('div');
  pop.className = 'tb-history';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Messages');
  pop.dataset['testid'] = 'history';
  pop.hidden = true;
  const popHead = document.createElement('div');
  popHead.className = 'tb-history-head phead';
  const popTitle = document.createElement('span');
  popTitle.className = 'phead-title';
  popTitle.textContent = 'Messages';
  const clearBtn = createButton('Clear', { className: 'tb-history-clear', onClick: () => clearToastHistory() });
  clearBtn.el.dataset['testid'] = 'history-clear';
  const popClose = createButton('×', { className: 'phead-key', ariaLabel: 'Close', onClick: () => toggleHistory(false) });
  popClose.el.dataset['testid'] = 'history-close';
  popHead.append(popTitle, clearBtn.el, popClose.el);
  const popList = document.createElement('ul');
  popList.className = 'tb-history-list';
  pop.append(popHead, popList);
  bellWrap.append(bell, pop);
  bar.appendChild(bellWrap);

  const renderHistory = (): void => {
    bellDot.hidden = unreadToastCount() === 0;
    if (pop.hidden) return;
    popList.innerHTML = '';
    const items = toastHistory();
    clearBtn.setDisabled(items.length === 0);
    if (items.length === 0) {
      const li = document.createElement('li');
      li.className = 'tb-history-empty';
      li.textContent = 'No messages yet.';
      popList.appendChild(li);
      return;
    }
    const at = Date.now();
    for (const r of items) {
      const li = document.createElement('li');
      li.className = `tb-history-item is-${r.variant}`;
      const ic = document.createElement('span');
      ic.className = 'tb-history-icon';
      ic.innerHTML = toastIcon(r.variant);
      const text = document.createElement('span');
      text.className = 'tb-history-text';
      text.textContent = r.text;
      const when = document.createElement('span');
      when.className = 'tb-history-time';
      when.textContent = relativeTime(r.at, at);
      li.append(ic, text, when);
      popList.appendChild(li);
    }
  };
  const toggleHistory = (open = pop.hidden): void => {
    pop.hidden = !open;
    bell.setAttribute('aria-expanded', String(open));
    if (open) {
      toggleMenu(false);
      markToastsRead();
      renderHistory();
      clearBtn.el.focus();
    } else if (pop.contains(document.activeElement)) bell.focus();
  };
  bell.addEventListener('click', () => toggleHistory());
  onToastHistory(renderHistory);
  renderHistory();

  // ---- More menu ----
  const moreWrap = document.createElement('div');
  moreWrap.className = 'tb-more';
  const moreBtn = createButton('More', {
    className: 'tb-btn tb-more-btn has-chevron',
    onClick: () => toggleMenu(),
  });
  moreBtn.el.setAttribute('aria-haspopup', 'menu');
  moreBtn.el.setAttribute('aria-expanded', 'false');
  moreBtn.el.dataset['testid'] = 'more-menu';
  const menu = document.createElement('div');
  menu.className = 'tb-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  const menuItem = (label: string, hint: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tb-menu-item';
    b.setAttribute('role', 'menuitem');
    const l = document.createElement('span');
    l.textContent = label;
    b.append(l);
    // Only shortcut keys are shown beside an item.
    if (hint) {
      const h = document.createElement('span');
      h.className = 'tb-menu-hint';
      h.textContent = hint;
      b.append(h);
    }
    b.addEventListener('click', () => {
      toggleMenu(false);
      onClick();
    });
    menu.appendChild(b);
    return b;
  };
  const heading = (text: string): void => {
    const h = document.createElement('div');
    h.className = 'tb-menu-heading';
    h.setAttribute('role', 'presentation');
    h.textContent = text;
    menu.appendChild(h);
  };

  const undoItem = menuItem('Undo', 'Ctrl+Z', () => {
    if (!store.undo()) toast('Nothing to undo', { duration: 1500, id: 'history' });
  });
  const redoItem = menuItem('Redo', 'Ctrl+Shift+Z', () => {
    if (!store.redo()) toast('Nothing to redo', { duration: 1500, id: 'history' });
  });
  /** A practice scenario or lesson setup owns the mix: New mix, Import and desk presets wait. */
  const blocked = (): boolean => {
    const why = blockedReason(store);
    if (why) toast(why, { duration: 2500, id: 'practice-blocked' });
    return why !== null;
  };
  if (io) {
    heading('Mix');
    const { newMix, forgetLastSong } = io;
    if (newMix) {
      const newItem = menuItem('New mix', '', () => {
        if (blocked()) return;
        toast('Reset every channel to the desk defaults? Stems stay.', {
          duration: null,
          id: 'new-mix',
          action: {
            label: 'Apply',
            onClick: () => {
              if (blocked()) return;
              newMix();
              toast('New mix', { variant: 'success', duration: 2500, id: 'new-mix' });
            },
          },
        });
      });
      newItem.dataset['testid'] = 'new-mix';
    }
    const exportItem = menuItem('Export mix…', '', () => {
      try {
        const name = mixFileName();
        downloadJson(name, io.exportFile());
        toast(`Exported ${name}`, { variant: 'success' });
      } catch (err) {
        toast(`Export failed: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
      }
    });
    exportItem.dataset['testid'] = 'export-mix';
    const importItem = menuItem('Import mix…', '', () => {
      if (!blocked()) importInput.click();
    });
    importItem.dataset['testid'] = 'import-mix';
    importInput.addEventListener('change', () => {
      const f = importInput.files?.[0];
      importInput.value = '';
      if (!f || blocked()) return;
      void (async () => {
        try {
          const text = await f.text();
          const res = io.importText(text);
          store.update(
            (d) => {
              d.mix = res.state.mix;
              d.ui.selected = res.state.ui.selected;
            },
            { coalesce: false },
          );
          toast(`Imported ${f.name}`, { variant: 'success' });
          for (const w of res.warnings) toast(w, { variant: 'info', duration: 8000 });
          if (res.missingStems.length > 0) {
            toast(`Load these stems to hear them: ${res.missingStems.join(', ')}`, {
              variant: 'info',
              duration: null,
              action: { label: 'Load song', onClick: () => fileInput.click() },
            });
          }
        } catch (err) {
          toast(`Import failed: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
        }
      })();
    });
    if (forgetLastSong) {
      const forgetItem = menuItem('Forget last song', '', () => {
        void forgetLastSong().then(() => toast('Last song forgotten. Stems stay until you reload.', { duration: 4000, id: 'last-song' }));
      });
      forgetItem.dataset['testid'] = 'forget-last-song';
    }
  }

  // Desk preset: channel names, colours and mute groups. Over loaded stems it asks first.
  heading('Desk preset');
  const presetItems = new Map<string, HTMLButtonElement>();
  const applyDesk = (p: DeskPreset): void => {
    if (blocked()) return;
    store.update((d) => applyPreset(d, p), { coalesce: false });
    toast(`Desk: ${p.title}`, { variant: 'success', id: 'desk' });
  };
  for (const p of DESK_PRESETS) {
    const item = menuItem(p.title, '', () => {
      if (blocked()) return;
      if (currentPresetId(store.get().mix) === p.id) {
        toast(`The desk already shows ${p.title}.`, { duration: 2500, id: 'desk' });
        return;
      }
      if (stemChannels(store.get().mix).length > 0) {
        toast(`Rename channels to ${p.title.replace(/\s*\(.*\)$/, '')}?`, {
          duration: null,
          id: 'desk',
          action: { label: 'Apply', onClick: () => applyDesk(p) },
        });
        return;
      }
      applyDesk(p);
    });
    item.dataset['testid'] = `preset-${p.id}`;
    presetItems.set(p.id, item);
  }
  heading('Surface');
  const groupsItem = menuItem('Edit mute groups…', '', () => openMuteGroupEditor(ctx));
  groupsItem.dataset['testid'] = 'edit-mute-groups';
  const metersRow = document.createElement('div');
  metersRow.className = 'tb-menu-row';
  metersRow.setAttribute('role', 'group');
  metersRow.setAttribute('aria-label', 'Strip meters');
  const metersLabel = document.createElement('span');
  metersLabel.textContent = 'Strip meters';
  metersRow.appendChild(metersLabel);
  const meterOpts = new Map<StripMeters, HTMLButtonElement>();
  for (const mode of ['bars', 'desk'] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tb-menu-opt';
    b.setAttribute('role', 'menuitemradio');
    b.dataset['testid'] = `strip-meters-${mode}`;
    b.textContent = STRIP_METERS_LABEL[mode];
    b.addEventListener('click', () => {
      toggleMenu(false);
      store.update((d) => (d.ui.stripMeters = mode), { history: false });
    });
    metersRow.appendChild(b);
    meterOpts.set(mode, b);
  }
  menu.appendChild(metersRow);
  const keysItem = menuItem('Keyboard shortcuts', '?', () => openShortcuts());
  keysItem.dataset['testid'] = 'shortcuts-open';
  heading('Feedback');
  menuItem('Report a bug', '', () => openFeedback('bug', store.get())).dataset['testid'] = 'feedback-bug';
  menuItem('Suggest a feature', '', () => openFeedback('feature', store.get())).dataset['testid'] = 'feedback-feature';
  moreWrap.append(moreBtn.el, menu);
  bar.appendChild(moreWrap);
  function toggleMenu(open = menu.hidden): void {
    menu.hidden = !open;
    moreBtn.el.setAttribute('aria-expanded', String(open));
    if (!open) return;
    if (!pop.hidden) toggleHistory(false);
    undoItem.disabled = !store.canUndo;
    redoItem.disabled = !store.canRedo;
    const st = store.get();
    const cur = currentPresetId(st.mix);
    for (const [id, item] of presetItems) {
      item.classList.toggle('is-current', id === cur);
      item.setAttribute('aria-checked', String(id === cur));
    }
    for (const [mode, b] of meterOpts) {
      b.classList.toggle('is-current', mode === st.ui.stripMeters);
      b.setAttribute('aria-checked', String(mode === st.ui.stripMeters));
    }
  }
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (!menu.hidden && !moreWrap.contains(t)) toggleMenu(false);
    if (!pop.hidden && !bellWrap.contains(t)) toggleHistory(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!menu.hidden) toggleMenu(false);
    if (!pop.hidden) toggleHistory(false);
  });

  // ---- drag and drop anywhere ----
  const overlay = document.createElement('div');
  overlay.className = 'drop-overlay';
  overlay.innerHTML = 'Drop to load<small>Audio files, a folder or a zip</small>';
  document.body.appendChild(overlay);
  let dragDepth = 0;
  const hasFiles = (ev: DragEvent): boolean => !!ev.dataTransfer && Array.from(ev.dataTransfer.types).includes('Files');
  window.addEventListener('dragenter', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth++;
    document.body.classList.add('is-dragging');
  });
  window.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (ev) => {
    if (!hasFiles(ev)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove('is-dragging');
  });
  window.addEventListener('drop', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('is-dragging');
    const dt = ev.dataTransfer;
    if (!dt) return;
    // Both reads must start inside the event: the item list is cleared after it.
    const folder = droppedFolderHandle(dt);
    const read = filesFromDataTransfer(dt);
    void (async () => {
      const files = await read;
      rememberDroppedFolder(await folder, await loadFiles(files));
    })();
  });

  // ---- state -> DOM ----
  let shownDur = -1;
  let shownChip = '';
  const render = (st: Readonly<AppState>): void => {
    for (const [m, b] of viewButtons) {
      const on = st.ui.viewMode === m;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const chip = paflChipText(st);
    if (chip !== shownChip) {
      shownChip = chip;
      paflChip.hidden = chip === '';
      paflText.textContent = chip;
    }
    const room = roomChipText(st);
    if (roomChip.textContent !== room) {
      // " ON" is its own span so the chip can drop it under 1280 px.
      const on = room.endsWith(' ON') ? room.length - 3 : room.length;
      const tail = document.createElement('span');
      tail.className = 'tb-room-on';
      tail.textContent = room.slice(on);
      const text = document.createElement('span');
      text.append(room.slice(0, on), tail);
      roomChip.replaceChildren(text);
      roomChip.hidden = room === '';
    }
    play.setActive(st.transport.playing);
    play.setLabel(st.transport.playing ? '❚❚' : '▶︎');
    loop.setActive(st.transport.loop);
    if (st.transport.duration !== shownDur) {
      shownDur = st.transport.duration;
      timeDur.textContent = ` / ${formatTime(shownDur)}`;
      scrub.classList.toggle('is-disabled', shownDur <= 0);
      scrub.setAttribute('aria-valuemax', String(Math.round(shownDur)));
    }
  };
  render(store.get());
  store.subscribe(render);

  // ---- position, on the shared frame loop ----
  let shownTenths = -1;
  let shownFrac = -1;
  const tick = (): void => {
    const dur = store.get().transport.duration;
    const pos = scrubbing ? scrubFrac * dur : engine.position();
    const tenths = Math.floor(pos * 10);
    if (tenths !== shownTenths) {
      shownTenths = tenths;
      timePos.textContent = formatTime(tenths / 10);
      scrub.setAttribute('aria-valuenow', String(Math.round(pos)));
    }
    const frac = dur > 0 ? clamp(pos / dur, 0, 1) : 0;
    const q = Math.round(frac * 2000) / 2000;
    if (q !== shownFrac) {
      shownFrac = q;
      scrubFill.style.transform = `scaleX(${q})`;
      scrubHead.style.left = `${q * 100}%`;
    }
  };
  onFrame(tick);

  function group(): HTMLDivElement {
    const g = document.createElement('div');
    g.className = 'tb-group';
    bar.appendChild(g);
    return g;
  }
}
