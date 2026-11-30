import { describe, expect, it } from 'vitest';
import { defaultAppState, defaultChannel, defaultFx, FX_SEND_OFF_DB } from '../../src/state/model';
import { exportMix, importMix } from '../../src/state/serialize';
import { snapshot, restore } from '../../src/state/persist';
import { addScene, importScenes, sceneDiffers, exportScenes } from '../../src/state/scenes';
import { Store } from '../../src/state/store';
import { copyProcessing, pasteProcessing, resetProcessing } from '../../src/state/clipboard';
import {
  groupsMutingFx,
  isFxGroupMuted,
  isGroupMuted,
  muteGroupTitle,
  setGroupFx,
  type MuteGroup,
} from '../../src/state/mutegroups';
import { applyPreset, WORSHIP_24 } from '../../src/state/presets';
import { anyPafl, clearAllPafl, paflChannels, toggleFxPafl, togglePafl } from '../../src/state/pafl';
import { paflChipText } from '../../src/ui/surface/topbar';
import { fxSendGain } from '../../src/audio/channel';
import { reverbImpulseData } from '../../src/audio/fx';
import { dbToFaderPos } from '../../src/audio/dsp/math';
import { fxSend, fmtSendDb, parseDbToPos } from '../../src/ui/screen/params';
import { decayAxisSeconds } from '../../src/ui/fx/fxpage';

const roundTrip = (st = defaultAppState()) => importMix(JSON.parse(JSON.stringify(exportMix(st))), defaultAppState());

describe('FX model', () => {
  it('defaults: decay 1.8 s, pre-delay 20 ms, HPF 150 Hz, LPF 8 kHz, return at 0 dB, sends off', () => {
    const st = defaultAppState();
    expect(st.mix.fx).toEqual({
      reverb: { decayS: 1.8, preDelayMs: 20, hpfHz: 150, lpfHz: 8000 },
      returnFader: 0.75,
      returnMute: false,
      returnPafl: false,
    });
    expect(st.mix.channels.every((c) => c.fxSendDb === FX_SEND_OFF_DB)).toBe(true);
    expect(fxSendGain(FX_SEND_OFF_DB)).toBe(0);
    expect(fxSendGain(-200)).toBe(0);
    expect(fxSendGain(0)).toBe(1);
    expect(fxSendGain(10)).toBeCloseTo(3.1623, 4);
  });
});

describe('FX in mix files', () => {
  it('round-trips the reverb, return and sends; the listen key is not saved', () => {
    const st = defaultAppState();
    st.mix.fx = { reverb: { decayS: 2.6, preDelayMs: 45, hpfHz: 220, lpfHz: 6000 }, returnFader: 0.6, returnMute: true, returnPafl: true };
    st.mix.channels[15]!.fxSendDb = -8.5;
    st.mix.channels[3]!.fxSendDb = 10;
    const file = exportMix(st);
    expect(file.mix.fx).toEqual({ reverb: { decayS: 2.6, preDelayMs: 45, hpfHz: 220, lpfHz: 6000 }, returnFader: 0.6, returnMute: true });
    const back = roundTrip(st);
    expect(back.warnings).toEqual([]);
    expect(back.state.mix.fx).toEqual({ ...st.mix.fx, returnPafl: false });
    expect(back.state.mix.channels[15]!.fxSendDb).toBe(-8.5);
    expect(back.state.mix.channels[3]!.fxSendDb).toBe(10);
    expect(back.state.mix.channels[0]!.fxSendDb).toBe(FX_SEND_OFF_DB);
  });

  it('older files without FX get the defaults, with no warning', () => {
    const file = JSON.parse(JSON.stringify(exportMix(defaultAppState())));
    delete file.mix.fx;
    for (const c of file.mix.channels) delete c.fxSendDb;
    const res = importMix(file, defaultAppState());
    expect(res.warnings).toEqual([]);
    expect(res.state.mix.fx).toEqual(defaultFx());
    expect(res.state.mix.channels.every((c) => c.fxSendDb === FX_SEND_OFF_DB)).toBe(true);
  });

  it('clamps and repairs bad FX values', () => {
    const file = JSON.parse(JSON.stringify(exportMix(defaultAppState())));
    file.mix.fx = { reverb: { decayS: 99, preDelayMs: -5, hpfHz: 'x', lpfHz: 100 }, returnFader: 7, returnMute: 'yes', returnPafl: true };
    file.mix.channels[0].fxSendDb = 40;
    file.mix.channels[1].fxSendDb = null; // -Infinity written by JSON.stringify
    file.mix.channels[2].fxSendDb = '-inf';
    file.mix.channels[3].fxSendDb = -500;
    const res = importMix(file, defaultAppState());
    expect(res.state.mix.fx).toEqual({ reverb: { decayS: 6, preDelayMs: 0, hpfHz: 150, lpfHz: 1000 }, returnFader: 1, returnMute: false, returnPafl: false });
    expect(res.state.mix.channels.slice(0, 4).map((c) => c.fxSendDb)).toEqual([10, FX_SEND_OFF_DB, FX_SEND_OFF_DB, FX_SEND_OFF_DB]);
    file.mix.fx = 'reverb';
    expect(importMix(file, defaultAppState()).warnings).toContain('FX settings in the file were not valid; the defaults were used.');
  });

  it('round-trips through autosave', () => {
    const st = defaultAppState();
    st.mix.fx.reverb.decayS = 3.2;
    st.mix.fx.returnMute = true;
    st.mix.channels[5]!.fxSendDb = -12;
    const saved = JSON.parse(JSON.stringify(snapshot(st)));
    const res = restore(saved, defaultAppState(), []);
    expect(res.state.mix.fx.reverb.decayS).toBe(3.2);
    expect(res.state.mix.fx.returnMute).toBe(true);
    expect(res.state.mix.channels[5]!.fxSendDb).toBe(-12);
  });
});

