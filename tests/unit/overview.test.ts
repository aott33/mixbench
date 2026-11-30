import { describe, expect, it } from 'vitest';
import { defaultAppState } from '../../src/state/model';
import { BANK_SIZE, bankOf, bankSlots, defaultLayers, firstInBank } from '../../src/state/layers';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { bankKeys, fmtGain, fmtHpf, OVERVIEW_ROWS, overviewModel } from '../../src/ui/screen/overview-model';

describe('banks of 8 strips', () => {
  const layers = defaultLayers(48);
  it('finds the bank that holds the selected channel on the shown layer', () => {
    expect(bankOf(layers, 0, 0)).toEqual({ layer: 0, bank: 0 });
    expect(bankOf(layers, 0, 7)).toEqual({ layer: 0, bank: 0 });
    expect(bankOf(layers, 0, 8)).toEqual({ layer: 0, bank: 1 });
    expect(bankOf(layers, 0, 23)).toEqual({ layer: 0, bank: 2 });
    expect(bankOf(layers, 1, 24)).toEqual({ layer: 1, bank: 0 });
    expect(bankOf(layers, 1, 40)).toEqual({ layer: 1, bank: 2 });
  });
  it('falls back to the layer that holds the channel, then to the first bank of the shown layer', () => {
    expect(bankOf(layers, 0, 30)).toEqual({ layer: 1, bank: 0 });
    expect(bankOf(layers, 3, 15)).toEqual({ layer: 0, bank: 1 });
    const sparse = defaultLayers(48);
    sparse[0]![2] = null; // channel 3 is on no layer
    expect(bankOf(sparse, 2, 2)).toEqual({ layer: 2, bank: 0 });
  });
  it('lists the 8 slots of a bank and its first assigned channel', () => {
    expect(bankSlots(layers, { layer: 1, bank: 1 })).toEqual([32, 33, 34, 35, 36, 37, 38, 39]);
    expect(bankSlots(layers, { layer: 4, bank: 0 })).toEqual(Array(BANK_SIZE).fill(null));
    expect(firstInBank(layers, { layer: 4, bank: 0 })).toBeNull();
    const l = defaultLayers(48);
    l[0]![8] = null;
    expect(firstInBank(l, { layer: 0, bank: 1 })).toBe(9);
  });
});

describe('overview column model', () => {
  it('has the rows in signal order with the page each opens', () => {
    expect(OVERVIEW_ROWS.map((r) => [r.id, r.tab])).toEqual([
      ['gain', 'preamp'],
      ['hpf', 'hpf'],
      ['gate', 'gate'],
      ['peq', 'peq'],
      ['comp', 'comp'],
    ]);
  });
  it("shows the 8 channels of the selected channel's bank", () => {
    const st = defaultAppState();
    applyPreset(st, WORSHIP_24);
    st.ui.selected = 15;
    const m = overviewModel(st);
    expect(m.ref).toEqual({ layer: 0, bank: 1 });
    expect(m.layerLabel).toBe('Layer A');
    expect(m.columns.map((c) => c.channel)).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
    expect(m.columns.map((c) => c.num)).toEqual(['9', '10', '11', '12', '13', '14', '15', '16']);
    expect(m.columns.filter((c) => c.selected).map((c) => c.channel)).toEqual([15]);
    expect(m.columns[7]!.name).toBe(st.mix.channels[15]!.name);
    expect(m.columns[7]!.color).toBe(st.mix.channels[15]!.color);
  });
  it("carries each block's In state and short values; no source means dim", () => {
    const st = defaultAppState();
    const c = st.mix.channels[2]!;
    c.source = 'pink';
    c.preamp.gainDb = 32;
    c.preamp.pad = true;
    c.hpf = { on: true, freq: 100, slope: 18 };
    c.gate.on = true;
    c.comp.on = true;
    c.peq.on = false;
    const m = overviewModel(st);
    expect(m.columns[2]).toMatchObject({
      channel: 2,
      live: true,
      gain: '+32',
      pad: true,
      hpfOn: true,
      hpf: '100Hz',
      gateOn: true,
      peqOn: false,
      compOn: true,
    });
    expect(m.columns[3]!.live).toBe(false);
  });
  it('marks empty strips with no channel', () => {
    const st = defaultAppState();
    st.mix.layers[0]![4] = null;
    const col = overviewModel(st).columns[4]!;
    expect(col.channel).toBeNull();
    expect(col.live).toBe(false);
    expect(col.name).toBe('');
  });
  it('labels the bank keys by channel range and marks empty banks', () => {
    const st = defaultAppState();
    expect(bankKeys(st, 0)).toEqual([
      { bank: 0, label: '1-8', empty: false },
      { bank: 1, label: '9-16', empty: false },
      { bank: 2, label: '17-24', empty: false },
    ]);
    expect(bankKeys(st, 1)[0]!.label).toBe('25-32');
    expect(bankKeys(st, 2).every((k) => k.empty)).toBe(true);
  });
  it('formats gain and HPF to fit a column', () => {
    expect(fmtGain(0)).toBe('0');
    expect(fmtGain(10)).toBe('+10');
    expect(fmtGain(10.5)).toBe('+10.5');
    expect(fmtHpf(80)).toBe('80Hz');
    expect(fmtHpf(80.4)).toBe('80Hz');
    expect(fmtHpf(999.7)).toBe('1k');
    expect(fmtHpf(1250)).toBe('1.25k');
    expect(fmtHpf(2000)).toBe('2k');
  });
});
