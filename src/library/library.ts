// Channel and block libraries: store, overwrite, rename, delete, recall, and the
// JSON file format. Pure; the UI calls these through store.update().
import { defaultChannel, type AppState, type ChannelState } from '../state/model';
import { COLOR_RE, importComp, importGate, importHpf, importPeq, importPreamp, isRec, num, str } from '../state/serialize';
import {
  DEFAULT_RECALL_OPTIONS,
  LIBRARY_KINDS,
  MAX_ENTRY_NAME,
  type ChannelLibData,
  type LibDataByKind,
  type LibraryEntry,
  type LibraryKind,
  type RecallOptions,
} from './model';

export const LIBRARY_FILE_APP = 'mixbench';
export const LIBRARY_FILE_KIND = 'library';
export const LIBRARY_FILE_VERSION = 1;

export interface LibraryFile {
  app: typeof LIBRARY_FILE_APP;
  kind: typeof LIBRARY_FILE_KIND;
  version: number;
  savedAt: string;
  entries: LibraryEntry[];
}

export interface EntryOptions {
  now?: () => Date;
  id?: string;
}

export function newEntryId(): string {
  return `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Trim and cap a user-typed name; empty names fall back to `fallback`. */
export function cleanName(name: string, fallback = 'Untitled'): string {
  return str(name, fallback, MAX_ENTRY_NAME);
}

// ---- Capture ----------------------------------------------------------------

/** Snapshot the part of a channel an entry of `kind` holds (deep copy). */
export function captureData<K extends LibraryKind>(kind: K, ch: Readonly<ChannelState>): LibDataByKind[K] {
  const data = ((): LibDataByKind[LibraryKind] => {
    switch (kind) {
      case 'channel':
        return { hpf: ch.hpf, gate: ch.gate, peq: ch.peq, comp: ch.comp, pan: ch.pan, preamp: ch.preamp, name: ch.name, color: ch.color };
      case 'gate':
        return { gate: ch.gate };
      case 'peq':
        return { peq: ch.peq, hpf: ch.hpf };
      default:
        return { comp: ch.comp };
    }
  })();
  return structuredClone(data) as LibDataByKind[K];
}

export function makeEntry<K extends LibraryKind>(kind: K, name: string, ch: Readonly<ChannelState>, opts: EntryOptions = {}): LibraryEntry {
  return {
    id: opts.id ?? newEntryId(),
    kind,
    name: cleanName(name),
    savedAt: (opts.now?.() ?? new Date()).toISOString(),
    data: captureData(kind, ch),
  } as LibraryEntry;
}

// ---- Edit the user list (each returns a new array) -----------------------------

export function storeEntry<K extends LibraryKind>(
  entries: readonly LibraryEntry[],
  kind: K,
  name: string,
  ch: Readonly<ChannelState>,
  opts: EntryOptions = {},
): { entries: LibraryEntry[]; entry: LibraryEntry } {
  const entry = makeEntry(kind, name, ch, opts);
  return { entries: [...entries, entry], entry };
}

/** Replace the data of a user entry with the channel's current settings. Factory entries are left alone. */
export function overwriteEntry(entries: readonly LibraryEntry[], id: string, ch: Readonly<ChannelState>, opts: EntryOptions = {}): LibraryEntry[] {
  return entries.map((e) => {
    if (e.id !== id || e.factory) return e;
    return { ...e, savedAt: (opts.now?.() ?? new Date()).toISOString(), data: captureData(e.kind, ch) } as LibraryEntry;
  });
}

export function deleteEntry(entries: readonly LibraryEntry[], id: string): LibraryEntry[] {
  return entries.filter((e) => e.id !== id || e.factory);
}

export function renameEntry(entries: readonly LibraryEntry[], id: string, name: string): LibraryEntry[] {
  return entries.map((e) => (e.id !== id || e.factory ? e : { ...e, name: cleanName(name, e.name) }) as LibraryEntry);
}

// ---- Recall -----------------------------------------------------------------

/**
 * Write an entry onto a channel of the draft. A whole-channel entry sets HPF,
 * gate, PEQ, comp and pan; preamp, name and colour only when the option is on.
 * Block entries touch their block only (a PEQ entry also sets the HPF when it has one).
 */
export function recallEntry(draft: AppState, channel: number, entry: Readonly<LibraryEntry>, options: Readonly<RecallOptions> = DEFAULT_RECALL_OPTIONS): void {
  const c = draft.mix.channels[channel];
  if (!c) return;
  const e = structuredClone(entry) as LibraryEntry;
  switch (e.kind) {
    case 'channel': {
      const d = e.data;
      c.hpf = d.hpf;
      c.gate = d.gate;
      c.peq = d.peq;
      c.comp = d.comp;
      c.pan = d.pan;
      if (options.preamp && d.preamp) c.preamp = d.preamp;
      if (options.name && d.name) c.name = d.name;
      if (options.colour && d.color) c.color = d.color;
      break;
    }
    case 'gate':
      c.gate = e.data.gate;
      break;
    case 'peq':
      c.peq = e.data.peq;
      if (e.data.hpf) c.hpf = e.data.hpf;
      break;
    case 'comp':
      c.comp = e.data.comp;
      break;
  }
}

// ---- Validation -------------------------------------------------------------

const KIND_SET: ReadonlySet<string> = new Set(LIBRARY_KINDS);

function isoOrNow(v: unknown): string {
  if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return v;
  return new Date(0).toISOString();
}

/**
 * Repair one entry from untrusted JSON (storage or an imported file): unknown
 * kinds are dropped, numbers clamped to the app's ranges, missing fields
 * filled from the channel defaults. Returns null when it is not an entry.
 */
export function validateEntry(v: unknown): LibraryEntry | null {
  if (!isRec(v)) return null;
  const kind = v['kind'];
  if (typeof kind !== 'string' || !KIND_SET.has(kind)) return null;
  const raw = isRec(v['data']) ? v['data'] : {};
  const def = defaultChannel(0);
  const base = {
    id: str(v['id'], newEntryId(), 64),
    name: str(v['name'], 'Untitled', MAX_ENTRY_NAME),
    savedAt: isoOrNow(v['savedAt']),
  };
  switch (kind as LibraryKind) {
    case 'channel': {
      const data: ChannelLibData = {
        hpf: importHpf(raw['hpf'], def.hpf),
        gate: importGate(raw['gate'], def.gate),
        peq: importPeq(raw['peq'], def.peq),
        comp: importComp(raw['comp'], def.comp),
        pan: num(raw['pan'], 0, -1, 1),
      };
      if (raw['preamp'] !== undefined) data.preamp = importPreamp(raw['preamp'], def.preamp);
      if (typeof raw['name'] === 'string' && raw['name'].trim()) data.name = raw['name'].trim().slice(0, 32);
      if (typeof raw['color'] === 'string' && COLOR_RE.test(raw['color'].trim())) data.color = raw['color'].trim();
      return { ...base, kind: 'channel', data };
    }
    case 'gate':
      return { ...base, kind: 'gate', data: { gate: importGate(raw['gate'], def.gate) } };
    case 'peq': {
      const data: LibDataByKind['peq'] = { peq: importPeq(raw['peq'], def.peq) };
      if (raw['hpf'] !== undefined) data.hpf = importHpf(raw['hpf'], def.hpf);
      return { ...base, kind: 'peq', data };
    }
    case 'comp':
      return { ...base, kind: 'comp', data: { comp: importComp(raw['comp'], def.comp) } };
  }
}

/** Validate a stored list. Anything that is not an entry is dropped; factory flags are stripped. */
export function validateEntries(v: unknown): LibraryEntry[] {
  if (!Array.isArray(v)) return [];
  const out: LibraryEntry[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    const e = validateEntry(item);
    if (!e || seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
}

// ---- Files ------------------------------------------------------------------

export function exportLibrary(entries: readonly LibraryEntry[], opts: { kind?: LibraryKind; now?: () => Date } = {}): LibraryFile {
  const list = entries.filter((e) => !e.factory && (opts.kind === undefined || e.kind === opts.kind));
  return {
    app: LIBRARY_FILE_APP,
    kind: LIBRARY_FILE_KIND,
    version: LIBRARY_FILE_VERSION,
    savedAt: (opts.now?.() ?? new Date()).toISOString(),
    entries: structuredClone(list) as LibraryEntry[],
  };
}

/** e.g. mixbench-library-2026-11-30.json */
export function libraryFileName(date: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `mixbench-library-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}.json`;
}

export interface LibraryImportResult {
  entries: LibraryEntry[];
  added: number;
  replaced: number;
  warnings: string[];
}

/**
 * Merge a library file into the user list. Entries with a known id replace
 * the stored one; the rest are added. Throws when the file is not a Mixbench library.
 */
export function importLibrary(json: unknown, existing: readonly LibraryEntry[]): LibraryImportResult {
  if (!isRec(json)) throw new Error('This is not a Mixbench library file.');
  if (json['app'] !== LIBRARY_FILE_APP) throw new Error('This is not a Mixbench library file.');
  if (json['kind'] !== LIBRARY_FILE_KIND) {
    const kind = typeof json['kind'] === 'string' ? json['kind'] : 'unknown';
    throw new Error(`This is a Mixbench ${kind} file, not a library file.`);
  }
  const warnings: string[] = [];
  const version = typeof json['version'] === 'number' ? json['version'] : 0;
  if (version > LIBRARY_FILE_VERSION) warnings.push(`Saved by a newer Mixbench (file version ${version}); unknown settings were ignored.`);
  const raw = Array.isArray(json['entries']) ? json['entries'] : [];
  const incoming = validateEntries(raw);
  if (incoming.length < raw.length) warnings.push(`${raw.length - incoming.length} entr${raw.length - incoming.length === 1 ? 'y was' : 'ies were'} not valid and skipped.`);
  const entries = existing.filter((e) => !e.factory);
  let added = 0;
  let replaced = 0;
  for (const e of incoming) {
    const i = entries.findIndex((x) => x.id === e.id);
    if (i >= 0) {
      entries[i] = e;
      replaced++;
    } else {
      entries.push(e);
      added++;
    }
  }
  return { entries, added, replaced, warnings };
}

export function importLibraryText(text: string, existing: readonly LibraryEntry[]): LibraryImportResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Could not read this file: it is not valid JSON.');
  }
  return importLibrary(json, existing);
}
