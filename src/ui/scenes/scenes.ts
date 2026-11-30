// Scenes: controller (toasts, one undo step per recall), the Scenes page, title-bar text, Ctrl+S / N. The list is state/scenes.ts.
import './scenes.css';
import type { AppState } from '../../state/model';
import type { ImportResult, MixFile } from '../../state/serialize';
import { exportScenes, importScenes, MAX_SCENES, recallMix, SCENE_NAME_MAX, sceneDiffers, SceneList, scenesFileName, type Scene } from '../../state/scenes';
import type { UiContext } from '../context';
import { toast } from '../toast';
import { downloadJson } from '../surface/topbar';
import { openSongsDialog } from '../songs';
import { blockedReason } from '../../scenarios/controller';
import { emitLessonEvent } from '../../course/signals';

/** Snapshot / recall plumbing from main.ts (it knows the engine's stem names). */
export interface SceneIo {
  snapshot(): MixFile;
  recall(mix: MixFile): ImportResult;
}

export interface ScenesController {
  readonly list: SceneList;
  storeNew(): Scene | null;
  /** Ctrl+S: store over the current scene, or a new one when there is none. */
  storeOverCurrent(): void;
  overwrite(id: string): void;
  recall(id: string): void;
  recallNext(): void;
  rename(id: string, name: string): void;
  /** Asks first (toast with a Delete key). */
  remove(id: string): void;
  move(id: string, dir: 1 | -1): void;
  exportAll(): void;
  importFile(file: File): Promise<void>;
  /** True when the desk no longer matches the current scene. */
  differs(state: Readonly<AppState>): boolean;
  /** Recall safe for Preamp: on, a recall leaves every channel's Preamp alone. */
  setPreampSafe(on: boolean): void;
}

