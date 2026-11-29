// Strip meter style (bars / desk LEDs): parsing, per-viewer persistence and the
// signal-LED colour rule. Pure apart from the storage helpers, which take the
// storage object so they can be unit-tested without a DOM.
import { STRIP_METERS, type StripMeters } from '../state/model';
import { toMeter, ZONE_RED, ZONE_YELLOW } from './meterscale';
import { signalLit } from './widgets/meter';

export { STRIP_METERS };

export const STRIP_METERS_KEY = 'mixbench.stripMeters';

export const STRIP_METERS_LABEL: Record<StripMeters, string> = {
  bars: 'Bars',
  desk: 'Desk',
};

export function isStripMeters(v: unknown): v is StripMeters {
  return typeof v === 'string' && (STRIP_METERS as readonly string[]).includes(v);
}

export function otherStripMeters(m: StripMeters): StripMeters {
  return m === 'bars' ? 'desk' : 'bars';
}

/**
 * Signal LED colour for an input level (dBFS), in console zones: off below the
 * signal threshold, green below 0 on the meter, yellow 0..+12, red above.
 */
export type SigZone = 'off' | 'green' | 'yellow' | 'red';
export function sigZone(dbfs: number): SigZone {
  if (!signalLit(dbfs)) return 'off';
  const m = toMeter(dbfs);
  if (m > ZONE_RED) return 'red';
  if (m > ZONE_YELLOW) return 'yellow';
  return 'green';
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // access can throw in private windows / blocked site data
  }
}

export function loadStripMeters(storage: StorageLike | null = defaultStorage()): StripMeters | null {
  try {
    const v = storage?.getItem(STRIP_METERS_KEY);
    return isStripMeters(v) ? v : null;
  } catch {
    return null;
  }
}

export function saveStripMeters(m: StripMeters, storage: StorageLike | null = defaultStorage()): boolean {
  try {
    storage?.setItem(STRIP_METERS_KEY, m);
    return !!storage;
  } catch {
    return false;
  }
}
