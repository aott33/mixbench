// Processing overview: pure column model for the 8 strips of the selected channel's bank. No DOM.
import type { AppState, ChannelState, ScreenTab } from '../../state/model';
import { BANK_SIZE, BANKS_PER_LAYER, bankOf, bankSlots, layerName, layerRangeLabel, type BankRef } from '../../state/layers';
import { fmtDbSigned } from './params';

/** A row of the overview, top to bottom in signal order, and the page a touch opens. */
export interface OverviewRow {
  id: 'gain' | 'hpf' | 'gate' | 'peq' | 'comp';
  label: string;
  tab: ScreenTab;
}

export const OVERVIEW_ROWS: readonly OverviewRow[] = [
  { id: 'gain', label: 'Gain', tab: 'preamp' },
  { id: 'hpf', label: 'HPF', tab: 'hpf' },
  { id: 'gate', label: 'Gate', tab: 'gate' },
  { id: 'peq', label: 'PEQ', tab: 'peq' },
  { id: 'comp', label: 'Comp', tab: 'comp' },
];

export interface OverviewColumn {
  /** Strip slot within the bank, 0..7. */
  slot: number;
  /** Channel id, or null for an empty strip. */
  channel: number | null;
  /** Channel number as on the strip ("16"), empty for an empty strip. */
  num: string;
  name: string;
  color: string;
  /** Has a source (stem or test signal); columns without one are dim. */
  live: boolean;
  selected: boolean;
  gain: string;
  pad: boolean;
  hpfOn: boolean;
  hpf: string;
  gateOn: boolean;
  peqOn: boolean;
  compOn: boolean;
}

export interface OverviewModel {
  ref: BankRef;
  /** "Layer A". */
  layerLabel: string;
  columns: OverviewColumn[];
}

/** Gain in dB: whole dB without a decimal ("+10"), half steps with one ("+10.5"). The unit is drawn beside it. */
export function fmtGain(db: number): string {
  return fmtDbSigned(db, Number.isInteger(db) ? 0 : 1);
}

/** HPF cutoff, short enough for a column: "80Hz", "125Hz", "1.25k", "2k". */
export function fmtHpf(freq: number): string {
  const hz = Math.round(freq);
  if (hz >= 1000) return `${parseFloat((freq / 1000).toFixed(2))}k`;
  return `${hz}Hz`;
}

function column(slot: number, c: ChannelState | undefined, selected: number): OverviewColumn {
  if (!c) {
    return {
      slot, channel: null, num: '', name: '', color: '', live: false, selected: false,
      gain: '', pad: false, hpfOn: false, hpf: '', gateOn: false, peqOn: false, compOn: false,
    };
  }
  return {
    slot,
    channel: c.id,
    num: String(c.id + 1),
    name: c.name,
    color: c.color,
    live: c.source !== 'none',
    selected: c.id === selected,
    gain: fmtGain(c.preamp.gainDb),
    pad: c.preamp.pad,
    hpfOn: c.hpf.on,
    hpf: fmtHpf(c.hpf.freq),
    gateOn: c.gate.on,
    peqOn: c.peq.on,
    compOn: c.comp.on,
  };
}

/** The bank of the selected channel and one column per strip of it. */
export function overviewModel(state: Readonly<AppState>): OverviewModel {
  const ref = bankOf(state.mix.layers, state.ui.layer, state.ui.selected);
  const slots = bankSlots(state.mix.layers, ref);
  const columns = slots.map((id, i) => column(i, id === null ? undefined : state.mix.channels[id], state.ui.selected));
  return { ref, layerLabel: `Layer ${layerName(ref.layer)}`, columns };
}

/** Bank keys for a layer: label ("1-8", or the channel range when reassigned) and whether the bank has a strip. */
export function bankKeys(state: Readonly<AppState>, layer: number): Array<{ bank: number; label: string; empty: boolean }> {
  const out: Array<{ bank: number; label: string; empty: boolean }> = [];
  for (let b = 0; b < BANKS_PER_LAYER; b++) {
    const slots = bankSlots(state.mix.layers, { layer, bank: b });
    const empty = slots.every((s) => s === null);
    out.push({ bank: b, label: empty ? `${b * BANK_SIZE + 1}-${(b + 1) * BANK_SIZE}` : layerRangeLabel(slots), empty });
  }
  return out;
}