describe('FX in scenes and undo', () => {
  it('a scene keeps the reverb and sends; PAFL on the return does not mark it changed', () => {
    const st = defaultAppState();
    st.mix.fx.reverb.decayS = 2.2;
    st.mix.channels[1]!.fxSendDb = -6;
    const scene = addScene([], exportMix(st))!;
    expect(sceneDiffers(st, scene)).toBe(false);
    st.mix.fx.returnPafl = true;
    expect(sceneDiffers(st, scene)).toBe(false);
    st.mix.fx.reverb.lpfHz = 5000;
    expect(sceneDiffers(st, scene)).toBe(true);
    // Through a scenes file and back.
    const back = importScenes(JSON.parse(JSON.stringify(exportScenes([scene])))).scenes[0]!;
    const recalled = importMix(back.mix, defaultAppState()).state;
    expect(recalled.mix.fx.reverb.decayS).toBe(2.2);
    expect(recalled.mix.channels[1]!.fxSendDb).toBe(-6);
  });

  it('undo and redo step FX changes', () => {
    const s = new Store(defaultAppState(), { now: () => 0 });
    s.update((d) => (d.mix.fx.reverb.decayS = 2.5), { coalesce: false });
    s.update((d) => (d.mix.channels[0]!.fxSendDb = -3), { coalesce: false });
    s.undo();
    expect(s.get().mix.channels[0]!.fxSendDb).toBe(FX_SEND_OFF_DB);
    expect(s.get().mix.fx.reverb.decayS).toBe(2.5);
    s.undo();
    expect(s.get().mix.fx.reverb.decayS).toBe(1.8);
    s.redo();
    expect(s.get().mix.fx.reverb.decayS).toBe(2.5);
  });

  it('Copy / Paste / Reset carry the FX send', () => {
    const a = defaultChannel(0);
    a.fxSendDb = -4;
    const b = defaultChannel(1);
    pasteProcessing(b, copyProcessing(a));
    expect(b.fxSendDb).toBe(-4);
    resetProcessing(b);
    expect(b.fxSendDb).toBe(FX_SEND_OFF_DB);
  });
});

