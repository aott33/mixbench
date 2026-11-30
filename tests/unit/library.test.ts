import { beforeEach, describe, expect, it } from 'vitest';
import { FACTORY_ENTRIES } from '../../src/library/factory';
import {
  captureData,
  cleanName,
  deleteEntry,
  exportLibrary,
  importLibrary,
  importLibraryText,
  libraryFileName,
  overwriteEntry,
  recallEntry,
  renameEntry,
  storeEntry,
  validateEntries,
  validateEntry,
} from '../../src/library/library';
import type { ChannelEntry, LibraryEntry, PeqEntry } from '../../src/library/model';
import { LibraryStore } from '../../src/library/store';
import { Store } from '../../src/state/store';
import { defaultAppState, defaultChannel, type ChannelState } from '../../src/state/model';
import { BAND_Q_MAX, BAND_Q_MIN } from '../../src/audio/dsp/math';

const NOW = () => new Date('2026-11-30T10:00:00.000Z');

function dialledIn(id: number): ChannelState {
  const ch = defaultChannel(id);
  ch.name = 'LeadVox';
  ch.color = '#123456';
  ch.source = 'stem';
  ch.stemId = 'vox.wav';
  ch.fader = 0.6;
  ch.preamp = { gainDb: 32, trimDb: -3, pad: true, polarity: true };
  ch.hpf = { on: true, freq: 110, slope: 24 };
  ch.gate = { on: true, thresholdDb: -30, depthDb: 20, attackMs: 1, holdMs: 200, releaseMs: 300, scHpfOn: true, scHpfFreq: 250, scLpfOn: true, scLpfFreq: 6000 };
  ch.peq.bands[1] = { freq: 250, gainDb: -4, q: 2, type: 'bell' };
  ch.comp = { on: true, thresholdDb: -10, ratio: 4, attackMs: 5, releaseMs: 120, makeupDb: 3, knee: 'hard', detector: 'rms', scHpfOn: true, scHpfFreq: 150, mix: 60 };
  ch.pan = -0.4;
  return ch;
}

describe('store / overwrite / rename / delete', () => {
  it('stores a channel entry with the whole chain plus preamp, name and colour', () => {
    const { entries, entry } = storeEntry([], 'channel', '  My vocal  ', dialledIn(3), { now: NOW, id: 'e1' });
    expect(entries).toHaveLength(1);
    expect(entry.id).toBe('e1');
    expect(entry.kind).toBe('channel');
    expect(entry.name).toBe('My vocal');
    expect(entry.savedAt).toBe('2026-11-30T10:00:00.000Z');
    expect(entry.factory).toBeUndefined();
    const d = (entry as ChannelEntry).data;
    expect(Object.keys(d).sort()).toEqual(['color', 'comp', 'gate', 'hpf', 'name', 'pan', 'peq', 'preamp']);
    expect(d.preamp?.gainDb).toBe(32);
    expect(d.name).toBe('LeadVox');
    expect(d.color).toBe('#123456');
    expect(d.pan).toBe(-0.4);
  });

  it('block entries carry only their block (PEQ also carries the HPF)', () => {
    const ch = dialledIn(0);
    expect(Object.keys(captureData('gate', ch))).toEqual(['gate']);
    expect(Object.keys(captureData('comp', ch))).toEqual(['comp']);
    expect(Object.keys(captureData('peq', ch)).sort()).toEqual(['hpf', 'peq']);
  });

  it('is a deep copy', () => {
    const ch = dialledIn(0);
    const { entry } = storeEntry([], 'comp', 'c', ch);
    ch.comp.ratio = 8;
    expect((entry.data as { comp: { ratio: number } }).comp.ratio).toBe(4);
  });

  it('overwrite replaces data and date, rename changes the name, delete removes', () => {
    const { entries: a } = storeEntry([], 'comp', 'c', dialledIn(0), { now: () => new Date('2026-01-01T00:00:00Z'), id: 'c1' });
    const other = defaultChannel(1);
    other.comp.ratio = 6;
    const b = overwriteEntry(a, 'c1', other, { now: NOW });
    expect(b).not.toBe(a);
    expect((b[0]!.data as { comp: { ratio: number } }).comp.ratio).toBe(6);
    expect(b[0]!.savedAt).toBe('2026-11-30T10:00:00.000Z');
    expect(b[0]!.kind).toBe('comp');
    const c = renameEntry(b, 'c1', 'Renamed');
    expect(c[0]!.name).toBe('Renamed');
    expect(renameEntry(c, 'c1', '   ')[0]!.name).toBe('Renamed');
    expect(deleteEntry(c, 'c1')).toEqual([]);
    expect(deleteEntry(c, 'nope')).toHaveLength(1);
  });

  it('refuses to overwrite, rename or delete factory entries', () => {
    const f = FACTORY_ENTRIES[0]!;
    const list: LibraryEntry[] = [f];
    expect(overwriteEntry(list, f.id, dialledIn(0))[0]).toEqual(f);
    expect(renameEntry(list, f.id, 'x')[0]).toEqual(f);
    expect(deleteEntry(list, f.id)).toHaveLength(1);
  });

  it('cleanName trims, caps at 32 chars and falls back when empty', () => {
    expect(cleanName('  a ')).toBe('a');
    expect(cleanName('x'.repeat(50))).toHaveLength(32);
    expect(cleanName('', 'fb')).toBe('fb');
  });
});