export function createScenesController(ctx: UiContext, io: SceneIo, list = new SceneList()): ScenesController {
  const { store } = ctx;
  // sceneDiffers walks 48 channels; the answer only changes with the mix or the list.
  let diffMix: AppState['mix'] | null = null;
  let diffId: string | null = null;
  let diffAt = 0;
  let diffResult = false;
  const differs = (state: Readonly<AppState>): boolean => {
    const cur = list.current;
    if (!cur) return false;
    const at = Date.parse(cur.savedAt);
    if (state.mix === diffMix && cur.id === diffId && at === diffAt) return diffResult;
    diffMix = state.mix;
    diffId = cur.id;
    diffAt = at;
    diffResult = sceneDiffers(state, cur);
    return diffResult;
  };

  /** A practice scenario or lesson setup owns the mix: scenes wait (true = blocked, toast shown). */
  const blocked = (): boolean => {
    const why = blockedReason(store);
    if (why) toast(why, { duration: 2500, id: 'scene' });
    return why !== null;
  };

  const recall = (id: string): void => {
    const scene = list.scenes.find((s) => s.id === id);
    if (!scene || blocked()) return;
    try {
      const res = io.recall(scene.mix);
      store.update((d) => (d.mix = recallMix(d.mix, res.state.mix)), { coalesce: false });
      list.setCurrent(id);
      emitLessonEvent({ type: 'scene-recall', id, name: scene.name });
      toast(`Recalled ${scene.name}`, { variant: 'success', duration: 2500, id: 'scene' });
      for (const w of res.warnings) toast(w, { variant: 'info', duration: 8000 });
      if (res.missingStems.length > 0) {
        toast(`Load these stems to hear them: ${res.missingStems.join(', ')}`, {
          variant: 'info',
          duration: null,
          action: { label: 'Load song', onClick: () => openSongsDialog(ctx) },
        });
      }
    } catch (err) {
      toast(`Recall failed: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
    }
  };

  const storeNew = (): Scene | null => {
    if (blocked()) return null;
    const scene = list.add(io.snapshot());
    if (!scene) {
      toast(`Scene list is full (${MAX_SCENES}). Delete one first.`, { variant: 'error' });
      return null;
    }
    emitLessonEvent({ type: 'scene-store', id: scene.id, name: scene.name });
    toast(`Stored ${scene.name}`, { variant: 'success', duration: 2500, id: 'scene' });
    return scene;
  };

  const overwrite = (id: string): void => {
    const scene = list.scenes.find((s) => s.id === id);
    if (!scene || blocked()) return;
    list.overwrite(id, io.snapshot());
    emitLessonEvent({ type: 'scene-store', id, name: scene.name });
    toast(`Stored over ${scene.name}`, { variant: 'success', duration: 2500, id: 'scene' });
  };

  return {
    list,
    storeNew,
    storeOverCurrent() {
      const cur = list.current;
      if (cur) overwrite(cur.id);
      else storeNew();
    },
    overwrite,
    recall,
    recallNext() {
      const n = list.next;
      if (n) recall(n.id);
      else toast(list.scenes.length === 0 ? 'No scenes stored yet' : 'No next scene', { duration: 2000, id: 'scene' });
    },
    rename(id, name) {
      list.rename(id, name);
    },
    remove(id) {
      const scene = list.scenes.find((s) => s.id === id);
      if (!scene) return;
      toast(`Delete ${scene.name}?`, {
        duration: null,
        id: 'scene-delete',
        action: {
          label: 'Delete',
          onClick: () => {
            list.delete(id);
            toast(`Deleted ${scene.name}`, { duration: 2500, id: 'scene' });
          },
        },
      });
    },
    move(id, dir) {
      list.move(id, dir);
    },
    exportAll() {
      if (list.scenes.length === 0) {
        toast('No scenes to export', { duration: 2500, id: 'scene' });
        return;
      }
      const name = scenesFileName();
      downloadJson(name, exportScenes(list.scenes));
      emitLessonEvent({ type: 'scene-export', names: list.scenes.map((sc) => sc.name) });
      toast(`Exported ${name}`, { variant: 'success' });
    },
    async importFile(file) {
      try {
        const json: unknown = JSON.parse(await file.text());
        const res = importScenes(json, MAX_SCENES - list.scenes.length);
        const n = list.addAll(res.scenes);
        toast(`Imported ${n} scene${n === 1 ? '' : 's'} from ${file.name}`, { variant: n > 0 ? 'success' : 'info' });
        for (const w of res.warnings) toast(w, { variant: 'info', duration: 8000 });
      } catch (err) {
        const msg = err instanceof SyntaxError ? 'Could not read this file: it is not valid JSON.' : err instanceof Error ? err.message : String(err);
        toast(`Import failed: ${msg}`, { variant: 'error' });
      }
    },
    differs,
    setPreampSafe(on) {
      if (store.get().mix.recallSafe.preamp === on || blocked()) return;
      store.update((d) => (d.mix.recallSafe.preamp = on), { coalesce: false });
      toast(on ? 'Recall safe on: recalls keep the Preamp' : 'Recall safe off: recalls set the Preamp too', { duration: 2500, id: 'scene' });
    },
  };
}

// ---- Keys --------------------------------------------------------------------

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** What a keydown means for scenes. Pure for unit tests. */
export function sceneKeyAction(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): 'store' | 'next' | null {
  if (e.altKey) return null;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 's' && !e.shiftKey) return 'store';
  if (!e.ctrlKey && !e.metaKey && !e.shiftKey && k === 'n') return 'next';
  return null;
}

/** Ctrl/Cmd+S stores over the current scene; N recalls the next one. */
export function installSceneKeys(ctrl: ScenesController): () => void {
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.defaultPrevented || isTextTarget(ev.target)) return;
    const action = sceneKeyAction(ev);
    if (!action) return;
    ev.preventDefault();
    if (action === 'store') ctrl.storeOverCurrent();
    else ctrl.recallNext();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

// ---- Title bar ---------------------------------------------------------------

export interface SceneTitle {
  current: string;
  next: string;
  changed: boolean;
}

/** "Current" and "Next" for the screen title bar; null while there are no scenes. */
export function sceneTitle(ctrl: ScenesController, state: Readonly<AppState>): SceneTitle | null {
  if (ctrl.list.scenes.length === 0) return null;
  const cur = ctrl.list.current;
  const next = ctrl.list.next;
  return { current: cur?.name ?? '-', next: next?.name ?? '-', changed: ctrl.differs(state) };
}

/** "14:02" today, "29 Nov 14:02" otherwise. */
export function sceneTimeText(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

// ---- Page ---------------------------------------------------------------------

export interface ScenesPage {
  readonly el: HTMLElement;
  update(state: Readonly<AppState>): void;
  /** Called when the page comes on screen: the list takes the keyboard. */
  focus(): void;
  destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

function keyBtn(label: string, parent: HTMLElement, testid: string, onClick: () => void, cls = 'cbtn-plain'): HTMLButtonElement {
  const b = el('button', `cbtn ${cls} scenes-key`, parent, label);
  b.type = 'button';
  b.dataset['testid'] = testid;
  b.addEventListener('click', onClick);
  return b;
}

export function createScenesPage(ctrl: ScenesController, getState: () => Readonly<AppState>): ScenesPage {
  const root = el('div', 'scenes-page');
  root.dataset['testid'] = 'scenes-page';
  const main = el('div', 'scenes-main', root);
  const list = el('div', 'scenes-list', main);
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Scenes');
  list.tabIndex = 0;
  list.dataset['testid'] = 'scenes-list';
  const empty = el('div', 'scenes-empty', main, 'No scenes yet. Store saves the whole desk.');
  const hint = el('div', 'scenes-hint', main, 'Up / Down select, Enter recalls, Ctrl+S stores over the current scene.');

  // Recall safes: blocks a recall leaves alone. Only Preamp for now.
  const safes = el('div', 'scenes-safes', main);
  el('span', 'scenes-safes-label', safes, 'Recall safe');
  const preampSafe = el('button', 'cbtn cbtn-plain scenes-safe', safes, 'Preamp');
  preampSafe.type = 'button';
  preampSafe.dataset['testid'] = 'scene-safe-preamp';
  preampSafe.addEventListener('click', () => ctrl.setPreampSafe(!getState().mix.recallSafe.preamp));
  const safeText = el('span', 'scenes-safes-text', safes);

  const keys = el('div', 'scenes-keys', root);
  const recallBtn = keyBtn('Recall', keys, 'scene-recall', () => selectedId && ctrl.recall(selectedId), 'cbtn-accent scenes-key-accent');
  keyBtn('Store', keys, 'scene-store', () => {
    const s = ctrl.storeNew();
    if (s) select(s.id);
  });
  const overBtn = keyBtn('Overwrite', keys, 'scene-overwrite', () => selectedId && ctrl.overwrite(selectedId));
  const renameBtn = keyBtn('Rename', keys, 'scene-rename', () => selectedId && startRename(selectedId));
  const deleteBtn = keyBtn('Delete', keys, 'scene-delete', () => selectedId && ctrl.remove(selectedId));
  const upBtn = keyBtn('Up', keys, 'scene-up', () => selectedId && ctrl.move(selectedId, -1));
  const downBtn = keyBtn('Down', keys, 'scene-down', () => selectedId && ctrl.move(selectedId, 1));
  el('div', 'scenes-keys-gap', keys);
  keyBtn('Export all', keys, 'scenes-export', () => ctrl.exportAll());
  const importInput = el('input', '', keys);
  importInput.type = 'file';
  importInput.accept = '.json,application/json';
  importInput.hidden = true;
  importInput.dataset['testid'] = 'scenes-import-file';
  importInput.addEventListener('change', () => {
    const f = importInput.files?.[0];
    importInput.value = '';
    if (f) void ctrl.importFile(f);
  });
  keyBtn('Import', keys, 'scenes-import', () => importInput.click());

  let selectedId: string | null = null;
  let renaming: string | null = null;

  const select = (id: string | null): void => {
    selectedId = id;
    render();
  };

  const startRename = (id: string): void => {
    renaming = id;
    render();
    const input = list.querySelector<HTMLInputElement>('input.scene-rename');
    input?.focus();
    input?.select();
  };

  const finishRename = (commit: boolean): void => {
    const id = renaming;
    if (!id) return;
    const input = list.querySelector<HTMLInputElement>('input.scene-rename');
    renaming = null;
    if (commit && input) ctrl.rename(id, input.value);
    else render();
    list.focus();
  };

  let lastKey = '';
  function render(): void {
    const scenes = ctrl.list.scenes;
    if (selectedId && !scenes.some((s) => s.id === selectedId)) selectedId = null;
    if (!selectedId) selectedId = ctrl.list.currentId ?? scenes[0]?.id ?? null;
    const state = getState();
    const safeOn = state.mix.recallSafe.preamp;
    preampSafe.classList.toggle('is-active', safeOn);
    preampSafe.setAttribute('aria-pressed', String(safeOn));
    safeText.textContent = safeOn ? 'Recalls keep Gain, Trim, Pad and Pol.' : 'Recalls set the Preamp too.';
    const changed = ctrl.differs(state);
    const key = JSON.stringify([scenes.map((s) => [s.id, s.name, s.savedAt]), selectedId, ctrl.list.currentId, renaming, changed]);
    if (key === lastKey) return;
    lastKey = key;
    list.innerHTML = '';
    empty.hidden = scenes.length > 0;
    hint.hidden = scenes.length === 0;
    const nextId = ctrl.list.next?.id ?? null;
    scenes.forEach((s, i) => {
      const row = el('div', 'scene-row', list);
      row.setAttribute('role', 'option');
      row.dataset['id'] = s.id;
      row.dataset['testid'] = 'scene-row';
      const isSel = s.id === selectedId;
      const isCur = s.id === ctrl.list.currentId;
      row.classList.toggle('is-selected', isSel);
      row.classList.toggle('is-current', isCur);
      row.setAttribute('aria-selected', String(isSel));
      el('span', 'scene-num', row, String(i + 1));
      if (renaming === s.id) {
        const input = el('input', 'scene-rename', row);
        input.type = 'text';
        input.value = s.name;
        input.maxLength = SCENE_NAME_MAX;
        input.setAttribute('aria-label', 'Scene name');
        input.dataset['testid'] = 'scene-name-input';
        input.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') finishRename(true);
          else if (e.key === 'Escape') finishRename(false);
        });
        input.addEventListener('blur', () => finishRename(true));
      } else {
        el('span', 'scene-name', row, s.name);
      }
      const tag = isCur ? (changed ? 'Current •' : 'Current') : s.id === nextId ? 'Next' : '';
      el('span', 'scene-tag', row, tag);
      el('span', 'scene-time', row, sceneTimeText(s.savedAt));
      row.addEventListener('pointerdown', (e) => {
        if (renaming) return;
        if (e.button === 0 && s.id !== selectedId) select(s.id);
      });
      row.addEventListener('dblclick', () => {
        if (!renaming) ctrl.recall(s.id);
      });
    });
    const has = selectedId !== null;
    const idx = scenes.findIndex((s) => s.id === selectedId);
    for (const b of [recallBtn, overBtn, renameBtn, deleteBtn]) b.disabled = !has;
    upBtn.disabled = idx <= 0;
    downBtn.disabled = idx < 0 || idx >= scenes.length - 1;
    const selRow = list.querySelector<HTMLElement>('.scene-row.is-selected');
    selRow?.scrollIntoView({ block: 'nearest' });
  }

  // Up / Down move the selection, Enter recalls. Stopped here so the rotary's
  // document-level arrow handler does not nudge a value at the same time.
  list.addEventListener('keydown', (e) => {
    if (renaming) return;
    const scenes = ctrl.list.scenes;
    const idx = scenes.findIndex((s) => s.id === selectedId);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const j = e.key === 'ArrowDown' ? Math.min(scenes.length - 1, idx + 1) : Math.max(0, idx - 1);
      const s = scenes[j];
      if (s) select(s.id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (selectedId) ctrl.recall(selectedId);
    } else if (e.key === 'F2') {
      e.preventDefault();
      if (selectedId) startRename(selectedId);
    }
  });

  const unsub = ctrl.list.subscribe(render);
  render();
  return {
    el: root,
    update: () => render(),
    focus: () => list.focus(),
    destroy() {
      unsub();
      root.remove();
    },
  };
}
