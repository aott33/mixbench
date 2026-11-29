// Top bar: transport, scrubber, PAFL chip, loading, export/import, More menu, bell and view mode.
// Every gesture here makes sure the AudioContext is started.
import './surface.css';
import './topbar.css';
import type { UiContext } from '../context';
import type { AppState } from '../../state/model';
import { createButton } from '../widgets/button';
import { clamp } from '../../audio/dsp/math';
import { VIEW_MODES, VIEW_MODE_LABEL } from '../viewmode';
import type { ViewMode } from '../../state/model';
import { clearAllPafl, paflChannels } from '../../state/pafl';
import { mixFileName, type ImportResult, type MixFile } from '../../state/serialize';
import { clearToastHistory, markToastsRead, onToastHistory, relativeTime, toast, toastHistory, toastIcon, unreadToastCount } from '../toast';
import { addTestSignal, TEST_SIGNAL_LABEL, type TestKind } from '../testsignal';
import { applyPreset, currentPresetId, DESK_PRESETS, stemChannels } from '../../state/presets';
import type { DeskPreset } from '../../presets/worship24';
import { openMuteGroupEditor } from '../softkeys/softkeys';
import { otherStripMeters, STRIP_METERS_LABEL } from '../stripmeters';
import { mountNowLoaded, mountSongsButton, openSongsDialog } from '../songs';
import { isZipFile } from '../../songs/zip';

export const NO_AUDIO_FILES_MSG = 'No audio files found. Mixbench accepts WAV, FLAC, MP3, OGG, M4A, AIFF, or a zip of them.';

/** Export/import plumbing supplied by main.ts (it knows the engine's stem names). */
export interface MixIo {
  exportFile(): MixFile;
  importText(text: string): ImportResult;
}

