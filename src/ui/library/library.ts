// Library pop-up: Factory and User entries for one kind, with Recall, Store new, Overwrite, Rename, Delete, Export and Import.
import './library.css';
import type { UiContext } from '../context';
import type { ScreenPage, ScreenTab } from '../../state/model';
import { el, key, openModal, type Modal } from '../songs/modal';
import { toast } from '../toast';
import { downloadJson } from '../surface/topbar';
import { libraryStore, type LibraryStore } from '../../library/store';
import { emitLessonEvent } from '../../course/signals';
import { DEFAULT_RECALL_OPTIONS, KIND_NAME, type LibraryEntry, type LibraryKind, type RecallOptions } from '../../library/model';
import { deleteEntry, exportLibrary, importLibraryText, libraryFileName, overwriteEntry, recallEntry, renameEntry, storeEntry } from '../../library/library';

/** Whole-channel library on the Preamp / HPF pages and the meters screen; a block's library on its page. */
export function libraryKindFor(tab: ScreenTab, screen: ScreenPage): LibraryKind {
  if (screen !== 'processing') return 'channel';
  switch (tab) {
    case 'gate':
    case 'peq':
    case 'comp':
      return tab;
    default:
      return 'channel';
  }
}

/** Optional recall items, remembered while the app is open. Off at start, as on the console. */
const recallOptions: RecallOptions = { ...DEFAULT_RECALL_OPTIONS };

/** For tests: the current recall options. */
export function currentRecallOptions(): Readonly<RecallOptions> {
  return recallOptions;
}

function dateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

let open: Modal | null = null;