describe('FX mute groups', () => {
  it('the worship preset FX group mutes the FX return, not channel 22', () => {
    const st = defaultAppState();
    applyPreset(st, WORSHIP_24);
    const fxGroup = st.mix.muteGroups.find((g) => g.name === 'FX')!;
    expect(fxGroup).toEqual({ name: 'FX', channels: [], on: false, fx: true });
    fxGroup.on = true;
    expect(isFxGroupMuted(st.mix)).toBe(true);
    expect(isGroupMuted(st.mix, 21)).toBe(false);
    expect(groupsMutingFx(st.mix)).toEqual(['FX']);
    expect(muteGroupTitle(fxGroup)).toBe('FX: mute the FX return. Undoable.');
  });

  it('old saved groups (no fx key) keep working and stay without it', () => {
    const st = defaultAppState();
    st.mix.muteGroups = [{ name: 'FX', channels: [21], on: true }];
    const back = roundTrip(st);
    expect(back.state.mix.muteGroups).toEqual([{ name: 'FX', channels: [21], on: true }]);
    expect(isGroupMuted(back.state.mix, 21)).toBe(true);
    expect(isFxGroupMuted(back.state.mix)).toBe(false);
  });

  it('fx membership round-trips; only true is kept', () => {
    const st = defaultAppState();
    st.mix.muteGroups = [{ name: 'Talk', channels: [15], on: false, fx: true }];
    expect(roundTrip(st).state.mix.muteGroups).toEqual([{ name: 'Talk', channels: [15], on: false, fx: true }]);
    const file = JSON.parse(JSON.stringify(exportMix(st)));
    file.mix.muteGroups[0].fx = 'yes';
    expect(importMix(file, defaultAppState()).state.mix.muteGroups[0]).toEqual({ name: 'Talk', channels: [15], on: false });
  });

  it('setGroupFx adds and removes the FX return; titles say so', () => {
    const groups: MuteGroup[] = [{ name: 'VOX', channels: [15, 16], on: false }];
    expect(setGroupFx(groups, 0, true)).toBe(true);
    expect(groups[0]).toEqual({ name: 'VOX', channels: [15, 16], on: false, fx: true });
    expect(muteGroupTitle(groups[0]!)).toBe('VOX: mute 2 channels (16-17) and the FX return. Undoable.');
    setGroupFx(groups, 0, false);
    expect(groups[0]).toEqual({ name: 'VOX', channels: [15, 16], on: false });
    expect(setGroupFx(groups, 3, true)).toBe(false);
  });
});

describe('FX return PAFL', () => {
  it('follows the one-at-a-time rule with channels, and PFL Clear clears it', () => {
    const st = defaultAppState();
    togglePafl(st, 4);
    expect(toggleFxPafl(st)).toBe(true);
    expect(paflChannels(st)).toEqual([]);
    expect(paflChipText(st)).toBe('PAFL: FX');
    togglePafl(st, 2);
    expect(st.mix.fx.returnPafl).toBe(false);
    st.ui.paflAdditive = true;
    toggleFxPafl(st);
    expect(paflChannels(st)).toEqual([2]);
    expect(paflChipText(st)).toBe('PAFL: 2');
    expect(anyPafl(st)).toBe(true);
    clearAllPafl(st);
    expect(anyPafl(st)).toBe(false);
  });
});

describe('reverb impulse', () => {
  it('is stereo, decorrelated, unit energy per side and 60 dB down at the decay time', () => {
    const sr = 48000;
    const [l, r] = reverbImpulseData(sr, 1.5);
    expect(l.length).toBe(Math.round(sr * 1.5 * 1.1));
    let el = 0;
    let er = 0;
    let lr = 0;
    for (let i = 0; i < l.length; i++) {
      el += l[i]! * l[i]!;
      er += r[i]! * r[i]!;
      lr += l[i]! * r[i]!;
    }
    expect(el).toBeCloseTo(1, 5);
    expect(er).toBeCloseTo(1, 5);
    expect(Math.abs(lr)).toBeLessThan(0.05);
    // Energy in 50 ms windows: the window at the decay time is ~60 dB under the start.
    const win = (d: Float32Array, at: number): number => {
      let s = 0;
      for (let i = Math.round(at * sr); i < Math.round((at + 0.05) * sr); i++) s += d[i]! * d[i]!;
      return s;
    };
    const drop = 10 * Math.log10(win(l, 1.5 - 0.025) / win(l, 0.01));
    expect(drop).toBeGreaterThan(-63);
    expect(drop).toBeLessThan(-57);
  });
});

describe('FX page params', () => {
  it('FX send edits on the fader taper and stores dB', () => {
    const st = defaultAppState();
    const d = fxSend(3);
    expect(d.format(d.get(st))).toBe('-inf');
    d.set(st, dbToFaderPos(-10));
    expect(st.mix.channels[3]!.fxSendDb).toBe(-10);
    expect(d.format(d.get(st))).toBe('-10.0');
    d.set(st, 0);
    expect(st.mix.channels[3]!.fxSendDb).toBe(FX_SEND_OFF_DB);
    expect(parseDbToPos('-inf')).toBe(0);
    expect(parseDbToPos('off')).toBe(0);
    expect(parseDbToPos('0')).toBeCloseTo(0.75, 6);
    expect(parseDbToPos('+20')).toBe(1);
    expect(fmtSendDb(5)).toBe('+5.0');
  });

  it('decay graph axis covers pre-delay plus decay', () => {
    expect(decayAxisSeconds(1.8, 20)).toBe(3);
    expect(decayAxisSeconds(0.3, 0)).toBe(0.5);
    expect(decayAxisSeconds(6, 200)).toBe(8);
  });
});
