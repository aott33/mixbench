import { beforeEach, describe, expect, it } from 'vitest';
import { readJson, removeKey, writeJson } from '../../src/state/storage';

describe('storage', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
  });
  it('round-trips JSON under a prefix and falls back when missing', () => {
    expect(readJson('x', 5)).toBe(5);
    expect(writeJson('x', { a: 1 })).toBe(true);
    expect(readJson('x', null)).toEqual({ a: 1 });
    removeKey('x');
    expect(readJson('x', 0)).toBe(0);
  });
  it('never throws when storage is blocked', () => {
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('full'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(readJson('x', 1)).toBe(1);
    expect(writeJson('x', 2)).toBe(false);
    expect(() => removeKey('x')).not.toThrow();
  });
});
