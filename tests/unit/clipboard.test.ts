import { describe, expect, it } from 'vitest';
import {
  channelLabel,
  copyProcessing,
  isDefaultProcessing,
  nextArmed,
  pasteProcessing,
  resetProcessing,
} from '../../src/state/clipboard';
import { defaultAppState, defaultChannel, type ChannelState } from '../../src/state/model';

function dialledIn(id: number): ChannelState {
  const ch = defaultChannel(id);
  ch.name = 'Bass';
  ch.color = '#123456';
  ch.source = 'stem';
  ch.stemId = 'bass.wav';
  ch.stereo = true;
  ch.fader = 0.6;
  ch.mute = true;
  ch.pafl = true;
  ch.preamp = { gainDb: 32, trimDb: -3, pad: true, polarity: true };
  ch.hpf = { on: true, freq: 110, slope: 24 };
  ch.gate = { on: true, thresholdDb: -30, depthDb: 20, attackMs: 1, holdMs: 200, releaseMs: 300, scHpfOn: true, scHpfFreq: 250, scLpfOn: true, scLpfFreq: 6000 };
  ch.peq.bands[1] = { freq: 250, gainDb: -4, q: 2, type: 'bell' };
  ch.comp = { on: true, thresholdDb: -10, ratio: 4, attackMs: 5, releaseMs: 120, makeupDb: 3, knee: 'hard', detector: 'rms', scHpfOn: true, scHpfFreq: 150, mix: 60 };
  ch.pan = -0.4;
  return ch;
}

describe('copyProcessing / pasteProcessing', () => {
  it('copies preamp, HPF, gate, PEQ, comp, pan and FX send only, as a deep copy', () => {
    const src = dialledIn(5);
    const clip = copyProcessing(src);
    expect(Object.keys(clip).sort()).toEqual(['comp', 'fxSendDb', 'gate', 'hpf', 'pan', 'peq', 'preamp']);
    expect(clip.preamp).toEqual(src.preamp);
    expect(clip.peq.bands[1]).toEqual({ freq: 250, gainDb: -4, q: 2, type: 'bell' });
    // Deep copy: editing the source afterwards does not change the clipboard.
    src.preamp.gainDb = 0;
    src.peq.bands[1]!.gainDb = 0;
    expect(clip.preamp.gainDb).toBe(32);
    expect(clip.peq.bands[1]!.gainDb).toBe(-4);
  });

  it('pastes onto another channel without touching name, colour, source, fader, mute or PAFL', () => {
    const src = dialledIn(5);
    const dst = defaultChannel(6);
    dst.name = 'Inst 1';
    dst.source = 'stem';
    dst.stemId = 'gtr.wav';
    dst.fader = 0.75;
    const clip = copyProcessing(src);
    pasteProcessing(dst, clip);
    expect(copyProcessing(dst)).toEqual(clip);
    expect(dst.id).toBe(6);
    expect(dst.name).toBe('Inst 1');
    expect(dst.color).toBe(defaultChannel(6).color);
    expect(dst.source).toBe('stem');
    expect(dst.stemId).toBe('gtr.wav');
    expect(dst.stereo).toBe(false);
    expect(dst.fader).toBe(0.75);
    expect(dst.mute).toBe(false);
    expect(dst.pafl).toBe(false);
    // Pasting the same clipboard twice gives independent objects.
    const dst2 = defaultChannel(7);
    pasteProcessing(dst2, clip);
    dst2.hpf.freq = 500;
    expect(dst.hpf.freq).toBe(110);
    expect(clip.hpf.freq).toBe(110);
  });

  it('resetProcessing returns the processing to defaults and nothing else', () => {
    const ch = dialledIn(3);
    expect(isDefaultProcessing(ch)).toBe(false);
    resetProcessing(ch);
    expect(isDefaultProcessing(ch)).toBe(true);
    expect(copyProcessing(ch)).toEqual(copyProcessing(defaultChannel(3)));
    expect(ch.name).toBe('Bass');
    expect(ch.source).toBe('stem');
    expect(ch.fader).toBe(0.6);
    expect(ch.mute).toBe(true);
    expect(ch.pafl).toBe(true);
    expect(ch.stereo).toBe(true);
  });

  it('works through a store draft (what the surface does on Sel)', () => {
    const st = defaultAppState();
    st.mix.channels[0] = dialledIn(0);
    const clip = copyProcessing(st.mix.channels[0]!);
    pasteProcessing(st.mix.channels[1]!, clip);
    expect(st.mix.channels[1]!.comp.ratio).toBe(4);
    expect(st.mix.channels[1]!.name).toBe('Ch 2');
    expect(st.mix.channels[2]!.comp.ratio).toBe(3);
  });
});

describe('nextArmed / channelLabel', () => {
  it('pressing the armed key again disarms; another key re-arms', () => {
    expect(nextArmed(null, 'copy')).toBe('copy');
    expect(nextArmed('copy', 'copy')).toBeNull();
    expect(nextArmed('copy', 'paste')).toBe('paste');
    expect(nextArmed('paste', 'reset')).toBe('reset');
    expect(nextArmed('reset', 'reset')).toBeNull();
  });
  it('labels a channel "Ch N Name"', () => {
    expect(channelLabel(dialledIn(4))).toBe('Ch 5 Bass');
    const ch = defaultChannel(0);
    ch.name = '';
    expect(channelLabel(ch)).toBe('Ch 1');
  });
});
