// Small JSON key-value store on localStorage. Every access is guarded: private
// windows, blocked storage and full quota must never break the app.
export const PREFIX = 'mixbench.';

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/** Returns false when the value could not be stored (blocked or full). */
export function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* storage unavailable */
  }
}

/** Storage keys used across the app, in one place to avoid clashes. */
export const KEYS = {
  mix: 'mix.v1',
  scenes: 'scenes.v1',
  libraries: 'libraries.v1',
} as const;