describe('recallEntry', () => {
  const entryFrom = (): ChannelEntry => storeEntry([], 'channel', 'v', dialledIn(0), { id: 'v' }).entry as ChannelEntry;

  it('whole channel: sets HPF, gate, PEQ, comp and pan; leaves the rest alone by default', () => {
    const st = defaultAppState();
    const dst = st.mix.channels[2]!;
    dst.name = 'Keys';
    dst.preamp.gainDb = 20;
    dst.fader = 0.7;
    dst.mute = true;
    dst.source = 'pink';
    recallEntry(st, 2, entryFrom());
    expect(dst.hpf).toEqual({ on: true, freq: 110, slope: 24 });
    expect(dst.gate.thresholdDb).toBe(-30);
    expect(dst.peq.bands[1]!.gainDb).toBe(-4);
    expect(dst.comp.ratio).toBe(4);
    expect(dst.pan).toBe(-0.4);
    expect(dst.preamp).toEqual({ gainDb: 20, trimDb: 0, pad: false, polarity: false });
    expect(dst.name).toBe('Keys');
    expect(dst.color).toBe(defaultChannel(2).color);
    expect(dst.fader).toBe(0.7);
    expect(dst.mute).toBe(true);
    expect(dst.source).toBe('pink');
    expect(dst.id).toBe(2);
  });

  it('applies preamp, name and colour only when the option is on', () => {
    const st = defaultAppState();
    recallEntry(st, 1, entryFrom(), { preamp: true, name: false, colour: false });
    expect(st.mix.channels[1]!.preamp.gainDb).toBe(32);
    expect(st.mix.channels[1]!.name).toBe('Ch 2');
    recallEntry(st, 1, entryFrom(), { preamp: false, name: true, colour: true });
    expect(st.mix.channels[1]!.name).toBe('LeadVox');
    expect(st.mix.channels[1]!.color).toBe('#123456');
  });

  it('a PEQ entry changes the PEQ (and HPF when present) and leaves the comp and gate alone', () => {
    const st = defaultAppState();
    const dst = st.mix.channels[0]!;
    dst.comp.thresholdDb = -7;
    dst.gate.depthDb = 12;
    const e = storeEntry([], 'peq', 'p', dialledIn(5), { id: 'p' }).entry as PeqEntry;
    recallEntry(st, 0, e);
    expect(dst.peq.bands[1]!.freq).toBe(250);
    expect(dst.hpf.freq).toBe(110);
    expect(dst.comp.thresholdDb).toBe(-7);
    expect(dst.gate.depthDb).toBe(12);
    // Without an HPF in the entry the channel HPF stays.
    const noHpf: PeqEntry = { ...e, data: { peq: e.data.peq } };
    dst.hpf.freq = 55;
    recallEntry(st, 0, noHpf);
    expect(dst.hpf.freq).toBe(55);
  });

  it('gate and comp entries touch their block only', () => {
    const st = defaultAppState();
    const dst = st.mix.channels[0]!;
    recallEntry(st, 0, storeEntry([], 'gate', 'g', dialledIn(5)).entry);
    expect(dst.gate.thresholdDb).toBe(-30);
    expect(dst.comp.ratio).toBe(3);
    recallEntry(st, 0, storeEntry([], 'comp', 'c', dialledIn(5)).entry);
    expect(dst.comp.ratio).toBe(4);
    expect(dst.peq.bands[1]!.freq).toBe(400);
  });

  it('gate and comp entries carry the side-chain filters and Mix', () => {
    const st = defaultAppState();
    const dst = st.mix.channels[0]!;
    const src = dialledIn(5);
    recallEntry(st, 0, storeEntry([], 'gate', 'g', src).entry);
    recallEntry(st, 0, storeEntry([], 'comp', 'c', src).entry);
    expect(dst.gate).toMatchObject({ scHpfOn: true, scHpfFreq: 250, scLpfOn: true, scLpfFreq: 6000 });
    expect(dst.comp).toMatchObject({ scHpfOn: true, scHpfFreq: 150, mix: 60 });
  });

  it('old gate and comp entries without the new fields recall with them off and Mix 100 %', () => {
    const def = defaultChannel(0);
    const g = validateEntry({ id: 'g', kind: 'gate', name: 'Old', data: { gate: { on: true, thresholdDb: -20 } } });
    const c = validateEntry({ id: 'c', kind: 'comp', name: 'Old', data: { comp: { on: true, ratio: 4 } } });
    if (g?.kind !== 'gate' || c?.kind !== 'comp') throw new Error('expected gate and comp entries');
    expect(g.data.gate).toMatchObject({ scHpfOn: false, scHpfFreq: def.gate.scHpfFreq, scLpfOn: false, scLpfFreq: def.gate.scLpfFreq });
    expect(c.data.comp).toMatchObject({ scHpfOn: false, scHpfFreq: def.comp.scHpfFreq, mix: 100 });
  });

  it('is one undo step through the store, and does not alias the entry', () => {
    const store = new Store(defaultAppState(), { now: () => 0 });
    const e = entryFrom();
    store.update((d) => recallEntry(d, 0, e), { coalesce: false });
    expect(store.historyLength).toBe(1);
    expect(store.get().mix.channels[0]!.comp.ratio).toBe(4);
    store.update((d) => {
      d.mix.channels[0]!.comp.ratio = 9;
    });
    expect(e.data.comp.ratio).toBe(4);
    store.undo();
    store.undo();
    expect(store.get().mix.channels[0]!.comp.ratio).toBe(3);
  });

  it('ignores an out-of-range channel', () => {
    const st = defaultAppState();
    expect(() => recallEntry(st, 99, entryFrom())).not.toThrow();
  });
});

