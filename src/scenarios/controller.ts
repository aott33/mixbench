// Practice scenario lifecycle in the store: start (keep the user's mix, set AppState.scenario, apply the
// visible setup), end (give the user's mix back). A scenario-less "lesson setup" (the Level 1 hot channel)
// uses the same protection. While either runs, autosave writes the user's own mix, never the practice one.
import type { AppState, MixState } from '../state/model';
import type { ScenarioState } from './types';
import { diffPaths } from '../state/store';

/** The parts of Store the controller needs (tests pass a real Store). */
export interface ScenarioStore {
  get(): Readonly<AppState>;
  update(mutator: (draft: AppState) => void, opts?: { history?: boolean; coalesce?: boolean }): void;
  subscribe(l: (state: Readonly<AppState>, prev: Readonly<AppState>) => void): () => void;
  clearHistory(): void;
}

export interface ScenarioSpec {
  state: ScenarioState;
  /** Visible faults (hot-inputs, thin-vocal): changes to the mix, applied with no undo step. */
  setup?: (mix: MixState) => void;
}

interface Session {
  kind: 'scenario' | 'lesson';
  /** The user's mix before the setup. */
  pre: MixState;
  /** Leaf paths inside mix the setup changed, with the value it set. */
  setPaths: Map<string, unknown>;
  /** Stems on the desk when it started (a new song ends a scenario). */
  stems: string;
  unsub: () => void;
}

const sessions = new WeakMap<ScenarioStore, Session>();

/** Toast text for the guarded actions (scenes, mix import, New mix, desk presets). */
export const BLOCKED_BY_SCENARIO = 'Stop the practice first.';
export const BLOCKED_BY_LESSON = 'Leave this lesson first.';

export function isScenarioRunning(state: Readonly<AppState>): boolean {
  return state.scenario !== null;
}

/** A scenario or a lesson setup holds a practice change to the mix. */
export function isProtected(store: ScenarioStore): boolean {
  return sessions.has(store);
}

/** Toast text when a guarded action must wait, or null when it may go ahead. */
export function blockedReason(store: ScenarioStore): string | null {
  const s = sessions.get(store);
  if (!s && !isScenarioRunning(store.get())) return null;
  return s?.kind === 'lesson' ? BLOCKED_BY_LESSON : BLOCKED_BY_SCENARIO;
}

/** The user's mix from before the running scenario or lesson setup, or null when none runs. */
export function preScenarioMix(store: ScenarioStore): Readonly<MixState> | null {
  return sessions.get(store)?.pre ?? null;
}

const stemKey = (mix: MixState): string =>
  mix.channels.map((c) => (c.source === 'stem' && c.stemId ? `${c.id}:${c.stemId}` : '')).filter(Boolean).join('|');

function getPath(root: unknown, path: string): unknown {
  let o = root;
  for (const k of path.split('.')) {
    if (o === null || typeof o !== 'object') return undefined;
    o = (o as Record<string, unknown>)[k];
  }
  return o;
}

function setPath(root: unknown, path: string, value: unknown): void {
  const keys = path.split('.');
  let o = root;
  for (const k of keys.slice(0, -1)) {
    if (o === null || typeof o !== 'object') return;
    o = (o as Record<string, unknown>)[k];
  }
  if (o !== null && typeof o === 'object') (o as Record<string, unknown>)[keys[keys.length - 1]!] = structuredClone(value);
}

/** Undo the setup inside `mix`, leaving any value the tech has changed since. */
function revertSetup(mix: MixState, s: Session): void {
  for (const [path, set] of s.setPaths) {
    if (Object.is(getPath(mix, path), set)) setPath(mix, path, getPath(s.pre, path));
  }
}

/**
 * The mix autosave should write now: the user's own mix while a scenario runs; during a lesson setup the
 * current mix with the setup taken out (other edits are the tech's own). The live mix otherwise.
 */
export function mixToSave(store: ScenarioStore): Readonly<MixState> {
  const st = store.get();
  const s = sessions.get(store);
  if (!s) return st.mix;
  if (s.kind === 'scenario') return s.pre;
  const mix = structuredClone(st.mix);
  revertSetup(mix, s);
  return mix;
}

/** The state autosave should write: never the scenario, never a practice mix. */
export function stateToSave(store: ScenarioStore): Readonly<AppState> {
  const st = store.get();
  const mix = mixToSave(store);
  if (mix === st.mix && st.scenario === null) return st;
  return { ...st, mix: mix as MixState, scenario: null };
}

function begin(store: ScenarioStore, kind: Session['kind'], scenario: ScenarioState | null, setup?: (mix: MixState) => void): void {
  finish(store, 'restore');
  const pre = structuredClone(store.get().mix);
  store.update(
    (d) => {
      if (kind === 'scenario') d.scenario = scenario;
      setup?.(d.mix);
    },
    { history: false },
  );
  store.clearHistory();
  const after = store.get().mix;
  const setPaths = new Map<string, unknown>();
  for (const p of diffPaths(pre, after)) setPaths.set(p, structuredClone(getPath(after, p)));
  const session: Session = { kind, pre, setPaths, stems: stemKey(after), unsub: () => {} };
  sessions.set(store, session);
  if (kind === 'scenario') {
    session.unsub = store.subscribe((st) => {
      const sc = st.scenario;
      const targetMoved = sc !== null && sc.target !== null && (st.mix.channels[sc.target]?.stemId ?? null) !== sc.stemId;
      const newSong = stemKey(st.mix) !== session.stems;
      const cleared = sc === null; // someone set scenario null directly
      if (!targetMoved && !newSong && !cleared) return;
      // Leave the store's emit loop first; then only end the session that saw the change.
      queueMicrotask(() => {
        if (sessions.get(store) === session) finish(store, 'keep');
      });
    });
  }
}

/**
 * 'restore': the user's mix comes back whole (practice edits are dropped).
 * 'keep': only the setup is taken out of the current mix (a new song or stem is on the desk and must stay).
 */
function finish(store: ScenarioStore, mode: 'restore' | 'keep'): void {
  const s = sessions.get(store);
  if (!s) {
    if (isScenarioRunning(store.get())) store.update((d) => (d.scenario = null), { history: false });
    return;
  }
  sessions.delete(store);
  s.unsub();
  store.update(
    (d) => {
      if (mode === 'restore' && s.kind === 'scenario') d.mix = structuredClone(s.pre);
      else revertSetup(d.mix, s);
      if (s.kind === 'scenario') d.scenario = null;
    },
    { history: false },
  );
  store.clearHistory();
}

/** Start a scenario: keep the user's mix, set AppState.scenario, apply the visible setup. No undo step; history is cleared. */
export function startScenario(store: ScenarioStore, spec: ScenarioSpec): void {
  begin(store, 'scenario', spec.state, spec.setup);
}

/** End the running scenario (or lesson setup): the user's mix comes back, scenario is null, history is cleared. */
export function endScenario(store: ScenarioStore): void {
  finish(store, 'restore');
}

/**
 * Lesson setup with no scenario (Level 1 "Read the meters" hot channel). Protected like a scenario, but
 * ending it only takes the setup out (the tech's other edits during the lesson stay).
 */
export function startLessonSetup(store: ScenarioStore, setup: (mix: MixState) => void): void {
  begin(store, 'lesson', null, setup);
}

/** End a lesson setup started with startLessonSetup. Leaves a running scenario alone. */
export function endLessonSetup(store: ScenarioStore): void {
  if (sessions.get(store)?.kind === 'lesson') finish(store, 'keep');
}
