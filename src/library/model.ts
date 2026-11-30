// Library entry types. A whole-channel entry carries the processing chain plus the
// optional recall items (Preamp, Name, Colour); block entries carry one block.
import type { CompState, GateState, HpfState, PeqState, PreampState } from '../state/model';

export type LibraryKind = 'channel' | 'gate' | 'peq' | 'comp';
export const LIBRARY_KINDS: readonly LibraryKind[] = ['channel', 'gate', 'peq', 'comp'];

export const KIND_NAME: Record<LibraryKind, string> = {
  channel: 'Channel',
  gate: 'Gate',
  peq: 'PEQ',
  comp: 'Comp',
};

export interface ChannelLibData {
  hpf: HpfState;
  gate: GateState;
  peq: PeqState;
  comp: CompState;
  pan: number;
  /** Stored with the entry; applied only when asked for at recall. */
  preamp?: PreampState;
  name?: string;
  color?: string;
}

export interface GateLibData {
  gate: GateState;
}

/** The PEQ library carries the HPF with it, as the console's PEQ page does. */
export interface PeqLibData {
  peq: PeqState;
  hpf?: HpfState;
}

export interface CompLibData {
  comp: CompState;
}

export interface LibDataByKind {
  channel: ChannelLibData;
  gate: GateLibData;
  peq: PeqLibData;
  comp: CompLibData;
}

interface EntryBase<K extends LibraryKind> {
  id: string;
  kind: K;
  name: string;
  savedAt: string; // ISO 8601
  factory?: true;
  data: LibDataByKind[K];
}

export type ChannelEntry = EntryBase<'channel'>;
export type GateEntry = EntryBase<'gate'>;
export type PeqEntry = EntryBase<'peq'>;
export type CompEntry = EntryBase<'comp'>;
export type LibraryEntry = ChannelEntry | GateEntry | PeqEntry | CompEntry;

/** Optional items of a whole-channel recall. All off by default, as on the console. */
export interface RecallOptions {
  preamp: boolean;
  name: boolean;
  colour: boolean;
}

export const DEFAULT_RECALL_OPTIONS: Readonly<RecallOptions> = { preamp: false, name: false, colour: false };

export const MAX_ENTRY_NAME = 32;