describe('validation', () => {
  it('drops non-entries and unknown kinds, clamps numbers and fills missing fields', () => {
    const list = validateEntries([
      null,
      5,
      { kind: 'nope', name: 'x' },
      { id: 'a', kind: 'comp', name: 'Hot', savedAt: '2026-01-01T00:00:00Z', data: { comp: { thresholdDb: 99, ratio: 'inf', attackMs: -5 } } },
      { id: 'b', kind: 'peq', data: { peq: { bands: [{ freq: 1, gainDb: 40, q: 0.01 }] } } },
      { id: 'c', kind: 'channel', factory: true, data: { pan: 7, color: 'red', name: ' Vox ', preamp: { gainDb: 70 } } },
      { id: 'a', kind: 'gate' }, // duplicate id
    ]);
    expect(list.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    const comp = (list[0]!.data as { comp: { thresholdDb: number; ratio: number; attackMs: number; releaseMs: number } }).comp;
    expect(comp.thresholdDb).toBe(18);
    expect(comp.ratio).toBe(100);
    expect(comp.attackMs).toBe(0.03);
    expect(comp.releaseMs).toBe(200);
    const p = list[1] as PeqEntry;
    expect(p.name).toBe('Untitled');
    expect(p.data.peq.bands[0]!.freq).toBe(20);
    expect(p.data.peq.bands[0]!.gainDb).toBe(15);
    expect(p.data.peq.bands[0]!.q).toBe(0.3);
    expect(p.data.peq.bands[3]!.freq).toBe(8000);
    expect(p.data.hpf).toBeUndefined();
    const c = list[2] as ChannelEntry;
    expect(c.factory).toBeUndefined();
    expect(c.data.pan).toBe(1);
    expect(c.data.color).toBeUndefined();
    expect(c.data.name).toBe('Vox');
    expect(c.data.preamp?.gainDb).toBe(60);
    expect(c.data.hpf).toEqual(defaultChannel(0).hpf);
    expect(validateEntry('x')).toBeNull();
    expect(validateEntries('x')).toEqual([]);
  });

  it('factory entries are valid as stored and within the app ranges', () => {
    for (const e of FACTORY_ENTRIES) {
      const v = validateEntry(e);
      expect(v, e.name).not.toBeNull();
      expect({ ...v!, factory: true }).toEqual(e);
      if (e.kind === 'channel' || e.kind === 'peq') {
        for (const b of e.data.peq.bands) {
          expect(b.q, `${e.name} q`).toBeGreaterThanOrEqual(BAND_Q_MIN - 1e-9);
          expect(b.q, `${e.name} q`).toBeLessThanOrEqual(BAND_Q_MAX + 1e-9);
        }
      }
    }
    const ids = FACTORY_ENTRIES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(FACTORY_ENTRIES.filter((e) => e.kind === 'channel').map((e) => e.name)).toEqual([
      'Lead vocal', 'Backing vocal', 'Kick', 'Snare', 'Bass DI', 'Acoustic guitar', 'Electric guitar', 'Keys', 'Speech',
    ]);
    expect(FACTORY_ENTRIES.filter((e) => e.kind === 'gate')).toHaveLength(2);
    expect(FACTORY_ENTRIES.filter((e) => e.kind === 'peq')).toHaveLength(3);
    expect(FACTORY_ENTRIES.filter((e) => e.kind === 'comp')).toHaveLength(4);
  });

  it('lead vocal preset: HPF 100 Hz 18 dB/oct, comp 3:1 10 ms 200 ms', () => {
    const lv = FACTORY_ENTRIES.find((e) => e.name === 'Lead vocal') as ChannelEntry;
    expect(lv.data.hpf).toEqual({ on: true, freq: 100, slope: 18 });
    expect(lv.data.comp).toMatchObject({ on: true, ratio: 3, attackMs: 10, releaseMs: 200 });
    expect(lv.data.preamp).toBeUndefined();
  });
});

describe('export / import', () => {
  it('round-trips user entries and skips factory ones', () => {
    const { entries } = storeEntry([], 'channel', 'v', dialledIn(0), { id: 'v', now: NOW });
    const file = exportLibrary([...FACTORY_ENTRIES, ...entries], { now: NOW });
    expect(file).toMatchObject({ app: 'mixbench', kind: 'library', version: 1, savedAt: '2026-11-30T10:00:00.000Z' });
    expect(file.entries).toHaveLength(1);
    const text = JSON.stringify(file);
    const r = importLibraryText(text, []);
    expect(r.entries).toEqual(entries);
    expect(r.added).toBe(1);
    expect(r.replaced).toBe(0);
    expect(r.warnings).toEqual([]);
    // Same id again replaces; a new id adds.
    const r2 = importLibrary(JSON.parse(text), [...r.entries, storeEntry([], 'comp', 'c', dialledIn(1), { id: 'c' }).entry]);
    expect(r2.entries).toHaveLength(2);
    expect(r2.replaced).toBe(1);
  });

  it('exports one kind when asked', () => {
    const a = storeEntry([], 'comp', 'c', dialledIn(0), { id: 'c' }).entries;
    const b = storeEntry(a, 'gate', 'g', dialledIn(0), { id: 'g' }).entries;
    expect(exportLibrary(b, { kind: 'gate' }).entries.map((e) => e.id)).toEqual(['g']);
  });

  it('rejects other files with a plain message', () => {
    expect(() => importLibraryText('nope', [])).toThrow(/valid JSON/);
    expect(() => importLibrary({ app: 'other' }, [])).toThrow(/not a Mixbench library/);
    expect(() => importLibrary({ app: 'mixbench', kind: 'mix' }, [])).toThrow(/mix file, not a library/);
    const r = importLibrary({ app: 'mixbench', kind: 'library', version: 9, entries: [1, { kind: 'comp', id: 'x' }] }, []);
    expect(r.entries).toHaveLength(1);
    expect(r.warnings).toHaveLength(2);
  });

  it('names the file by date', () => {
    expect(libraryFileName(new Date(2026, 10, 30))).toBe('mixbench-library-2026-11-30.json');
  });
});

describe('LibraryStore', () => {
  let mem: Map<string, string>;
  beforeEach(() => {
    mem = new Map();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
  });

  it('persists under mixbench.libraries.v1, validates on read and notifies', () => {
    const s = new LibraryStore();
    expect(s.get()).toEqual([]);
    const seen: number[] = [];
    s.subscribe((e) => seen.push(e.length));
    const { entries } = storeEntry([], 'comp', 'c', dialledIn(0), { id: 'c' });
    expect(s.set([...FACTORY_ENTRIES.slice(0, 1), ...entries])).toBe(true);
    expect(seen).toEqual([1]);
    expect(JSON.parse(mem.get('mixbench.libraries.v1')!)).toHaveLength(1);
    const s2 = new LibraryStore();
    expect(s2.userOf('comp').map((e) => e.id)).toEqual(['c']);
    expect(s2.userOf('gate')).toEqual([]);
    expect(s2.factoryOf('gate').map((e) => e.name)).toEqual(['Tom', 'Kick tight']);
    expect(s2.find('c')?.name).toBe('c');
    expect(s2.find(FACTORY_ENTRIES[0]!.id)?.factory).toBe(true);
    mem.set('mixbench.libraries.v1', '{"bad": true}');
    expect(new LibraryStore().get()).toEqual([]);
  });
});
