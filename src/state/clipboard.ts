// Copy / Paste / Reset of a channel's processing (preamp, HPF, gate, PEQ, comp, pan) and its FX send; nothing else. Pure.
import type { ArmedKey, ChannelState, CompState, GateState, HpfState, PeqState, PreampState } from './model';
import { defaultChannel } from './model';

export interface ChannelProcessing {
  preamp: PreampState;
  hpf: HpfState;
  gate: GateState;
  peq: PeqState;
  comp: CompState;
  pan: number;
  fxSendDb: number;
}

/** Snapshot the processing of a channel (deep copy). */
export function copyProcessing(ch: Readonly<ChannelState>): ChannelProcessing {
  return structuredClone({
    preamp: ch.preamp,
    hpf: ch.hpf,
    gate: ch.gate,
    peq: ch.peq,
    comp: ch.comp,
    pan: ch.pan,
    fxSendDb: ch.fxSendDb,
  });
}

/** Write a snapshot onto a channel. Everything outside the snapshot is untouched. */
export function pasteProcessing(ch: ChannelState, clip: Readonly<ChannelProcessing>): void {
  const c = structuredClone(clip) as ChannelProcessing;
  ch.preamp = c.preamp;
  ch.hpf = c.hpf;
  ch.gate = c.gate;
  ch.peq = c.peq;
  ch.comp = c.comp;
  ch.pan = c.pan;
  ch.fxSendDb = c.fxSendDb;
}

/** Processing back to factory defaults (name, colour, source, fader, mute, PAFL kept). */
export function resetProcessing(ch: ChannelState): void {
  pasteProcessing(ch, copyProcessing(defaultChannel(ch.id)));
}

/** True when the channel's processing equals the factory defaults. */
export function isDefaultProcessing(ch: Readonly<ChannelState>): boolean {
  return JSON.stringify(copyProcessing(ch)) === JSON.stringify(copyProcessing(defaultChannel(ch.id)));
}

/** Pressing an armed key again (or Esc) disarms; pressing another key re-arms. */
export function nextArmed(current: ArmedKey, pressed: Exclude<ArmedKey, null>): ArmedKey {
  return current === pressed ? null : pressed;
}

/** "Ch 5 Bass" for toasts. */
export function channelLabel(ch: Readonly<ChannelState>): string {
  return `Ch ${ch.id + 1} ${ch.name}`.trim();
}
