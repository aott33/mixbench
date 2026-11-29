// Single source of truth. UI calls update(); engine and UI subscribe.
//
// Undo history: every update that changes `state.mix` (channel settings, main)
// is a history step; ui and transport changes are not. Continuous gestures
// (fader drags, wheel nudges) on the same parameter(s) within COALESCE_MS are
// merged into one step, as are all updates between beginGesture()/endGesture().
// Discrete actions (toggles, resets, imports) pass `{ coalesce: false }` so they
// never merge with a neighbouring step.
import { defaultAppState, type AppState, type MixState } from './model';

export type Listener = (state: Readonly<AppState>, prev: Readonly<AppState>) => void;

export interface UpdateOptions {
  /**
   * false: this step never merges with the previous or the next one.
   * Default true: merges with the previous step when it is recent and touches
   * the same parameter path(s).
   */
  coalesce?: boolean;
  /** false: do not record a history step (engine bookkeeping, undo itself). */
  history?: boolean;
}

export interface StoreOptions {
  /** Clock for coalescing, in ms. Injected by tests. */
  now?: () => number;
  /** Max undo steps kept. */
  maxHistory?: number;
}

interface HistoryEntry {
  /** mix as it was before this step. */
  before: MixState;
  /** Changed leaf paths inside mix, e.g. "channels.3.fader". */
  paths: Set<string>;
  at: number;
  /** Set on steps that must not merge with the next one. */
  barrier: boolean;
  /** Set while a beginGesture()/endGesture() pair is open. */
  gesture: boolean;
}

export const COALESCE_MS = 400;
export const MAX_HISTORY = 100;

/** Leaf paths where `a` and `b` differ. Plain JSON data only. */
export function diffPaths(a: unknown, b: unknown, prefix = '', out: string[] = []): string[] {
  if (a === b) return out;
  if (Array.isArray(a) && Array.isArray(b)) {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) diffPaths(a[i], b[i], prefix ? `${prefix}.${i}` : String(i), out);
    return out;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
    for (const k of keys) diffPaths(ao[k], bo[k], prefix ? `${prefix}.${k}` : k, out);
    return out;
  }
  // Primitives (or type mismatch): NaN !== NaN would loop forever elsewhere, so compare via Object.is.
  if (!Object.is(a, b)) out.push(prefix || '.');
  return out;
}

function intersects<T>(a: Set<T>, b: Set<T>): boolean {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

export class Store {
  private state: AppState;
  private listeners = new Set<Listener>();
  private undoStack: HistoryEntry[] = [];
  private redoStack: MixState[] = [];
  private gestureDepth = 0;
  private readonly now: () => number;
  private readonly maxHistory: number;

  constructor(initial: AppState = defaultAppState(), opts: StoreOptions = {}) {
    this.state = initial;
    this.now = opts.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.maxHistory = opts.maxHistory ?? MAX_HISTORY;
  }

  get(): Readonly<AppState> {
    return this.state;
  }

  /**
   * Mutate a draft copy and notify. The draft is a structured clone, so
   * listeners can diff `state` vs `prev` by reference at any depth only for
   * top-level objects; compare values for fine-grained changes.
   */
  update(mutator: (draft: AppState) => void, opts: UpdateOptions = {}): void {
    const prev = this.state;
    const draft = structuredClone(prev);
    mutator(draft);
    this.state = draft;
    if (opts.history !== false) this.record(prev.mix, draft.mix, opts.coalesce !== false);
    this.emit(prev);
  }

  /** Replace the whole state (scene recall, scenario load). One history step. */
  replace(next: AppState, opts: UpdateOptions = {}): void {
    const prev = this.state;
    this.state = structuredClone(next);
    if (opts.history !== false) this.record(prev.mix, this.state.mix, false);
    this.emit(prev);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  // ---- History --------------------------------------------------------------

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Number of undo steps available. */
  get historyLength(): number {
    return this.undoStack.length;
  }

  /** Start a continuous gesture: every mix change until endGesture() is one step. */
  beginGesture(): void {
    this.gestureDepth++;
  }

  endGesture(): void {
    if (this.gestureDepth === 0) return;
    this.gestureDepth--;
    if (this.gestureDepth === 0) {
      const last = this.undoStack[this.undoStack.length - 1];
      if (last?.gesture) {
        last.gesture = false;
        last.barrier = true;
      }
    }
  }

  undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    const prev = this.state;
    this.redoStack.push(prev.mix);
    this.state = { ...prev, mix: structuredClone(entry.before) };
    this.emit(prev);
    return true;
  }

  redo(): boolean {
    const mix = this.redoStack.pop();
    if (!mix) return false;
    const prev = this.state;
    this.undoStack.push({ before: prev.mix, paths: new Set(), at: -Infinity, barrier: true, gesture: false });
    this.state = { ...prev, mix: structuredClone(mix) };
    this.emit(prev);
    return true;
  }

  clearHistory(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.gestureDepth = 0;
  }

  private record(before: MixState, after: MixState, coalesce: boolean): void {
    if (before === after) return;
    const changed = diffPaths(before, after);
    if (changed.length === 0) return;
    const paths = new Set(changed);
    const now = this.now();
    this.redoStack.length = 0;
    const last = this.undoStack[this.undoStack.length - 1];
    const inGesture = this.gestureDepth > 0;
    if (last && coalesce && !last.barrier) {
      const mergeable = inGesture ? last.gesture : now - last.at <= COALESCE_MS && intersects(last.paths, paths);
      if (mergeable) {
        for (const p of paths) last.paths.add(p);
        last.at = now;
        return;
      }
    }
    this.undoStack.push({ before, paths, at: now, barrier: !coalesce, gesture: inGesture && coalesce });
    if (this.undoStack.length > this.maxHistory) this.undoStack.splice(0, this.undoStack.length - this.maxHistory);
  }

  private emit(prev: AppState): void {
    for (const l of this.listeners) l(this.state, prev);
  }
}

export const store = new Store();