/** "PAFL: Lead Vox" / "PAFL: 3 channels" / '' when none. Pure for unit tests. */
export function paflChipText(state: Readonly<AppState>): string {
  const ids = paflChannels(state);
  if (ids.length === 0) return '';
  if (ids.length === 1) {
    const c = state.mix.channels[ids[0] ?? -1];
    return `PAFL: ${c?.name ?? `Ch ${(ids[0] ?? 0) + 1}`}`;
  }
  return `PAFL: ${ids.length} channels`;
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

/** App name shown in the top bar (PRD: "Name: Mixbench (decided)"). */
export const APP_NAME = 'Mixbench';

const AUDIO_EXT = new Set(['wav', 'wave', 'flac', 'mp3', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'aifc', 'm4a', 'mp4', 'webm', 'caf']);

export function isAudioFile(f: File): boolean {
  if (f.name.startsWith('.')) return false; // macOS ._ sidecars etc.
  if (f.type && f.type.startsWith('audio/')) return true;
  const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
  return AUDIO_EXT.has(ext);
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

/** Audio files and zips of them are loadable; zips are unpacked by ctx.loadFiles. */
export function isLoadableFile(f: File): boolean {
  return isAudioFile(f) || isZipFile(f);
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
  const brandSub = document.createElement('span');
  brandSub.className = 'brand-sub';
  brandSub.textContent = 'practice mixer';
  brand.append(brandName, brandSub);
  bar.appendChild(brand);
  sep();

  // ---- transport ----
  const transport = group();
  const play = createButton('▶︎', {
    className: 'tb-btn tb-btn-icon tb-btn-play',
    toggle: true,
    title: 'Play / Pause (Space)',
    onClick: () => {
      void (async () => {
        if (!(await ensureStarted())) return;
        store.update((d) => (d.transport.playing = !d.transport.playing));
      })();
    },
  });
  const stop = createButton('■', {
    className: 'tb-btn tb-btn-icon',
    title: 'Stop and return to start',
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
    title: 'Loop playback',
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

  // ---- PAFL chip (visible while any listen key is lit) ----
  const paflChip = document.createElement('div');
  paflChip.className = 'tb-pafl';
  paflChip.dataset['testid'] = 'pafl-chip';
  paflChip.hidden = true;
  const paflText = document.createElement('span');
  paflText.className = 'tb-pafl-text';
  const paflClear = createButton('Clear', {
    className: 'tb-btn tb-pafl-clear',
    title: 'Clear every PAFL key',
    onClick: () => store.update((d) => clearAllPafl(d), { coalesce: false }),
  });
  paflChip.append(paflText, paflClear.el);
  bar.appendChild(paflChip);

  sep();

  // ---- add test signal ----
  const sigGroup = group();
  sigGroup.classList.add('tb-group-sig');
  const sig = document.createElement('select');
  sig.className = 'tb-select';
  sig.title = 'Test signal on the first empty channel';
  sig.setAttribute('aria-label', 'Add test signal');
  sig.dataset['testid'] = 'add-test-signal';
  const placeholder = new Option('Add test signal…', '', true, true);
  placeholder.disabled = true;
  sig.add(placeholder);
  for (const k of ['pink', 'sine', 'sweep'] as const) sig.add(new Option(TEST_SIGNAL_LABEL[k], k));
  sig.addEventListener('change', () => {
    const kind = sig.value;
    sig.value = '';
    if (kind !== 'pink' && kind !== 'sine' && kind !== 'sweep') return;
    void (async () => {
      if (!(await ensureStarted())) return;
      addTestSignal(ctx, kind as TestKind);
    })();
  });
  sigGroup.appendChild(sig);

  // ---- load stems ----
  const loadGroup = group();
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.accept = 'audio/*,.wav,.flac,.mp3,.ogg,.aif,.aiff,.m4a,.zip';
  fileInput.hidden = true;
  fileInput.dataset['testid'] = 'load-files';
  const dirInput = document.createElement('input');
  dirInput.type = 'file';
  dirInput.multiple = true;
  dirInput.hidden = true;
  dirInput.setAttribute('webkitdirectory', '');
  dirInput.setAttribute('directory', '');
  const loadFiles = async (files: File[]): Promise<void> => {
    // ctx.loadFiles filters, decodes per file and reports with toasts.
    try {
      await ensureStarted();
      await ctx.loadFiles(files);
    } catch (err) {
      toast(`Load failed: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
    }
  };
  const onPick = (input: HTMLInputElement) => (): void => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    void loadFiles(files);
  };
  fileInput.addEventListener('change', onPick(fileInput));
  dirInput.addEventListener('change', onPick(dirInput));
  const loadBtn = createButton('Load stems', {
    className: 'tb-btn',
    title: 'Choose audio files or a zip (or drop them anywhere on the page)',
    onClick: () => {
      void ensureStarted();
      fileInput.click();
    },
  });
  loadGroup.append(loadBtn.el, fileInput, dirInput);
  mountSongsButton(loadGroup, ctx, 'tb-btn');

  // ---- export / import mix ----
  const mixGroup = group();
  const importInput = document.createElement('input');
  importInput.type = 'file';
  importInput.accept = '.json,application/json';
  importInput.hidden = true;
  importInput.dataset['testid'] = 'import-file';
  const exportBtn = createButton('Export', {
    className: 'tb-btn',
    title: 'Save all channel settings as a JSON file (no audio)',
    onClick: () => {
      if (!io) return;
      try {
        const name = mixFileName();
        downloadJson(name, io.exportFile());
        toast(`Exported ${name}`, { variant: 'success' });
      } catch (err) {
        toast(`Export failed: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
      }
    },
  });
  exportBtn.el.dataset['testid'] = 'export-mix';
  const importBtn = createButton('Import', {
    className: 'tb-btn',
    title: 'Load a mix saved with Export',
    onClick: () => importInput.click(),
  });
  importBtn.el.dataset['testid'] = 'import-mix';
  importInput.addEventListener('change', () => {
    const f = importInput.files?.[0];
    importInput.value = '';
    if (!f || !io) return;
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
            action: { label: 'Load stems', onClick: () => fileInput.click() },
          });
        }
      } catch (err) {
        toast(`Import failed: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
      }
    })();
  });
  mixGroup.classList.add('tb-group-mix');
  mixGroup.append(exportBtn.el, importBtn.el, importInput);
  if (!io) mixGroup.hidden = true;

  // ---- "More" menu: less-used items ----
  const moreWrap = document.createElement('div');
  moreWrap.className = 'tb-more';
  const moreBtn = createButton('More', {
    className: 'tb-btn tb-more-btn has-chevron',
    title: 'Songs, load folder, undo, redo, desk presets',
    onClick: () => toggleMenu(),
  });
  moreBtn.el.setAttribute('aria-haspopup', 'menu');
  moreBtn.el.setAttribute('aria-expanded', 'false');
  moreBtn.el.dataset['testid'] = 'more-menu';
  const menu = document.createElement('div');
  menu.className = 'tb-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  const menuItem = (label: string, hint: string, onClick: () => void, disabled = false, className = ''): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tb-menu-item' + (className ? ' ' + className : '');
    b.setAttribute('role', 'menuitem');
    b.disabled = disabled;
    const l = document.createElement('span');
    l.textContent = label;
    const h = document.createElement('span');
    h.className = 'tb-menu-hint';
    h.textContent = hint;
    b.append(l, h);
    b.addEventListener('click', () => {
      toggleMenu(false);
      onClick();
    });
    menu.appendChild(b);
    return b;
  };
  mountNowLoaded(menu);
  menuItem('Songs…', 'Load a song from a link, or how to get multitracks', () => openSongsDialog(ctx));
  menuItem('Load folder…', 'Choose a folder of stems', () => {
    void ensureStarted();
    dirInput.click();
  });
  // Narrow windows: Export / Import and the test signals move in here (topbar.css).
  if (io) {
    menuItem('Export mix…', 'Save all channel settings as JSON', () => exportBtn.el.click(), false, 'tb-menu-item-narrow');
    menuItem('Import mix…', 'Load a mix saved with Export', () => importInput.click(), false, 'tb-menu-item-narrow');
  }
  for (const k of ['pink', 'sine', 'sweep'] as const) {
    menuItem(`Add ${TEST_SIGNAL_LABEL[k].toLowerCase()}`, 'Test signal on the first empty channel', () => {
      void (async () => {
        if (await ensureStarted()) addTestSignal(ctx, k);
      })();
    }, false, 'tb-menu-item-narrow');
  }
  const undoItem = menuItem('Undo', 'Ctrl+Z', () => {
    if (!store.undo()) toast('Nothing to undo', { duration: 1500, id: 'history' });
  });
  const redoItem = menuItem('Redo', 'Ctrl+Shift+Z / Ctrl+Y', () => {
    if (!store.redo()) toast('Nothing to redo', { duration: 1500, id: 'history' });
  });
  menuItem('Scenes', 'Coming soon', () => undefined, true);

  // Desk preset: channel names, colours and mute groups. Applying one over
  // loaded stems renames those channels, so it asks first (toast action).
  const heading = (text: string): void => {
    const h = document.createElement('div');
    h.className = 'tb-menu-heading';
    h.setAttribute('role', 'presentation');
    h.textContent = text;
    menu.appendChild(h);
  };
  heading('Desk preset');
  const presetItems = new Map<string, HTMLButtonElement>();
  const applyDesk = (p: DeskPreset): void => {
    store.update((d) => applyPreset(d, p), { coalesce: false });
    toast(`Desk: ${p.title}`, { variant: 'success', id: 'desk' });
  };
  for (const p of DESK_PRESETS) {
    const item = menuItem(
      p.title,
      p.channels.length > 0 ? 'Channel names, colours and mute groups' : 'Factory names, no mute groups',
      () => {
        if (currentPresetId(store.get().mix) === p.id) {
          toast(`The desk already shows ${p.title}.`, { duration: 2500, id: 'desk' });
          return;
        }
        const n = stemChannels(store.get().mix).length;
        if (n > 0) {
          toast(`Rename the channels to ${p.title}? Stems stay where they are (${n} channel${n === 1 ? '' : 's'} affected). One undo step.`, {
            duration: null,
            id: 'desk',
            action: { label: 'Apply', onClick: () => applyDesk(p) },
          });
          return;
        }
        applyDesk(p);
      },
    );
    item.dataset['testid'] = `preset-${p.id}`;
    presetItems.set(p.id, item);
  }
  heading('Surface');
  const groupsItem = menuItem('Edit mute groups…', 'Name groups and tick their channels', () => openMuteGroupEditor(ctx));
  groupsItem.dataset['testid'] = 'edit-mute-groups';
  const metersItem = menuItem('Strip meters', '', () => {
    store.update((d) => (d.ui.stripMeters = otherStripMeters(d.ui.stripMeters)), { history: false });
  });
  metersItem.dataset['testid'] = 'toggle-strip-meters';

  menuItem('Help: resetting values', 'Double-click a knob or fader to reset it', () =>
    toast('Double-click a knob or fader to reset it. Double-click a value to type it, Alt-click to reset it.', { duration: 8000 }),
  );
  moreWrap.append(moreBtn.el, menu);
  bar.appendChild(moreWrap);
  function toggleMenu(open = menu.hidden): void {
    menu.hidden = !open;
    moreBtn.el.setAttribute('aria-expanded', String(open));
    if (open) {
      undoItem.disabled = !store.canUndo;
      redoItem.disabled = !store.canRedo;
      const st = store.get();
      const cur = currentPresetId(st.mix);
      for (const [id, item] of presetItems) {
        item.classList.toggle('is-current', id === cur);
        item.setAttribute('aria-checked', String(id === cur));
      }
      const mode = st.ui.stripMeters;
      const hint = metersItem.querySelector('.tb-menu-hint');
      if (hint) hint.textContent = `${STRIP_METERS_LABEL[mode]} now. Switch to ${STRIP_METERS_LABEL[otherStripMeters(mode)].toLowerCase()}`;
    }
  }
  document.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !moreWrap.contains(e.target as Node)) toggleMenu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) toggleMenu(false);
  });

  // ---- bell: message history ----
  const bellWrap = document.createElement('div');
  bellWrap.className = 'tb-bell-wrap';
  const bell = document.createElement('button');
  bell.type = 'button';
  bell.className = 'cbtn cbtn-plain tb-btn tb-btn-icon tb-bell';
  bell.title = 'Messages';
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
  popHead.className = 'tb-history-head';
  const popTitle = document.createElement('span');
  popTitle.textContent = 'Messages';
  const clearBtn = createButton('Clear', { className: 'tb-history-clear', onClick: () => clearToastHistory() });
  clearBtn.el.dataset['testid'] = 'history-clear';
  popHead.append(popTitle, clearBtn.el);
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
    const now = Date.now();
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
      when.textContent = relativeTime(r.at, now);
      li.append(ic, text, when);
      popList.appendChild(li);
    }
  };
  const toggleHistory = (open = pop.hidden): void => {
    pop.hidden = !open;
    bell.setAttribute('aria-expanded', String(open));
    if (open) {
      markToastsRead();
      renderHistory();
      clearBtn.el.focus();
    } else if (pop.contains(document.activeElement)) bell.focus();
  };
  bell.addEventListener('click', () => toggleHistory());
  onToastHistory(renderHistory);
  renderHistory();
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !bellWrap.contains(e.target as Node)) toggleHistory(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden) toggleHistory(false);
  });

  // ---- view mode (balanced / mix / process) ----
  sep();
  const viewSeg = document.createElement('div');
  viewSeg.className = 'tb-seg';
  viewSeg.setAttribute('role', 'group');
  viewSeg.setAttribute('aria-label', 'View mode');
  viewSeg.dataset['testid'] = 'view-mode';
  const viewButtons = new Map<ViewMode, HTMLButtonElement>();
  const VIEW_TITLE: Record<ViewMode, string> = {
    balanced: 'Screen and faders share the window',
    mix: 'Tall faders, one-line screen',
    process: 'Tall screen, short faders',
  };
  for (const m of VIEW_MODES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = VIEW_MODE_LABEL[m];
    b.title = `${VIEW_TITLE[m]} (V cycles)`;
    b.dataset['mode'] = m;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => store.update((d) => (d.ui.viewMode = m)));
    viewSeg.appendChild(b);
    viewButtons.set(m, b);
  }
  bar.appendChild(viewSeg);

  // ---- drag and drop anywhere ----
  const overlay = document.createElement('div');
  overlay.className = 'drop-overlay';
  overlay.innerHTML = 'Drop stems to load<small>Audio files or a folder of them</small>';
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
    void (async () => {
      const files = await filesFromDataTransfer(dt);
      await loadFiles(files);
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

  // ---- position in rAF ----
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
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  function group(): HTMLDivElement {
    const g = document.createElement('div');
    g.className = 'tb-group';
    bar.appendChild(g);
    return g;
  }
  function sep(): void {
    const s = document.createElement('div');
    s.className = 'tb-sep';
    bar.appendChild(s);
  }
}
