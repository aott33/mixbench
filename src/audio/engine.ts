// Web Audio engine: 48 channel slots, FX reverb return, Main LR, PAFL bus, transport and meters. Applies store state by diffing.
import type { Store } from '../state/store';
import type { AppState, ChannelState, PeqBand, SourceKind } from '../state/model';
import { NUM_CHANNELS } from '../state/model';
import { isFxGroupMuted, isGroupMuted } from '../state/mutegroups';
import { anyPafl } from '../state/pafl';
import { FxReturn } from './fx';
import { dbToGain, faderPosToGain, gainToDb, MIN_DB } from './dsp/math';
import { ChannelStrip, makeWorkletNode, peqBiquadQ, peqBiquadType, RAMP_TC } from './channel';
import { hpfResponse } from './dsp/hpf';
import { logSweep, peakOf, pinkNoise, sine, SONG_PEAK_DB, trimGainForPeak } from './testsignals';
import { METER_PROCESSOR, SPECTRUM_BINS, SPECTRUM_FFT_SIZE } from './types';
import { loadWorklets } from './worklets/index';
import type { ChannelMeters, EngineApi, MeterSnapshot, MeterMessage, StemInfo } from './types';
import type { FaultSpec, GateHitMap, GateSimResult, PhraseMap, ScenarioStatus } from '../scenarios/types';
import { analysePhrases, pickSoftPhrases, type PhraseAnalysis } from './scenario/analyse';
import { bakeFaults } from './scenario/bake';
import { gateHitMap, simulateGate, type GateSimSettings } from './scenario/gatesim';
import { RoomSim } from './room';

const PEAK_HOLD_MS = 1500;
/** The RTA analyser is released when the UI has not asked for a spectrum for this long. */
const SPECTRUM_IDLE_MS = 500;
/** AnalyserNode smoothing between frames (~0.8 reads like a console RTA). */
const SPECTRUM_SMOOTHING = 0.8;
/** Seconds ahead of a loop boundary at which the next lap is scheduled. */
const LAP_LOOKAHEAD = 0.5;
const TICK_MS = 100;
const SWEEP_SECONDS = 10;
const PINK_SECONDS = 4;
const SINE_HZ = 1000;
/** Fade (time constant, s) of the strip input around a scenario buffer swap, and when the swap happens. */
const SWAP_TC = 0.005;
const SWAP_AT = 0.025;

interface Stem {
  info: StemInfo;
  buffer: AudioBuffer;
  /** Linear trim so the stem peaks at -30 dBFS pre-preamp (from the clean peak). */
  trim: number;
  /** Copy with the scenario's hidden faults baked in; laps play it instead of `buffer`. */
  faulted: AudioBuffer | null;
}

/** One stem the scenario wants analysed and baked. */
interface StemWant {
  stem: Stem;
  faults: FaultSpec[];
}

/** What the current scenario wants baked, or null. */
interface ScenarioWant {
  key: string;
  /** The target's stem (phrase map, gate hits); null when the scenario has no target. */
  primary: StemWant | null;
  /** Every stem to bake, the primary first; each stem once. */
  stems: StemWant[];
  /** Stems the bake reads (targets and spill sources), to notice a reload. */
  deps: Stem[];
}

/** The spilled target and its hit map, for scenarioGateSim. */
interface GateSimTarget {
  stem: Stem;
  hits: GateHitMap;
}

interface Lap {
  source: AudioBufferSourceNode;
  /** Context time this lap started (position 0 of the buffer maps to this). */
  originTime: number;
}

/**
 * Per-channel runtime. A channel whose source is 'none' has no strip and no
 * AudioNodes at all: the graph is built lazily on first assignment and torn
 * down when the source goes back to 'none', so unassigned channels cost nothing.
 */
interface ChannelRuntime {
  strip: ChannelStrip | null;
  /** Describes what the strip was built for; rebuild when it changes. */
  key: string;
  kind: SourceKind;
  stem: Stem | null;
  /** Looping buffer for test signals (plays regardless of transport). */
  testSource: AudioBufferSourceNode | null;
  /** Current and pre-scheduled next lap for stems. */
  laps: Lap[];
  holdDb: number;
  holdUntil: number;
}

function emptyChannelMeters(): ChannelMeters {
  return {
    inPeakDb: MIN_DB,
    inHoldDb: MIN_DB,
    inRmsDb: MIN_DB,
    outPeakDb: MIN_DB, outRmsDb: -Infinity,
    compInDb: MIN_DB,
    compGrDb: 0,
    gateOpen: true,
    gateGrDb: 0,
  };
}

function maxOf(values: number[]): number {
  let m = MIN_DB;
  for (const v of values) if (Number.isFinite(v) && v > m) m = v;
  return m;
}

/** 1.5 s peak hold. Returns the new hold value and writes the deadline into `rt`. */
function updateHold(
  holder: { holdDb: number; holdUntil: number },
  peakDb: number,
  now: number,
): number {
  if (peakDb >= holder.holdDb || now >= holder.holdUntil) {
    holder.holdDb = peakDb;
    holder.holdUntil = now + PEAK_HOLD_MS;
  }
  return holder.holdDb;
}

export class Engine implements EngineApi {
  readonly meters: MeterSnapshot;

  private readonly store: Store;
  private ctx: AudioContext | null = null;
  private workletsReady = false;
  private workletsFailed = false;
  private _started = false;
  private startPromise: Promise<void> | null = null;

  private readonly stems = new Map<string, Stem>();
  private readonly channels: ChannelRuntime[] = [];

