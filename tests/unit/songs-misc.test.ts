import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheAvailable, cacheKey, sumBytes } from '../../src/songs/cache';
import { DEFAULT_PACK_URL, normaliseLink, onCatalogueChange, packSources, removePackUrl, savedPackUrls, savePackUrl } from '../../src/songs/catalogue';
import { HOW_TO_GET_SONGS_STEPS, howToGetSongsText } from '../../src/songs/howto';
import { nowLoadedText, onNowLoadedChange, setNowLoaded } from '../../src/songs/nowloaded';

describe('cache helpers', () => {
  it('cacheKey drops the fragment only', () => {
    expect(cacheKey('https://x/a.wav#t=1')).toBe('https://x/a.wav');
    expect(cacheKey('https://x/a.wav?v=2')).toBe('https://x/a.wav?v=2');
  });
  it('sumBytes ignores unknowns', () => {
    expect(sumBytes([10, null, undefined, 5, NaN, -3])).toBe(15);
  });
  it('cacheAvailable is false without Cache Storage (node, private windows)', () => {
    expect(cacheAvailable()).toBe(false);
  });
});

describe('catalogue', () => {
  let store: Record<string, string>;
  beforeEach(() => {
    store = {};
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('normalises links and refuses non-http ones', () => {
    expect(normaliseLink(' stems.example.org/pack.json ')).toBe('https://stems.example.org/pack.json');
    expect(normaliseLink('http://x/y#frag')).toBe('http://x/y');
    expect(normaliseLink('javascript:alert(1)')).toBeNull();
    expect(normaliseLink('')).toBeNull();
    expect(normaliseLink('not a url at all')).toBeNull();
    expect(normaliseLink('not a link')).toBeNull();
  });

  it('saves, dedupes, removes and notifies', () => {
    const seen: number[] = [];
    const off = onCatalogueChange(() => seen.push(1));
    expect(savePackUrl('https://a/p.json')).toBe('https://a/p.json');
    expect(savePackUrl('a/p.json')).toBe('https://a/p.json');
    savePackUrl('https://b/p.json');
    expect(savedPackUrls()).toEqual(['https://a/p.json', 'https://b/p.json']);
    expect(savePackUrl('nope:')).toBeNull();
    removePackUrl('https://a/p.json');
    expect(savedPackUrls()).toEqual(['https://b/p.json']);
    expect(seen.length).toBe(4);
    off();
    expect(packSources()).toEqual([...(DEFAULT_PACK_URL ? [DEFAULT_PACK_URL] : []), 'https://b/p.json']);
  });

  it('survives broken or blocked storage', () => {
    store['mixbench.songPacks.v1'] = '{bad';
    expect(savedPackUrls()).toEqual([]);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(savedPackUrls()).toEqual([]);
    expect(savePackUrl('https://a/p.json')).toBe('https://a/p.json');
  });
});

describe('now loaded', () => {
  it('formats the attribution line and notifies', () => {
    const seen: Array<string> = [];
    const off = onNowLoadedChange((n) => seen.push(nowLoadedText(n)));
    expect(nowLoadedText(null)).toBe('');
    setNowLoaded({ title: 'Song', artist: 'Band', licence: 'CC BY 4.0', attribution: 'x' });
    expect(nowLoadedText()).toBe('Now loaded: Song by Band (CC BY 4.0)');
    setNowLoaded(null);
    expect(nowLoadedText()).toBe('');
    expect(seen).toEqual(['Now loaded: Song by Band (CC BY 4.0)', '']);
    off();
  });
});

describe('how to get songs', () => {
  it('has three steps and mentions the zip drop, the console recorder and CORS', () => {
    expect(HOW_TO_GET_SONGS_STEPS).toHaveLength(3);
    const text = howToGetSongsText();
    expect(text).toMatch(/cambridge-mt\.com\/ms\/mtk/);
    expect(text).toMatch(/no need to unzip/i);
    expect(text).toMatch(/USB/);
    expect(text).toMatch(/CORS/);
    expect(text).toMatch(/stays on your computer/);
  });
});