/** Open the library pop-up for `kind`, acting on the selected channel. Returns the modal (tests). */
export function openLibrary(ctx: UiContext, kind: LibraryKind, lib: LibraryStore = libraryStore): Modal {
  open?.close();
  const channel = ctx.store.get().ui.selected;
  const chName = (): string => ctx.store.get().mix.channels[channel]?.name ?? `Ch ${channel + 1}`;
  const modal = openModal({ title: `Library: ${KIND_NAME[kind]}`, className: 'lib-modal', testid: 'library' });
  open = modal;
  modal.onClose(() => {
    if (open === modal) open = null;
    unsub();
  });
  const { body, foot } = modal;

  const target = el('div', 'lib-target');
  target.dataset['testid'] = 'lib-target';
  target.textContent = `Ch ${channel + 1} ${chName()}`;
  body.appendChild(target);

  // ---- Recall options (whole channel only) ----
  if (kind === 'channel') {
    const row = el('div', 'lib-opts');
    row.appendChild(el('span', 'lib-opts-label', 'Recall also'));
    const opt = (label: string, k: keyof RecallOptions): void => {
      const b = el('button', 'tg lib-opt', label);
      b.type = 'button';
      b.dataset['testid'] = `lib-opt-${k}`;
      const paint = (): void => {
        b.classList.toggle('is-on', recallOptions[k]);
        b.setAttribute('aria-pressed', String(recallOptions[k]));
      };
      b.addEventListener('click', () => {
        recallOptions[k] = !recallOptions[k];
        paint();
      });
      paint();
      row.appendChild(b);
    };
    opt('Preamp', 'preamp');
    opt('Name', 'name');
    opt('Colour', 'colour');
    body.appendChild(row);
  }

  // ---- Lists ----
  const lists = el('div', 'lib-lists');
  body.appendChild(lists);
  let selectedId: string | null = null;
  const section = (title: string, testid: string): { list: HTMLElement; empty: HTMLElement } => {
    const s = el('div', 'lib-section');
    s.appendChild(el('h3', undefined, title));
    const list = el('div', 'lib-list');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', `${title} entries`);
    list.dataset['testid'] = testid;
    const empty = el('div', 'lib-empty');
    empty.hidden = true;
    s.append(list, empty);
    lists.appendChild(s);
    return { list, empty };
  };
  const factory = section('Factory', 'lib-factory');
  const user = section('User', 'lib-user');
  user.empty.textContent = 'Nothing stored yet. Store new saves this channel.';
  factory.empty.textContent = 'No factory entries.';

  const renderList = (host: { list: HTMLElement; empty: HTMLElement }, entries: readonly LibraryEntry[]): void => {
    host.list.replaceChildren();
    host.empty.hidden = entries.length > 0;
    for (const e of entries) {
      const item = el('button', 'lib-item');
      item.type = 'button';
      item.setAttribute('role', 'option');
      item.dataset['id'] = e.id;
      item.append(el('span', 'lib-item-name', e.name), el('span', 'lib-item-date', e.factory ? '' : dateLabel(e.savedAt)));
      item.addEventListener('click', () => select(e.id));
      item.addEventListener('dblclick', () => {
        select(e.id);
        doRecall();
      });
      host.list.appendChild(item);
    }
  };

  // ---- Inline prompt (name for Store new / Rename, confirm for Delete) ----
  type PromptMode = 'store' | 'rename' | 'delete' | null;
  let mode: PromptMode = null;
  // A form, so Enter in the name field submits: the modal stops keydown events
  // from reaching controls inside it (its shortcut guard), but not the default action.
  const prompt = el('form', 'lib-prompt');
  prompt.hidden = true;
  prompt.addEventListener('submit', (e) => {
    e.preventDefault();
    confirmPrompt();
  });
  const promptLabel = el('label', 'lib-prompt-label');
  promptLabel.htmlFor = 'lib-name';
  const input = el('input', 'lib-name');
  input.id = 'lib-name';
  input.type = 'text';
  input.maxLength = 32;
  input.dataset['testid'] = 'lib-name';
  input.setAttribute('aria-label', 'Entry name');
  const okKey = key('Save', { accent: true, testid: 'lib-ok' });
  okKey.type = 'submit';
  const cancelKey = key('Cancel', { testid: 'lib-cancel', onClick: () => showPrompt(null) });
  prompt.append(promptLabel, input, okKey, cancelKey);
  body.appendChild(prompt);

  const showPrompt = (next: PromptMode): void => {
    mode = next;
    prompt.hidden = next === null;
    keys.hidden = next !== null;
    if (next === null) return;
    const sel = selectedId ? lib.find(selectedId) : undefined;
    input.hidden = next === 'delete';
    okKey.textContent = next === 'delete' ? 'Delete' : 'Save';
    okKey.classList.toggle('songs-key-danger', next === 'delete');
    okKey.classList.toggle('songs-key-accent', next !== 'delete');
    okKey.classList.toggle('cbtn-accent', next !== 'delete');
    okKey.classList.toggle('cbtn-plain', next === 'delete');
    if (next === 'store') {
      promptLabel.textContent = 'Name';
      input.value = chName();
    } else if (next === 'rename') {
      promptLabel.textContent = 'Rename';
      input.value = sel?.name ?? '';
    } else {
      promptLabel.textContent = `Delete ${sel?.name ?? ''}?`;
    }
    if (next === 'delete') okKey.focus();
    else {
      input.focus();
      input.select();
    }
  };

  const confirmPrompt = (): void => {
    const ch = ctx.store.get().mix.channels[channel];
    if (!ch) return;
    const entries = lib.get();
    if (mode === 'store') {
      const r = storeEntry(entries, kind, input.value, ch);
      save(r.entries);
      selectedId = r.entry.id;
      emitLessonEvent({ type: 'lib-store', kind, entryId: r.entry.id, ch: channel });
      toast(`Stored ${r.entry.name}`, { variant: 'success' });
    } else if (mode === 'rename' && selectedId) {
      save(renameEntry(entries, selectedId, input.value));
    } else if (mode === 'delete' && selectedId) {
      const name = lib.find(selectedId)?.name ?? '';
      save(deleteEntry(entries, selectedId));
      selectedId = null;
      toast(`Deleted ${name}`);
    }
    showPrompt(null);
    render();
  };

  const save = (entries: readonly LibraryEntry[]): void => {
    if (!lib.set(entries)) toast('Could not save the library: browser storage is blocked or full.', { variant: 'error' });
  };

  // ---- Keys ----
  const keys = el('div', 'lib-keys');
  const recallKey = key('Recall', { accent: true, testid: 'lib-recall', onClick: () => doRecall() });
  const storeKey = key('Store new', { testid: 'lib-store', onClick: () => showPrompt('store') });
  const overwriteKey = key('Overwrite', {
    testid: 'lib-overwrite',
    onClick: () => {
      const ch = ctx.store.get().mix.channels[channel];
      const sel = selectedId ? lib.find(selectedId) : undefined;
      if (!ch || !sel || sel.factory) return;
      save(overwriteEntry(lib.get(), sel.id, ch));
      emitLessonEvent({ type: 'lib-store', kind, entryId: sel.id, ch: channel });
      toast(`Overwrote ${sel.name} with ${chName()}`, { variant: 'success' });
      render();
    },
  });
  const renameKey = key('Rename', { testid: 'lib-rename', onClick: () => showPrompt('rename') });
  const deleteKey = key('Delete', { testid: 'lib-delete', onClick: () => showPrompt('delete') });
  keys.append(recallKey, storeKey, overwriteKey, renameKey, deleteKey);
  body.appendChild(keys);

  const doRecall = (): void => {
    const entry = selectedId ? lib.find(selectedId) : undefined;
    if (!entry || entry.kind !== kind) return;
    const opts = { ...recallOptions };
    ctx.store.update((d) => recallEntry(d, channel, entry, opts), { coalesce: false });
    emitLessonEvent({ type: 'lib-recall', kind, entryId: entry.id, ch: channel, factory: !!entry.factory });
    toast(`Recalled ${entry.name} to ${chName()}`, { variant: 'success' });
    modal.close();
  };

  // ---- Footer: Export / Import ----
  const note = el('div', 'songs-foot-note');
  note.dataset['testid'] = 'lib-count';
  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileInput.hidden = true;
  fileInput.dataset['testid'] = 'lib-import-file';
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    try {
      const r = importLibraryText(await f.text(), lib.get());
      save(r.entries);
      const n = r.added + r.replaced;
      toast(`Imported ${n} entr${n === 1 ? 'y' : 'ies'} from ${f.name}`, { variant: 'success' });
      for (const w of r.warnings) toast(w);
      render();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not import this file.', { variant: 'error' });
    }
  });
  const exportKey = key('Export', {
    testid: 'lib-export',
    onClick: () => {
      const name = libraryFileName();
      downloadJson(name, exportLibrary(lib.get()));
      emitLessonEvent({ type: 'lib-export', entryIds: lib.get().map((e) => e.id) });
      toast(`Exported ${name}`, { variant: 'success' });
    },
  });
  const importKey = key('Import', { testid: 'lib-import', onClick: () => fileInput.click() });
  foot.append(note, fileInput, exportKey, importKey);

  // ---- Render ----
  const select = (id: string | null): void => {
    selectedId = id;
    render();
  };
  const render = (): void => {
    const f = lib.factoryOf(kind);
    const u = lib.userOf(kind);
    if (selectedId && !f.some((e) => e.id === selectedId) && !u.some((e) => e.id === selectedId)) selectedId = null;
    renderList(factory, f);
    renderList(user, u);
    for (const item of lists.querySelectorAll<HTMLElement>('.lib-item')) {
      const on = item.dataset['id'] === selectedId;
      item.classList.toggle('is-selected', on);
      item.setAttribute('aria-selected', String(on));
    }
    const sel = selectedId ? lib.find(selectedId) : undefined;
    const userSel = !!sel && !sel.factory;
    recallKey.disabled = !sel;
    overwriteKey.disabled = !userSel;
    renameKey.disabled = !userSel;
    deleteKey.disabled = !userSel;
    exportKey.disabled = lib.get().length === 0;
    const total = lib.get().length;
    note.textContent = `${u.length} user ${u.length === 1 ? 'entry' : 'entries'} here, ${total} in all`;
  };
  const unsub = lib.subscribe(() => render());
  render();
  return modal;
}

/** Small "Lib" key for a block head or side column; opens that block's library. */
export function addLibraryKey(host: HTMLElement, ctx: UiContext, kind: LibraryKind): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'blk-reset blk-lib';
  btn.textContent = 'Lib';
  btn.setAttribute('aria-label', `${KIND_NAME[kind]} library`);
  btn.dataset['testid'] = `lib-${kind}`;
  btn.addEventListener('click', () => openLibrary(ctx, kind));
  host.appendChild(btn);
  return btn;
}