  // Main / PAFL graph (created in buildBuses)
  private mainIn: GainNode | null = null;
  private mainFader: GainNode | null = null;
  private mainMute: GainNode | null = null;
  private mainMeter: AudioNode | null = null;
  private mainToDest: GainNode | null = null;
  private paflBus: GainNode | null = null;
  private paflToDest: GainNode | null = null;
  private paflMeter: AudioNode | null = null;
  private readonly mainHold = [
    { holdDb: MIN_DB, holdUntil: 0 },
    { holdDb: MIN_DB, holdUntil: 0 },
  ];
  private readonly paflHold = [
    { holdDb: MIN_DB, holdUntil: 0 },
    { holdDb: MIN_DB, holdUntil: 0 },
  ];
  /** The reverb and its return strip (created in buildBuses). */
  private fx: FxReturn | null = null;
  private readonly fxHold = [
    { holdDb: MIN_DB, holdUntil: 0 },
    { holdDb: MIN_DB, holdUntil: 0 },
  ];

  // RTA analyser: one node, tapped post-PEQ on whichever channel the UI asks about.
  private analyser: AnalyserNode | null = null;
  private analyserChannel = -1;
  private analyserLastUsed = 0;
  private analyserData: Float32Array<ArrayBuffer> = new Float32Array(SPECTRUM_BINS);

  // Transport
  private playing = false;
  /** Position (s) while paused. */
  private pausedPos = 0;
  /** Context time that maps to position 0 of the current lap while playing. */
  private originTime = 0;
  private nextLapScheduled = false;
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  // Test signal buffers, built once per context.
  private readonly testBuffers = new Map<SourceKind, AudioBuffer>();

  // EQ response scratch context (works before start()).
  private eqCtx: OfflineAudioContext | null = null;
  private eqBands: BiquadFilterNode[] = [];
  private eqFreqs = new Float32Array(0);
  private eqMag = new Float32Array(0);
  private eqPhase = new Float32Array(0);

  private unsubscribe: (() => void) | null = null;

  // Scenario: faulted target stem and room after Main LR.
  private scenarioKey = '';
  private scenarioDeps: Stem[] = [];
  private scenarioGen = 0;
  private faultedStems: Stem[] = [];
  private phraseMap: PhraseMap | null = null;
  private gateTarget: GateSimTarget | null = null;
  private gateSimKey = '';
  private gateSimResult: GateSimResult | null = null;
  private _scenarioStatus: ScenarioStatus = 'idle';
  private readonly statusListeners = new Set<(s: ScenarioStatus) => void>();
  private room: RoomSim | null = null;
  private roomKey = '';

  constructor(store: Store) {
    this.store = store;
    this.meters = {
      channels: Array.from({ length: NUM_CHANNELS }, emptyChannelMeters),
      mainPeakDb: [MIN_DB, MIN_DB],
      mainHoldDb: [MIN_DB, MIN_DB],
      mainRmsDb: [MIN_DB, MIN_DB],
      paflPeakDb: [MIN_DB, MIN_DB],
      paflHoldDb: [MIN_DB, MIN_DB],
      paflActive: false,
      fxPeakDb: [MIN_DB, MIN_DB],
      fxHoldDb: [MIN_DB, MIN_DB],
    };
    for (let i = 0; i < NUM_CHANNELS; i++) {
      this.channels.push({
        strip: null,
        key: '',
        kind: 'none',
        stem: null,
        testSource: null,
        laps: [],
        holdDb: MIN_DB,
        holdUntil: 0,
      });
    }
  }

  get started(): boolean {
    return this._started;
  }

