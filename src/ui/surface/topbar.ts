// Top bar: app name, transport, position scrubber, stem loading, test signals.
// Every user gesture here makes sure the engine's AudioContext is started.
import './surface.css';
import type { UiContext } from '../context';
import type { AppState } from '../../state/model';
import { createButton } from '../widgets/button';
import { clamp } from '../../audio/dsp/math';
import { VIEW_MODES, VIEW_MODE_LABEL } from '../viewmode';
import type { ViewMode } from '../../state/model';

/** App name shown in the top bar (PRD: "Name: Mixbench (decided)"). */
export const APP_NAME = 'Mixbench';

const AUDIO_EXT = new Set(['wav', 'wave', 'flac', 'mp3', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'aifc', 'm4a', 'mp4', 'webm', 'caf']);

export function isAudioFile(f: File): boolean {
  if (f.name.startsWith('.')) return false; // macOS ._ sidecars etc.
  if (f.type && f.type.startsWith('audio/')) return true;
  const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
  return AUDIO_EXT.has(ext);
}

function sortFiles(files: File[]): File[] {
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
    if (f && isAudioFile(f)) out.push(f);
  } else if (entry.isDirectory && depth < 6) {
    if (entry.name.startsWith('.')) return;
    const kids = await readAllEntries(entry as FileSystemDirectoryEntry);
    for (const k of kids) await collect(k, out, depth + 1);
  }
}

/** Audio files from a drop, recursing into folders where the browser allows it. */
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
  for (const f of Array.from(dt.files)) if (isAudioFile(f)) out.push(f);
  return sortFiles(out);
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

export function mountTopbar(el: HTMLElement, ctx: UiContext): void {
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
      setStatus(`Audio failed to start: ${err instanceof Error ? err.message : String(err)}`);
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

  sep();

  // ---- test signal ----
  const sigGroup = group();
  const sig = document.createElement('select');
  sig.className = 'tb-select';
  sig.title = 'Put a test signal on the selected channel';
  sig.setAttribute('aria-label', 'Test signal for the selected channel');
  const placeholder = new Option('Test signal…', '', true, true);
  placeholder.disabled = true;
  sig.add(placeholder);
  sig.add(new Option('Pink noise', 'pink'));
  sig.add(new Option('Sine 1 kHz', 'sine'));
  sig.add(new Option('Sweep', 'sweep'));
  sig.addEventListener('change', () => {
    const kind = sig.value;
    sig.value = '';
    if (kind !== 'pink' && kind !== 'sine' && kind !== 'sweep') return;
    void (async () => {
      if (!(await ensureStarted())) return;
      const sel = store.get().ui.selected;
      ctx.assignTestSignal(sel, kind);
      const name = store.get().mix.channels[sel]?.name ?? `Ch ${sel + 1}`;
      const label = kind === 'pink' ? 'Pink noise' : kind === 'sine' ? 'Sine 1 kHz' : 'Sweep';
      setStatus(`${label} on ${name}`);
    })();
  });
  sigGroup.appendChild(sig);

  // ---- load stems ----
  const loadGroup = group();
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.accept = 'audio/*,.wav,.flac,.mp3,.ogg,.aif,.aiff,.m4a';
  fileInput.hidden = true;
  const dirInput = document.createElement('input');
  dirInput.type = 'file';
  dirInput.multiple = true;
  dirInput.hidden = true;
  dirInput.setAttribute('webkitdirectory', '');
  dirInput.setAttribute('directory', '');
  const loadFiles = async (files: File[]): Promise<void> => {
    const audio = sortFiles(files.filter(isAudioFile));
    if (audio.length === 0) {
      setStatus('No audio files found');
      return;
    }
    setStatus(`Loading ${audio.length} file${audio.length === 1 ? '' : 's'}…`);
    try {
      await ensureStarted();
      await ctx.loadFiles(audio);
      setStatus(`Loaded ${audio.length} stem${audio.length === 1 ? '' : 's'}`);
    } catch (err) {
      setStatus(`Load failed: ${err instanceof Error ? err.message : String(err)}`);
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
    title: 'Choose audio files (or drop them anywhere on the page)',
    onClick: () => {
      void ensureStarted();
      fileInput.click();
    },
  });
  const loadDirBtn = createButton('Load folder', {
    className: 'tb-btn',
    title: 'Choose a folder of stems',
    onClick: () => {
      void ensureStarted();
      dirInput.click();
    },
  });
  loadGroup.append(loadBtn.el, loadDirBtn.el, fileInput, dirInput);

  const status = document.createElement('div');
  status.className = 'tb-status';
  status.setAttribute('role', 'status');
  bar.appendChild(status);
  function setStatus(text: string): void {
    status.textContent = text;
    status.title = text;
  }

  const spacer = document.createElement('div');
  spacer.style.flex = '0 0 4px';
  bar.appendChild(spacer);
  const scene = document.createElement('div');
  scene.className = 'tb-scene';
  scene.innerHTML = 'Scene: <b>—</b>';
  scene.title = 'Scenes arrive in a later milestone';
  bar.appendChild(scene);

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
    mix: 'Tall faders, screen collapsed to a readout strip',
    process: 'Tall screen, compact fader strips',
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
      setStatus('Reading dropped files…');
      const files = await filesFromDataTransfer(dt);
      await loadFiles(files);
    })();
  });

  // ---- state -> DOM ----
  let shownDur = -1;
  const render = (st: Readonly<AppState>): void => {
    for (const [m, b] of viewButtons) {
      const on = st.ui.viewMode === m;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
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
