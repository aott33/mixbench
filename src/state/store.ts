// Single source of truth. UI calls update(); engine and UI subscribe.
import { defaultAppState, type AppState } from './model';

export type Listener = (state: Readonly<AppState>, prev: Readonly<AppState>) => void;

export class Store {
  private state: AppState;
  private listeners = new Set<Listener>();

  constructor(initial: AppState = defaultAppState()) {
    this.state = initial;
  }

  get(): Readonly<AppState> {
    return this.state;
  }

  /**
   * Mutate a draft copy and notify. The draft is a structured clone, so
   * listeners can diff `state` vs `prev` by reference at any depth only for
   * top-level objects; compare values for fine-grained changes.
   */
  update(mutator: (draft: AppState) => void): void {
    const prev = this.state;
    const draft = structuredClone(prev);
    mutator(draft);
    this.state = draft;
    for (const l of this.listeners) l(this.state, prev);
  }

  /** Replace the whole state (scene recall, scenario load). */
  replace(next: AppState): void {
    const prev = this.state;
    this.state = structuredClone(next);
    for (const l of this.listeners) l(this.state, prev);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export const store = new Store();