  /** The live context, if any. Tests and diagnostics only; the UI never uses it. */
  get context(): AudioContext | null {
    return this.ctx;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  // ---- lifecycle ------------------------------------------------------------

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      // 'playback' asks for a larger buffer. A few tens of ms of extra delay is
      // fine for mixing practice and avoids dropouts when the page is busy drawing.
      this.ctx = new AudioContext({ latencyHint: 'playback' });
      // Created outside a user gesture (e.g. for decoding) it must stay silent
      // until start(); suspending is a no-op if the browser already blocked it.
      if (!this._started) void this.ctx.suspend().catch(() => undefined);
    }
    return this.ctx;
  }

  async start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.doStart();
    return this.startPromise;
  }

  private async doStart(): Promise<void> {
    const ctx = this.ensureContext();
    if (!this.workletsReady && !this.workletsFailed) {
      try {
        await loadWorklets(ctx);
        this.workletsReady = true;
      } catch (err) {
        // Keep making sound without gate/comp/meters rather than dying silently.
        this.workletsFailed = true;
        console.error('[engine] worklets failed to load; running without them', err);
      }
    }
    this.buildBuses(ctx);
    this._started = true;
    // Not awaited: if the browser still blocks autoplay the promise only settles
    // once the context actually runs, and start() must not hang file loading.
    void ctx.resume().catch((err) => console.warn('[engine] resume failed', err));
    // Started with no user gesture (a restored mix reloading its stems): the
    // context stays suspended until the first click or key, so resume on it.
    if (ctx.state !== 'running' && typeof window !== 'undefined') {
      const onGesture = (): void => {
        window.removeEventListener('pointerdown', onGesture, true);
        window.removeEventListener('keydown', onGesture, true);
        if (this.ctx === ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      };
      window.addEventListener('pointerdown', onGesture, true);
      window.addEventListener('keydown', onGesture, true);
    }

    const state = this.store.get();
    for (let i = 0; i < NUM_CHANNELS; i++) this.syncChannel(state.mix.channels[i]!, null);
    this.applyMain(state, null);
    this.applyFx(state, true);
    this.applyPafl(state);
    this.syncRoom(state);
    this.syncScenario(state);
    if (state.transport.playing) this.play();

    this.unsubscribe?.();
    this.unsubscribe = this.store.subscribe((s, prev) => this.onStateChange(s, prev));
    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
  }

  /** Stop everything and release the context. Not part of EngineApi. */
  async dispose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.pause();
    this.releaseAnalyser();
    this.analyser = null;
    for (const rt of this.channels) this.teardownChannel(rt);
    this.scenarioGen++;
    this.scenarioKey = '';
    this.scenarioDeps = [];
    this.gateTarget = null;
    this.gateSimKey = '';
    this.gateSimResult = null;
    this.room?.dispose();
    this.room = null;
    this.roomKey = '';
    this.fx?.dispose();
    this.fx = null;
    const ctx = this.ctx;
    this.ctx = null;
    this._started = false;
    this.startPromise = null;
    this.workletsReady = false;
    if (ctx) await ctx.close().catch(() => undefined);
  }

  private buildBuses(ctx: AudioContext): void {
    if (this.mainIn) return;
    const stereoGain = () =>
      new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
    this.mainIn = stereoGain();
    this.mainFader = new GainNode(ctx, { gain: faderPosToGain(this.store.get().mix.main.fader) });
    this.mainMute = new GainNode(ctx, { gain: 1 });
    this.mainMeter = this.workletsReady ? makeWorkletNode(ctx, METER_PROCESSOR, 2) : new GainNode(ctx);
    this.mainToDest = new GainNode(ctx, { gain: 1 });
    this.room = new RoomSim(ctx);
    this.paflBus = stereoGain();
    this.paflToDest = new GainNode(ctx, { gain: 0 });
    // Meters the PAFL feed as the headphones hear it (silent while no PAFL key is down).
    this.paflMeter = this.workletsReady ? makeWorkletNode(ctx, METER_PROCESSOR, 2) : new GainNode(ctx);

    this.mainIn
      .connect(this.mainFader)
      .connect(this.mainMute)
      .connect(this.mainMeter)
      .connect(this.mainToDest)
      .connect(this.room.input);
    this.room.output.connect(ctx.destination);
    this.paflBus.connect(this.paflToDest).connect(this.paflMeter).connect(ctx.destination);

    // FX return: every strip's FX send feeds fx.input (see buildChannel).
    this.fx = new FxReturn(ctx, { useWorklets: this.workletsReady });
    this.fx.output.connect(this.mainIn);
    this.fx.paflSend.connect(this.paflBus);

    this.listenBusMeter(this.mainMeter, this.meters.mainPeakDb, this.meters.mainHoldDb, this.meters.mainRmsDb, this.mainHold);
    this.listenBusMeter(this.paflMeter, this.meters.paflPeakDb, this.meters.paflHoldDb, null, this.paflHold);
    this.listenBusMeter(this.fx.meter, this.meters.fxPeakDb, this.meters.fxHoldDb, null, this.fxHold);
  }

  /** Route a stereo bus meter worklet's messages into the snapshot arrays (with 1.5 s hold). */
  private listenBusMeter(
    node: AudioNode,
    peakOut: [number, number],
    holdOut: [number, number],
    rmsOut: [number, number] | null,
    holders: Array<{ holdDb: number; holdUntil: number }>,
  ): void {
    if (!(node instanceof AudioWorkletNode)) return;
    node.port.onmessage = (e: MessageEvent<MeterMessage>) => {
      const m = e.data;
      if (!m || m.type !== 'meter') return;
      const now = performance.now();
      for (let c = 0; c < 2; c++) {
        const peak = Math.max(m.peakDb[Math.min(c, m.peakDb.length - 1)] ?? MIN_DB, MIN_DB);
        const rms = Math.max(m.rmsDb[Math.min(c, m.rmsDb.length - 1)] ?? MIN_DB, MIN_DB);
        peakOut[c as 0 | 1] = peak;
        if (rmsOut) rmsOut[c as 0 | 1] = rms;
        holdOut[c as 0 | 1] = updateHold(holders[c]!, peak, now);
      }
    };
  }

  // ---- store -> graph -------------------------------------------------------

  private onStateChange(s: Readonly<AppState>, prev: Readonly<AppState>): void {
    if (!this.ctx || !this.mainIn) return;
    const groupsChanged = s.mix.muteGroups !== prev.mix.muteGroups;
    for (let i = 0; i < NUM_CHANNELS; i++) {
      const ch = s.mix.channels[i]!;
      const pc = prev.mix.channels[i] ?? null;
      if (ch !== pc || groupsChanged) this.syncChannel(ch, pc);
    }
    if (s.mix.main !== prev.mix.main) this.applyMain(s, prev);
    if (s.mix.fx !== prev.mix.fx || groupsChanged) this.applyFx(s, false);
    this.applyPafl(s);
    // The store clones the whole state on every update, so these diff by value.
    this.syncRoom(s);
    this.syncScenario(s);

    if (s.transport.playing !== prev.transport.playing) {
      if (s.transport.playing) this.play();
      else this.pause();
    }
    if (s.transport.loop !== prev.transport.loop && this.playing && !s.transport.loop) {
      this.cancelNextLap();
    }
  }

  private sourceKey(ch: ChannelState): string {
    if (ch.source === 'none') return '';
    const width = this.stripWidth(ch);
    const loaded = ch.source === 'stem' && !!ch.stemId && this.stems.has(ch.stemId) ? 1 : 0;
    return `${ch.source}:${ch.stemId ?? ''}:${width}:${loaded}`;
  }

  private stripWidth(ch: ChannelState): 1 | 2 {
    if (ch.source === 'stem') {
      const stem = ch.stemId ? this.stems.get(ch.stemId) : undefined;
      if (stem) return stem.info.channels;
    }
    return ch.stereo ? 2 : 1;
  }

  /** Rebuild the strip if the source changed, otherwise apply the diff. */
  private syncChannel(raw: ChannelState, prev: ChannelState | null): void {
    const ch = this.effective(raw);
    const rt = this.channels[ch.id]!;
    const key = this.sourceKey(ch);
    if (key !== rt.key) {
      this.teardownChannel(rt);
      rt.key = key;
      rt.kind = ch.source;
      if (key) this.buildChannel(rt, ch);
      return;
    }
    // The strip diffs against its own last state, so applying is cheap and
    // also catches mute-group changes where the channel itself did not change.
    if (rt.strip) rt.strip.apply(ch);
  }

  /** Apply mute groups: the strip hears channel mute OR any active group mute. */
  private effective(ch: ChannelState): ChannelState {
    const mix = this.store.get().mix;
    return !ch.mute && isGroupMuted(mix, ch.id) ? { ...ch, mute: true } : ch;
  }

  private buildChannel(rt: ChannelRuntime, ch: ChannelState): void {
    const ctx = this.ctx;
    if (!ctx || !this.mainIn || !this.paflBus) return;
    const width = this.stripWidth(ch);
    const strip = new ChannelStrip(ctx, { channels: width, useWorklets: this.workletsReady });
    strip.output.connect(this.mainIn);
    strip.paflSend.connect(this.paflBus);
    if (this.fx) strip.fxSend.connect(this.fx.input);
    rt.strip = strip;

    const m = this.meters.channels[ch.id]!;
    strip.onInputMeter((msg) => {
      const peak = maxOf(msg.peakDb);
      m.inPeakDb = peak;
      m.inRmsDb = maxOf(msg.rmsDb);
      m.inHoldDb = updateHold(rt, peak, performance.now());
    });
    strip.onOutputMeter((msg) => {
      m.outPeakDb = maxOf(msg.peakDb);
      let p = 0;
      for (const db of msg.rmsDb) if (db > MIN_DB) p += Math.pow(10, db / 10);
      m.outRmsDb = p > 0 ? 10 * Math.log10(p) : -Infinity;
    });
    strip.onCompMeter((msg) => {
      m.compInDb = Math.max(msg.inDb, MIN_DB);
      m.compGrDb = msg.grDb;
    });
    strip.onGateMeter((msg) => {
      m.gateOpen = msg.open;
      m.gateGrDb = msg.grDb;
    });

    if (ch.source === 'stem') {
      const stem = ch.stemId ? this.stems.get(ch.stemId) : undefined;
      rt.stem = stem ?? null;
      strip.setTrim(stem ? stem.trim : 1);
      if (stem && this.playing) this.scheduleCurrentLap(rt);
    } else {
      const buffer = this.testBuffer(ctx, ch.source);
      if (buffer) {
        strip.setTrim(trimGainForPeak(peakOf(buffer.getChannelData(0))));
        const src = new AudioBufferSourceNode(ctx, { buffer, loop: true });
        src.connect(strip.input);
        src.start();
        rt.testSource = src;
      }
    }
    strip.apply(ch, true);
    // The RTA was looking at this channel while its strip was rebuilt: re-tap it.
    if (this.analyserChannel === ch.id && this.analyser) strip.peq[3].connect(this.analyser);
  }

  /**
   * Note: strip.dispose() also drops the analyser tap; analyserChannel is kept so
   * buildChannel re-taps the replacement strip.
   */
  private teardownChannel(rt: ChannelRuntime): void {
    for (const lap of rt.laps) stopSource(lap.source);
    rt.laps = [];
    if (rt.testSource) stopSource(rt.testSource);
    rt.testSource = null;
    rt.stem = null;
    rt.strip?.dispose();
    rt.strip = null;
    rt.key = '';
    rt.kind = 'none';
    const m = this.meters.channels[this.channels.indexOf(rt)];
    if (m) Object.assign(m, emptyChannelMeters());
  }

  private testBuffer(ctx: AudioContext, kind: SourceKind): AudioBuffer | null {
    const cached = this.testBuffers.get(kind);
    if (cached) return cached;
    const sr = ctx.sampleRate;
    let data: Float32Array<ArrayBuffer>;
    switch (kind) {
      case 'pink':
        data = pinkNoise(Math.round(sr * PINK_SECONDS));
        break;
      case 'sine':
        data = sine(sr, SINE_HZ, 1);
        break;
      case 'sweep':
        data = logSweep(sr, SWEEP_SECONDS);
        break;
      default:
        return null;
    }
    const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: sr });
    buffer.copyToChannel(data, 0);
    this.testBuffers.set(kind, buffer);
    return buffer;
  }

  private applyMain(s: Readonly<AppState>, prev: Readonly<AppState> | null): void {
    if (!this.ctx || !this.mainFader || !this.mainMute) return;
    const t = this.ctx.currentTime;
    const main = s.mix.main;
    if (!prev || prev.mix.main.fader !== main.fader) {
      this.mainFader.gain.setTargetAtTime(faderPosToGain(main.fader), t, RAMP_TC);
    }
    if (!prev || prev.mix.main.mute !== main.mute) {
      this.mainMute.gain.setTargetAtTime(main.mute ? 0 : 1, t, RAMP_TC);
    }
  }

  /** FX return: mute groups that include the FX return fold into its mute. The return diffs against its own last state. */
  private applyFx(s: Readonly<AppState>, force: boolean): void {
    if (!this.fx) return;
    const fx = s.mix.fx;
    const muted = fx.returnMute || isFxGroupMuted(s.mix);
    this.fx.apply(muted === fx.returnMute ? fx : { ...fx, returnMute: muted }, force);
  }

  private applyPafl(s: Readonly<AppState>): void {
    if (!this.ctx || !this.mainToDest || !this.paflToDest) return;
    const active = anyPafl(s);
    if (active === this.meters.paflActive && this._started) return;
    this.meters.paflActive = active;
    const t = this.ctx.currentTime;
    this.mainToDest.gain.setTargetAtTime(active ? 0 : 1, t, RAMP_TC);
    this.paflToDest.gain.setTargetAtTime(active ? 1 : 0, t, RAMP_TC);
  }

  // ---- stems ----------------------------------------------------------------

  /**
   * Trim a song's stems as one group: the loudest stem peaks at SONG_PEAK_DB and
   * the rest keep their level relative to it, like mics on a real stagebox.
   */
  setSongTrim(stemIds: string[]): void {
    let peak = 0;
    for (const id of stemIds) {
      const st = this.stems.get(id);
      if (st) peak = Math.max(peak, dbToGain(st.info.peakDb));
    }
    if (peak <= 0) return;
    const trim = dbToGain(SONG_PEAK_DB) / peak;
    for (const id of stemIds) {
      const st = this.stems.get(id);
      if (st) st.trim = trim;
    }
    for (const rt of this.channels) {
      if (rt.strip && rt.stem && stemIds.includes(rt.stem.info.id)) rt.strip.setTrim(trim);
    }
  }

  async loadFiles(files: File[]): Promise<StemInfo[]> {
    const ctx = this.ensureContext();
    const infos: StemInfo[] = [];
    for (const file of files) {
      try {
        const data = await file.arrayBuffer();
        let buffer = await ctx.decodeAudioData(data);
        if (buffer.numberOfChannels > 2) buffer = firstTwoChannels(ctx, buffer);
        let peak = 0;
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          peak = Math.max(peak, peakOf(buffer.getChannelData(c)));
        }
        const id = uniqueId(file.name, this.stems);
        const info: StemInfo = {
          id,
          fileName: file.name,
          channels: buffer.numberOfChannels === 2 ? 2 : 1,
          duration: buffer.duration,
          peakDb: peak > 0 ? gainToDb(peak) : MIN_DB,
        };
        this.stems.set(id, { info, buffer, trim: trimGainForPeak(peak), faulted: null });
        infos.push(info);
      } catch (err) {
        console.warn(`[engine] could not decode ${file.name}`, err);
      }
    }
    if (infos.length) {
      const longest = this.longestStem();
      if (this.store.get().transport.duration < longest) {
        this.store.update((d) => {
          d.transport.duration = longest;
        });
      }
      // Channels already pointing at these ids (e.g. a scene recalled before
      // the audio was reloaded) get their strips now.
      if (this.ctx && this.mainIn) {
        const s = this.store.get();
        for (const ch of s.mix.channels) {
          if (ch.source === 'stem' && ch.stemId && infos.some((i) => i.id === ch.stemId)) {
            this.syncChannel(ch, null);
          }
        }
        this.syncScenario(s);
      }
    }
    return infos;
  }

  getStemInfo(id: string): StemInfo | undefined {
    return this.stems.get(id)?.info;
  }

  listStems(): StemInfo[] {
    return [...this.stems.values()].map((s) => s.info);
  }

  /** Drop a decoded stem (channels using it fall silent until reassigned). */
  removeStem(id: string): void {
    if (!this.stems.delete(id)) return;
    for (const rt of this.channels) if (rt.stem?.info.id === id) this.teardownChannel(rt);
    if (this.ctx && this.mainIn) this.syncScenario(this.store.get());
  }

  private longestStem(): number {
    let d = 0;
    for (const s of this.stems.values()) d = Math.max(d, s.info.duration);
    return d;
  }

  /** Loop/lap length: the store's duration, or the longest loaded stem. */
  private duration(): number {
    const d = this.store.get().transport.duration;
    return d > 0 ? d : this.longestStem();
  }

  // ---- transport ------------------------------------------------------------

  position(): number {
    if (!this.playing || !this.ctx) return this.pausedPos;
    const dur = this.duration();
    let pos = this.ctx.currentTime - this.originTime;
    if (dur > 0 && pos >= dur) pos = this.store.get().transport.loop ? pos % dur : dur;
    return Math.max(0, pos);
  }

  seek(seconds: number): void {
    const dur = this.duration();
    const pos = Math.max(0, dur > 0 ? Math.min(seconds, dur) : seconds);
    if (this.playing && this.ctx) {
      this.stopAllLaps();
      this.originTime = this.ctx.currentTime + 0.02 - pos;
      this.nextLapScheduled = false;
      for (const rt of this.channels) if (rt.stem) this.scheduleCurrentLap(rt);
    } else {
      this.pausedPos = pos;
    }
  }

  private play(): void {
    if (this.playing || !this.ctx) return;
    this.playing = true;
    const dur = this.duration();
    if (dur > 0 && this.pausedPos >= dur) this.pausedPos = 0;
    this.originTime = this.ctx.currentTime + 0.03 - this.pausedPos;
    this.nextLapScheduled = false;
    for (const rt of this.channels) if (rt.stem) this.scheduleCurrentLap(rt);
  }

  private pause(): void {
    if (!this.playing) return;
    this.pausedPos = this.position();
    this.playing = false;
    this.stopAllLaps();
  }

  private stopAllLaps(): void {
    for (const rt of this.channels) {
      for (const lap of rt.laps) stopSource(lap.source);
      rt.laps = [];
    }
    this.nextLapScheduled = false;
  }

  private cancelNextLap(): void {
    for (const rt of this.channels) {
      if (rt.laps.length > 1) {
        const next = rt.laps.pop()!;
        stopSource(next.source);
      }
    }
    this.nextLapScheduled = false;
  }

  /** Start this channel's stem for the lap in progress, from the current position. */
  private scheduleCurrentLap(rt: ChannelRuntime): void {
    const ctx = this.ctx;
    if (!ctx || !rt.strip || !rt.stem) return;
    const dur = this.duration();
    const now = ctx.currentTime;
    const startAt = Math.max(now, this.originTime);
    const offset = Math.max(0, now - this.originTime);
    if (dur > 0 && offset >= dur) return;
    if (offset >= rt.stem.buffer.duration) return; // this stem has already ended this lap
    this.startLap(rt, startAt, offset, this.originTime);
    if (this.nextLapScheduled) {
      this.startLap(rt, this.originTime + dur, 0, this.originTime + dur);
    }
  }

  private startLap(rt: ChannelRuntime, when: number, offset: number, originTime: number): void {
    const ctx = this.ctx;
    if (!ctx || !rt.strip || !rt.stem) return;
    const dur = this.duration();
    const src = new AudioBufferSourceNode(ctx, { buffer: rt.stem.faulted ?? rt.stem.buffer });
    src.connect(rt.strip.input);
    src.start(when, offset);
    if (dur > 0) src.stop(originTime + dur);
    const lap: Lap = { source: src, originTime };
    rt.laps.push(lap);
    src.onended = () => {
      src.disconnect();
      const i = rt.laps.indexOf(lap);
      if (i >= 0) rt.laps.splice(i, 1);
    };
  }

  private tick(): void {
    // RTA: nobody has asked for a spectrum lately (PEQ page hidden, RTA off): stop analysing.
    if (this.analyserChannel >= 0 && performance.now() - this.analyserLastUsed > SPECTRUM_IDLE_MS) {
      this.releaseAnalyser();
    }
    if (!this.playing || !this.ctx) return;
    const dur = this.duration();
    if (dur <= 0) return;
    const now = this.ctx.currentTime;
    const lapEnd = this.originTime + dur;
    const loop = this.store.get().transport.loop;

    if (loop && !this.nextLapScheduled && now >= lapEnd - LAP_LOOKAHEAD) {
      for (const rt of this.channels) if (rt.stem) this.startLap(rt, lapEnd, 0, lapEnd);
      this.nextLapScheduled = true;
    }
    if (now >= lapEnd) {
      if (loop) {
        this.originTime = lapEnd;
        this.nextLapScheduled = false;
      } else {
        // Reached the end: stop and tell the store so the UI's play button follows.
        this.playing = false;
        this.pausedPos = 0;
        this.stopAllLaps();
        if (this.store.get().transport.playing) {
          this.store.update((d) => {
            d.transport.playing = false;
          });
        }
      }
    }
  }

  // ---- scenarios --------------------------------------------------------------

  get scenarioStatus(): ScenarioStatus {
    return this._scenarioStatus;
  }

  get roomActive(): boolean {
    return this.room?.active ?? false;
  }

  onScenarioStatus(cb: (status: ScenarioStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  scenarioPhrases(): PhraseMap | null {
    return this.phraseMap;
  }

  inputPeakAtUnityDb(stemId: string): number | null {
    const st = this.stems.get(stemId);
    if (!st) return null;
    return Math.max(MIN_DB, st.info.peakDb + gainToDb(st.trim));
  }

  private setScenarioStatus(status: ScenarioStatus): void {
    if (status === this._scenarioStatus) return;
    this._scenarioStatus = status;
    for (const cb of [...this.statusListeners]) cb(status);
  }

  private syncRoom(s: Readonly<AppState>): void {
    if (!this.room) return;
    const preset = s.scenario?.room ?? null;
    const key = preset ? JSON.stringify(preset) : '';
    if (key === this.roomKey) return;
    this.roomKey = key;
    this.room.apply(preset);
  }

  scenarioGateHits(): GateHitMap | null {
    return this.gateTarget?.hits ?? null;
  }

  scenarioGateSim(settings: GateSimSettings): GateSimResult | null {
    const t = this.gateTarget;
    if (!t) return null;
    const key = JSON.stringify([settings.preamp, settings.hpf, settings.gate]);
    if (key !== this.gateSimKey || !this.gateSimResult) {
      this.gateSimResult = simulateGate(t.stem.faulted ?? t.stem.buffer, settings, t.hits, t.stem.trim);
      this.gateSimKey = key;
    }
    return this.gateSimResult;
  }

  /** A playable stem on channel `chIdx` that is still `stemId`, or null. */
  private stemOn(s: Readonly<AppState>, chIdx: number, stemId: string | null): Stem | null {
    if (!stemId) return null;
    const ch = s.mix.channels[chIdx];
    if (!ch || ch.source !== 'stem' || ch.stemId !== stemId) return null;
    return this.stems.get(stemId) ?? null;
  }

  /**
   * The stems and faults the scenario needs, or null (no scenario; or its target is not playable, which
   * is an error). Extra faults whose channel no longer plays their stem, and spills whose source is not
   * loaded, are left out.
   */
  private scenarioWant(s: Readonly<AppState>): ScenarioWant | null {
    const sc = s.scenario;
    if (!sc) return null;
    const stems: StemWant[] = [];
    const add = (stem: Stem, faults: FaultSpec[]): StemWant => {
      const usable = faults.filter((f) => f.kind !== 'spill' || this.stems.has(f.fromStemId));
      const have = stems.find((w) => w.stem === stem);
      if (have) {
        have.faults = [...have.faults, ...usable];
        return have;
      }
      const w = { stem, faults: usable };
      stems.push(w);
      return w;
    };
    let primary: StemWant | null = null;
    if (sc.target !== null) {
      const stem = this.stemOn(s, sc.target, sc.stemId);
      if (!stem) return null;
      primary = add(stem, sc.faults);
    }
    for (const ef of sc.extraFaults ?? []) {
      const stem = this.stemOn(s, ef.target, ef.stemId);
      if (stem && ef.faults.length) add(stem, ef.faults);
    }
    if (!stems.length) return null;
    const deps = new Set<Stem>();
    for (const w of stems) {
      deps.add(w.stem);
      for (const f of w.faults) if (f.kind === 'spill') deps.add(this.stems.get(f.fromStemId)!);
    }
    const key = JSON.stringify([sc.id, sc.seed, sc.target, sc.stemId, stems.map((w) => [w.stem.info.id, w.faults])]);
    return { key, primary, stems, deps: [...deps] };
  }

  /** Analyse and bake when the scenario's stems or faults change; drop every faulted copy when it ends. */
  private syncScenario(s: Readonly<AppState>): void {
    const want = this.scenarioWant(s);
    const key = want?.key ?? '';
    const deps = want?.deps ?? [];
    const idle = (): ScenarioStatus =>
      s.scenario ? (s.scenario.target === null && !s.scenario.extraFaults?.length ? 'ready' : 'error') : 'idle';
    if (key === this.scenarioKey && deps.length === this.scenarioDeps.length && deps.every((d, i) => d === this.scenarioDeps[i])) {
      if (!want) this.setScenarioStatus(idle());
      return;
    }
    this.scenarioKey = key;
    this.scenarioDeps = deps;
    const gen = ++this.scenarioGen;
    this.phraseMap = null;
    this.gateTarget = null;
    this.gateSimKey = '';
    this.gateSimResult = null;
    const old = this.faultedStems;
    this.faultedStems = [];
    for (const st of old) {
      if (!st.faulted) continue;
      st.faulted = null;
      this.swapStemLaps(st);
    }
    if (!want) {
      this.setScenarioStatus(idle());
      return;
    }
    this.setScenarioStatus('preparing');
    void this.prepareScenario(want, gen);
  }

  private async prepareScenario(want: ScenarioWant, gen: number): Promise<void> {
    try {
      // Let the UI paint "preparing" before the analysis blocks the main thread.
      await new Promise<void>((r) => setTimeout(r, 0));
      if (gen !== this.scenarioGen) return;
      const sources = { stem: (id: string) => this.stems.get(id)?.buffer ?? null };
      const baked: Array<{ stem: Stem; faulted: AudioBuffer }> = [];
      let primaryMap: PhraseAnalysis | null = null;
      let gate: GateSimTarget | null = null;
      for (const w of want.stems) {
        const clean = w.stem.buffer;
        const map: PhraseAnalysis = analysePhrases(clean);
        if (w === want.primary) primaryMap = map;
        // A spill with no level gets one from the hit analysis of both clean stems.
        const faults = w.faults.map((f): FaultSpec => {
          if (f.kind !== 'spill') return f;
          const src = this.stems.get(f.fromStemId)!;
          const hits = gateHitMap(clean, src.buffer, f);
          if (w === want.primary && !gate) gate = { stem: w.stem, hits };
          return { ...f, gainDb: hits.spillGainDb };
        });
        const faulted = faults.length ? await bakeFaults(clean, faults, map, sources) : null;
        if (gen !== this.scenarioGen) return;
        if (faulted && faulted !== clean) baked.push({ stem: w.stem, faulted });
      }
      if (gen !== this.scenarioGen) return;
      if (primaryMap && want.primary) {
        const map: PhraseAnalysis = primaryMap;
        const dips = want.primary.faults.some((f) => f.kind === 'soft-dip');
        const picked = dips ? pickSoftPhrases(map) : [];
        this.phraseMap = {
          duration: map.duration,
          phrases: map.phrases,
          // The dipped phrases are the soft ones; they no longer count as loud.
          loud: dips ? map.loud.filter((s) => !picked.includes(s)) : map.loud,
          soft: dips ? picked : map.soft,
        };
      }
      this.gateTarget = gate;
      for (const b of baked) {
        b.stem.faulted = b.faulted;
        this.faultedStems.push(b.stem);
        this.swapStemLaps(b.stem);
      }
      this.setScenarioStatus('ready');
    } catch (err) {
      console.error('[engine] scenario preparation failed', err);
      if (gen === this.scenarioGen) this.setScenarioStatus('error');
    }
  }

  /**
   * The stem's playing buffer changed: restart the laps of every channel playing it, click-free
   * (strip input fades out, laps swap at SWAP_AT, fades back to the trim). Paused: the next play picks it up.
   */
  private swapStemLaps(stem: Stem): void {
    const ctx = this.ctx;
    if (!ctx || !this.playing) return;
    const dur = this.duration();
    for (const rt of this.channels) {
      if (rt.stem !== stem || !rt.strip || !rt.laps.length) continue;
      const g = rt.strip.input.gain;
      const t = ctx.currentTime;
      const at = t + SWAP_AT;
      g.cancelScheduledValues(t);
      g.setValueAtTime(stem.trim, t);
      g.setTargetAtTime(0, t, SWAP_TC);
      for (const lap of [...rt.laps]) {
        try {
          lap.source.stop(at);
        } catch {
          /* already stopped */
        }
      }
      let origin = this.originTime;
      if (dur > 0 && at >= origin + dur) origin += dur;
      const offset = at - origin;
      if (offset >= 0 && offset < stem.buffer.duration && (dur <= 0 || offset < dur)) {
        this.startLap(rt, at, offset, origin);
      }
      if (this.nextLapScheduled && origin === this.originTime && dur > 0) {
        this.startLap(rt, origin + dur, 0, origin + dur);
      }
      g.setTargetAtTime(stem.trim, at, SWAP_TC);
    }
  }

  // ---- EQ / HPF response ------------------------------------------------------

  getEqResponse(channel: number, freqs: Float32Array, outDb: Float32Array): void {
    const ch = this.store.get().mix.channels[channel];
    outDb.fill(0);
    if (!ch || !ch.peq.on) return;
    for (let i = 0; i < 4; i++) this.addBandDb(i, ch.peq.bands[i]!, freqs, outDb);
    const n = Math.min(freqs.length, outDb.length);
    for (let i = 0; i < n; i++) if (outDb[i]! < MIN_DB) outDb[i] = MIN_DB;
  }

  getBandResponse(channel: number, band: number, freqs: Float32Array, outDb: Float32Array): void {
    const ch = this.store.get().mix.channels[channel];
    outDb.fill(0);
    const b = ch?.peq.bands[band];
    if (!ch || !ch.peq.on || !b) return;
    this.addBandDb(band, b, freqs, outDb);
    const n = Math.min(freqs.length, outDb.length);
    for (let i = 0; i < n; i++) if (outDb[i]! < MIN_DB) outDb[i] = MIN_DB;
  }

  /** Adds one band's magnitude (dB) to outDb, measured on the scratch BiquadFilterNode. */
  private addBandDb(index: number, b: PeqBand, freqs: Float32Array, outDb: Float32Array): void {
    this.ensureEqScratch();
    const n = Math.min(freqs.length, outDb.length);
    if (this.eqMag.length < freqs.length) {
      // getFrequencyResponse wants plain ArrayBuffer-backed arrays; copy once per size change.
      this.eqFreqs = new Float32Array(freqs.length);
      this.eqMag = new Float32Array(freqs.length);
      this.eqPhase = new Float32Array(freqs.length);
    }
    const f = this.eqFreqs.subarray(0, freqs.length);
    f.set(freqs);
    const mag = this.eqMag.subarray(0, freqs.length);
    const phase = this.eqPhase.subarray(0, freqs.length);
    const node = this.eqBands[index]!;
    node.type = peqBiquadType(index, b);
    node.frequency.value = b.freq;
    node.Q.value = peqBiquadQ(index, b);
    node.gain.value = b.gainDb;
    node.getFrequencyResponse(f, mag, phase);
    for (let k = 0; k < n; k++) {
      const m = mag[k]!;
      outDb[k] = outDb[k]! + (m > 0 ? 20 * Math.log10(m) : MIN_DB);
    }
  }

  getHpfResponse(channel: number, freqs: Float32Array, outDb: Float32Array): void {
    const ch = this.store.get().mix.channels[channel];
    if (!ch) {
      outDb.fill(0);
      return;
    }
    hpfResponse(ch.hpf.on, ch.hpf.freq, ch.hpf.slope, freqs, outDb, this.sampleRate);
    const n = Math.min(freqs.length, outDb.length);
    for (let i = 0; i < n; i++) if (outDb[i]! < MIN_DB) outDb[i] = MIN_DB;
  }

  // ---- RTA spectrum ------------------------------------------------------------

  getSpectrum(channel: number, outDb: Float32Array): boolean {
    const ctx = this.ctx;
    if (!ctx || !this._started) return false;
    const rt = this.channels[channel];
    if (!rt?.strip) {
      this.releaseAnalyser();
      return false;
    }
    if (!this.analyser) {
      this.analyser = new AnalyserNode(ctx, { fftSize: SPECTRUM_FFT_SIZE, smoothingTimeConstant: SPECTRUM_SMOOTHING });
      if (this.analyserData.length !== this.analyser.frequencyBinCount) {
        this.analyserData = new Float32Array(this.analyser.frequencyBinCount);
      }
    }
    if (this.analyserChannel !== channel) {
      this.releaseAnalyser();
      rt.strip.peq[3].connect(this.analyser);
      this.analyserChannel = channel;
    }
    this.analyserLastUsed = performance.now();
    this.analyser.getFloatFrequencyData(this.analyserData);
    const n = Math.min(outDb.length, this.analyserData.length);
    for (let i = 0; i < n; i++) {
      const v = this.analyserData[i]!;
      outDb[i] = Number.isFinite(v) ? v : MIN_DB;
    }
    return true;
  }

  spectrumBinHz(): number {
    return this.sampleRate / SPECTRUM_FFT_SIZE;
  }

  releaseSpectrum(): void {
    this.releaseAnalyser();
  }

  /** Channel the RTA analyser is currently tapping, or -1. Diagnostics and tests. */
  get spectrumChannel(): number {
    return this.analyserChannel;
  }

  /** Disconnect the analyser from its channel (the node itself is kept for reuse). */
  private releaseAnalyser(): void {
    if (this.analyserChannel < 0) return;
    const rt = this.channels[this.analyserChannel];
    if (rt?.strip && this.analyser) {
      try {
        rt.strip.peq[3].disconnect(this.analyser);
      } catch {
        /* strip was rebuilt; nothing to disconnect */
      }
    }
    this.analyserChannel = -1;
  }

  private ensureEqScratch(): void {
    if (this.eqCtx && this.eqCtx.sampleRate === this.sampleRate) return;
    const ctx = new OfflineAudioContext(1, 128, this.sampleRate);
    this.eqCtx = ctx;
    this.eqBands = Array.from(
      { length: 4 },
      () => new BiquadFilterNode(ctx, { type: 'peaking', frequency: 1000, gain: 0, Q: 1 }),
    );
  }
}

// ---- helpers ------------------------------------------------------------------

function stopSource(src: AudioBufferSourceNode): void {
  src.onended = null;
  try {
    src.stop();
  } catch {
    /* not started yet or already stopped */
  }
  src.disconnect();
}

function firstTwoChannels(ctx: BaseAudioContext, buffer: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(2, buffer.length, buffer.sampleRate);
  out.copyToChannel(buffer.getChannelData(0), 0);
  out.copyToChannel(buffer.getChannelData(1), 1);
  return out;
}

function uniqueId(name: string, existing: Map<string, unknown>): string {
  const base = name.replace(/[^\w.-]+/g, '_');
  let id = base;
  let n = 2;
  while (existing.has(id)) id = `${base}#${n++}`;
  return id;
}
