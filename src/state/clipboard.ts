// Copy / Paste / Reset of a channel's processing, like the console's Copy,
// Paste and Reset keys followed by a Sel press. Pure: operates on channel
// state; the surface holds the clipboard and the armed key (ui.armed).
//
// "Processing" is everything the Sel'd channel's screen edits: preamp (gain,
// trim, pad, polarity), HPF, gate, PEQ, compressor and pan. Name, colour,
// source, fader, mute and PAFL are not part of it, so pasting onto a channel
// never changes what it plays or how loud it is.
import type { ArmedKey, ChannelState, CompState, GateState, HpfState, PeqState, PreampState } from './model';
import { defaultChannel } from './model';

export interface ChannelProcessing {
  preamp: PreampState;
  hpf: HpfState;
  gate: GateState;
  peq: PeqState;
  comp: CompState;
  pan: number;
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
