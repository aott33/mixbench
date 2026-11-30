// Scenes: whole-desk snapshots in an ordered list with a current pointer. Pure list ops and file format; SceneList adds persistence.
import { defaultAppState, type AppState, type MixState } from './model';
import { exportMix, importMix, MIX_FILE_APP, type MixFile } from './serialize';
import { diffPaths } from './store';
import { KEYS, readJson, writeJson } from './storage';

export const MAX_SCENES = 50;
export const SCENE_NAME_MAX = 32;
export const SCENES_FILE_KIND = 'scenes';
export const SCENES_FILE_VERSION = 1;

export interface Scene {
  id: string;
  name: string;
  savedAt: string; // ISO 8601
  mix: MixFile;
}

export interface ScenesFile {
  app: typeof MIX_FILE_APP;
  kind: typeof SCENES_FILE_KIND;
  version: number;
  savedAt: string;
  scenes: Scene[];
}

/** What is kept in storage. */
export interface ScenesDoc {
  version: number;
  scenes: Scene[];
  currentId: string | null;
}

export function newSceneId(now: () => number = Date.now): string {
  return `${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Trim and cap a name; empty falls back to `fallback`. */
export function cleanSceneName(name: string, fallback: string): string {
  const t = name.trim().slice(0, SCENE_NAME_MAX).trim();
  return t || fallback;
}

/** "Scene N" where N is the first number not already used by that pattern. */
export function defaultSceneName(scenes: readonly Scene[]): string {
  const taken = new Set(scenes.map((s) => s.name));
  let n = scenes.length + 1;
  while (taken.has(`Scene ${n}`)) n++;
  return `Scene ${n}`;
}

export function findScene(scenes: readonly Scene[], id: string | null): Scene | undefined {
  return id === null ? undefined : scenes.find((s) => s.id === id);
}

/** The scene after `currentId`; the first one when there is no current. */
export function nextScene(scenes: readonly Scene[], currentId: string | null): Scene | undefined {
  if (scenes.length === 0) return undefined;
  const i = currentId === null ? -1 : scenes.findIndex((s) => s.id === currentId);
  return i < 0 ? scenes[0] : scenes[i + 1];
}

/** Append a scene; null when the list is full. */
export function addScene(scenes: readonly Scene[], mix: MixFile, name?: string, now: () => Date = () => new Date()): Scene | null {
  if (scenes.length >= MAX_SCENES) return null;
  return { id: newSceneId(() => now().getTime()), name: cleanSceneName(name ?? '', defaultSceneName(scenes)), savedAt: now().toISOString(), mix };
}

export function overwriteScene(scenes: readonly Scene[], id: string, mix: MixFile, now: () => Date = () => new Date()): Scene[] {
  return scenes.map((s) => (s.id === id ? { ...s, mix, savedAt: now().toISOString() } : s));
}

export function renameScene(scenes: readonly Scene[], id: string, name: string): Scene[] {
  return scenes.map((s) => (s.id === id ? { ...s, name: cleanSceneName(name, s.name) } : s));
}

export function deleteScene(scenes: readonly Scene[], id: string): Scene[] {
  return scenes.filter((s) => s.id !== id);
}

/** Move a scene one step; unchanged at the ends. */
export function moveScene(scenes: readonly Scene[], id: string, dir: 1 | -1): Scene[] {
  const i = scenes.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= scenes.length) return [...scenes];
  const out = [...scenes];
  const a = out[i]!;
  out[i] = out[j]!;
  out[j] = a;
  return out;
}

/**
 * The mix a recall leaves on the desk: the scene's mix with the desk's recall
 * safes kept (the safes themselves are never recalled). With the Preamp safe on,
 * every channel keeps its Gain, Trim, Pad and Pol.
 */
export function recallMix(desk: Readonly<MixState>, scene: Readonly<MixState>): MixState {
  const out = structuredClone(scene) as MixState;
  out.recallSafe = { ...desk.recallSafe };
  if (desk.recallSafe.preamp) {
    out.channels.forEach((c, i) => {
      const keep = desk.channels[i];
      if (keep) c.preamp = { ...keep.preamp };
    });
  }
  return out;
}

/**
 * True when the desk differs from the scene. PAFL keys and the recall safes are
 * not recalled, so they are ignored; so is the Preamp while its safe is on.
 */
export function sceneDiffers(state: Readonly<AppState>, scene: Scene): boolean {
  const now = exportMix(state).mix;
  const then = scene.mix.mix;
  const safePreamp = state.mix.recallSafe.preamp;
  const strip = (m: MixFile['mix']): MixFile['mix'] => {
    const { recallSafe: _safe, ...rest } = m;
    return {
      ...rest,
      channels: m.channels.map((c) => ({ ...c, pafl: false, ...(safePreamp ? { preamp: { gainDb: 0, trimDb: 0, pad: false, polarity: false } } : {}) })),
    };
  };
  return diffPaths(strip(now), strip(then)).length > 0;
}

// ---- Files ------------------------------------------------------------------

export function exportScenes(scenes: readonly Scene[], now: () => Date = () => new Date()): ScenesFile {
  return { app: MIX_FILE_APP, kind: SCENES_FILE_KIND, version: SCENES_FILE_VERSION, savedAt: now().toISOString(), scenes: structuredClone(scenes) as Scene[] };
}

export function scenesFileName(date: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `mixbench-scenes-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}.json`;
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export interface ScenesImport {
  /** Valid scenes from the file, normalised, with fresh ids. */
  scenes: Scene[];
  warnings: string[];
}

/**
 * Read a scenes file. Throws when it is not a Mixbench scenes file; a scene
 * whose mix is not a mix is skipped with a warning. Each kept mix is run
 * through importMix and exported again so stored scenes are always clean.
 * `room` is how many scenes the list can still take.
 */
export function importScenes(json: unknown, room = MAX_SCENES, now: () => Date = () => new Date()): ScenesImport {
  if (!isRec(json)) throw new Error('This is not a Mixbench scenes file.');
  if (json['app'] !== MIX_FILE_APP) throw new Error('This is not a Mixbench scenes file.');
  if (json['kind'] !== SCENES_FILE_KIND) {
    const kind = typeof json['kind'] === 'string' ? json['kind'] : 'unknown';
    throw new Error(`This is a Mixbench ${kind} file, not a scenes file.`);
  }
  const warnings: string[] = [];
  const version = typeof json['version'] === 'number' ? json['version'] : 0;
  if (version > SCENES_FILE_VERSION) warnings.push(`Saved by a newer Mixbench (file version ${version}); unknown settings were ignored.`);
  const list = Array.isArray(json['scenes']) ? json['scenes'] : [];
  if (!Array.isArray(json['scenes'])) warnings.push('File has no scenes.');
  const blank = defaultAppState();
  const out: Scene[] = [];
  let skipped = 0;
  for (const raw of list) {
    if (out.length >= room) {
      warnings.push(`Only ${room} more scene${room === 1 ? '' : 's'} fit (max ${MAX_SCENES}); the rest were not imported.`);
      break;
    }
    if (!isRec(raw)) {
      skipped++;
      continue;
    }
    let mix: MixFile;
    try {
      const res = importMix(raw['mix'], blank, []);
      for (const w of res.warnings) if (!warnings.includes(w)) warnings.push(w);
      mix = exportMix(res.state, { now });
    } catch {
      skipped++;
      continue;
    }
    const savedAt = typeof raw['savedAt'] === 'string' && !Number.isNaN(Date.parse(raw['savedAt'])) ? new Date(raw['savedAt']).toISOString() : now().toISOString();
    const name = cleanSceneName(typeof raw['name'] === 'string' ? raw['name'] : '', `Scene ${out.length + 1}`);
    out.push({ id: newSceneId(() => now().getTime() + out.length), name, savedAt, mix });
  }
  if (skipped > 0) warnings.push(`${skipped} entr${skipped === 1 ? 'y was' : 'ies were'} not a scene and ${skipped === 1 ? 'was' : 'were'} skipped.`);
  return { scenes: out, warnings };
}

// ---- Stored list -----------------------------------------------------------------

/** Validate a stored document (same rules as a file, but ids are kept). */
export function readScenesDoc(raw: unknown): ScenesDoc {
  const empty: ScenesDoc = { version: SCENES_FILE_VERSION, scenes: [], currentId: null };
  if (!isRec(raw) || !Array.isArray(raw['scenes'])) return empty;
  const res = importScenes({ app: MIX_FILE_APP, kind: SCENES_FILE_KIND, version: SCENES_FILE_VERSION, scenes: raw['scenes'] });
  // Keep the stored ids so the current scene survives a reload.
  const ids = (raw['scenes'] as unknown[]).filter(isRec).map((s) => (typeof s['id'] === 'string' ? s['id'] : null));
  const seen = new Set<string>();
  const scenes = res.scenes.map((s, i) => {
    const id = ids[i];
    if (id && !seen.has(id)) {
      seen.add(id);
      return { ...s, id };
    }
    seen.add(s.id);
    return s;
  });
  const cur = typeof raw['currentId'] === 'string' && scenes.some((s) => s.id === raw['currentId']) ? raw['currentId'] : null;
  return { version: SCENES_FILE_VERSION, scenes, currentId: cur };
}

export interface SceneListOptions {
  read?: () => unknown;
  write?: (doc: ScenesDoc) => boolean;
  now?: () => Date;
}

/** The scene list with its current pointer, persisted on every change. */
export class SceneList {
  private doc: ScenesDoc;
  private readonly write: (doc: ScenesDoc) => boolean;
  private readonly now: () => Date;
  private listeners = new Set<() => void>();

  constructor(opts: SceneListOptions = {}) {
    const read = opts.read ?? (() => readJson<unknown>(KEYS.scenes, null));
    this.write = opts.write ?? ((doc) => writeJson(KEYS.scenes, doc));
    this.now = opts.now ?? (() => new Date());
    this.doc = readScenesDoc(read());
  }

  get scenes(): readonly Scene[] {
    return this.doc.scenes;
  }

  get currentId(): string | null {
    return this.doc.currentId;
  }

  get current(): Scene | undefined {
    return findScene(this.doc.scenes, this.doc.currentId);
  }

  get next(): Scene | undefined {
    return nextScene(this.doc.scenes, this.doc.currentId);
  }

  get isFull(): boolean {
    return this.doc.scenes.length >= MAX_SCENES;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Store a new scene and make it current. Null when the list is full. */
  add(mix: MixFile, name?: string): Scene | null {
    const scene = addScene(this.doc.scenes, mix, name, this.now);
    if (!scene) return null;
    this.commit({ scenes: [...this.doc.scenes, scene], currentId: scene.id });
    return scene;
  }

  overwrite(id: string, mix: MixFile): boolean {
    if (!findScene(this.doc.scenes, id)) return false;
    this.commit({ scenes: overwriteScene(this.doc.scenes, id, mix, this.now), currentId: id });
    return true;
  }

  rename(id: string, name: string): void {
    this.commit({ scenes: renameScene(this.doc.scenes, id, name) });
  }

  delete(id: string): void {
    const cur = this.doc.currentId === id ? null : this.doc.currentId;
    this.commit({ scenes: deleteScene(this.doc.scenes, id), currentId: cur });
  }

  move(id: string, dir: 1 | -1): void {
    this.commit({ scenes: moveScene(this.doc.scenes, id, dir) });
  }

  /** Mark a scene as the one the desk was set from. */
  setCurrent(id: string | null): void {
    if (id !== null && !findScene(this.doc.scenes, id)) return;
    this.commit({ currentId: id });
  }

  /** Append imported scenes (fresh ids). Returns how many fit. */
  addAll(scenes: readonly Scene[]): number {
    const room = Math.max(0, MAX_SCENES - this.doc.scenes.length);
    const take = scenes.slice(0, room);
    if (take.length > 0) this.commit({ scenes: [...this.doc.scenes, ...take] });
    return take.length;
  }

  private commit(patch: Partial<ScenesDoc>): void {
    this.doc = { ...this.doc, ...patch };
    this.write(this.doc);
    for (const l of this.listeners) l();
  }
}
