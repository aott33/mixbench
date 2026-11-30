// User library entries: one list for all kinds, kept in localStorage and
// validated on read. Factory entries come from factory.ts and are never stored.
import { KEYS, readJson, writeJson } from '../state/storage';
import { FACTORY_ENTRIES } from './factory';
import { validateEntries } from './library';
import type { LibraryEntry, LibraryKind } from './model';

export type LibraryListener = (entries: readonly LibraryEntry[]) => void;

export class LibraryStore {
  private entries: LibraryEntry[] | null = null;
  private listeners = new Set<LibraryListener>();

  constructor(private readonly factory: readonly LibraryEntry[] = FACTORY_ENTRIES) {}

  /** User entries (loaded from storage on first use). */
  get(): readonly LibraryEntry[] {
    if (!this.entries) this.entries = validateEntries(readJson<unknown>(KEYS.libraries, []));
    return this.entries;
  }

  /** Replace the user list and save it. Returns false when storage refused the write. */
  set(next: readonly LibraryEntry[]): boolean {
    this.entries = next.filter((e) => !e.factory);
    const ok = writeJson(KEYS.libraries, this.entries);
    for (const l of this.listeners) l(this.entries);
    return ok;
  }

  factoryOf(kind: LibraryKind): LibraryEntry[] {
    return this.factory.filter((e) => e.kind === kind);
  }

  userOf(kind: LibraryKind): LibraryEntry[] {
    return this.get().filter((e) => e.kind === kind);
  }

  find(id: string): LibraryEntry | undefined {
    return this.factory.find((e) => e.id === id) ?? this.get().find((e) => e.id === id);
  }

  subscribe(l: LibraryListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export const libraryStore = new LibraryStore();
