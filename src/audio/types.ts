// Contract between the audio engine, worklets and UI. The UI never touches AudioNodes.
import type { CompState, GateState } from '../state/model';
import type { GateHitMap, GateSimResult, PhraseMap, ScenarioStatus } from '../scenarios/types';
import type { GateSimSettings } from './scenario/gatesim';

// ---- Worklet protocol -------------------------------------------------------

export const COMP_PROCESSOR = 'foh-compressor';
export const GATE_PROCESSOR = 'foh-gate';
export const METER_PROCESSOR = 'foh-meter';

/** main -> compressor worklet. thresholdDb here is dBFS (ChannelStrip converts from console units). */
export interface CompParamsMessage {
  type: 'params';
  params: CompState & { scHpfHz: number }; // scHpfHz <= 20 means side-chain HPF off
}
/** compressor worklet -> main, ~30 Hz. Levels in dBFS, grDb <= 0. */
export interface CompMeterMessage {
  type: 'meter';
  inDb: number; // detector level (post side-chain filter)
  grDb: number;
}

/**
 * main -> gate worklet. thresholdDb here is dBFS (ChannelStrip converts from
 * console units). hpf1Hz is the channel HPF's first-order section for the
 * 18 dB/oct slope (<= 0 off); it filters the audio before the gate.
 */
export interface GateParamsMessage {
  type: 'params';
  params: GateState & { scHpfHz: number; scLpfHz: number; hpf1Hz: number };
}
/** gate worklet -> main, ~30 Hz */
export interface GateMeterMessage {
  type: 'meter';
  open: boolean;
  grDb: number; // 0 when fully open, -depth when fully closed
}

/** meter worklet -> main, ~30 Hz. Per input channel of the node (1 or 2). */
export interface MeterMessage {
  type: 'meter';
  peakDb: number[]; // instantaneous peak since last message
  rmsDb: number[];
}

// ---- Engine API used by UI and main.ts -------------------------------------

export interface StemInfo {
  id: string;
  fileName: string;
  channels: 1 | 2;
  duration: number;
  peakDb: number; // raw file peak dBFS (before engine trim)
}

export interface ChannelMeters {
  inPeakDb: number; // post-preamp input meter, with 1.5 s hold applied in `inHoldDb`
  inHoldDb: number;
  inRmsDb: number;
  outPeakDb: number; // post-fader
  outRmsDb: number; // post-fader RMS (power sum of L and R for stereo)
  compInDb: number;
  compGrDb: number;
  gateOpen: boolean;
  gateGrDb: number;
}

export interface MeterSnapshot {
  channels: ChannelMeters[]; // length NUM_CHANNELS
  mainPeakDb: [number, number];
  mainHoldDb: [number, number];
  mainRmsDb: [number, number];
  /** PAFL bus as fed to the headphones (silent while no PAFL key is down). */
  paflPeakDb: [number, number];
  paflHoldDb: [number, number];
  paflActive: boolean;
  /** FX return (reverb) meter: post-filter, post-mute, pre-fader. */
  fxPeakDb: [number, number];
  fxHoldDb: [number, number];
}

/** FFT size of the RTA analyser (see EngineApi.getSpectrum). */
export const SPECTRUM_FFT_SIZE = 8192;
/** Number of bins getSpectrum fills: SPECTRUM_FFT_SIZE / 2. */
export const SPECTRUM_BINS = SPECTRUM_FFT_SIZE / 2;

export interface EngineApi {
  /** Create/resume the AudioContext and load worklets. Must be called from a user gesture. */
  start(): Promise<void>;
  readonly started: boolean;
  /** Decode files. Each stem is trimmed so its peak sits at -30 dBFS before the preamp. */
  loadFiles(files: File[]): Promise<StemInfo[]>;
  /** Updated in place by the engine; read it every animation frame. */
  readonly meters: MeterSnapshot;
  /** Transport position in seconds. */
  position(): number;
  seek(seconds: number): void;
  /**
   * Magnitude response in dB of the PEQ alone (4 bands, 0 dB when bypassed) for a
   * channel, as currently set in the store. Works before start() (uses an internal
   * OfflineAudioContext for filter maths). The HPF is a separate block: see getHpfResponse.
   */
  getEqResponse(channel: number, freqs: Float32Array, outDb: Float32Array): void;
  /** Magnitude response in dB of one PEQ band alone (0 dB when the PEQ is bypassed). */
  getBandResponse(channel: number, band: number, freqs: Float32Array, outDb: Float32Array): void;
  /**
   * Magnitude response in dB of the channel HPF block (12/18/24 dB/oct Butterworth
   * at the stored cutoff; 0 dB everywhere when off). Analytic, works before start().
   */
  getHpfResponse(channel: number, freqs: Float32Array, outDb: Float32Array): void;
  /**
   * Real-time analyser for the PEQ page. Fills `outDb` with up to SPECTRUM_BINS
   * magnitudes in dB (bin k is at k * spectrumBinHz()), tapped post-PEQ on
   * `channel`. The single analyser is connected lazily on the first call for a
   * channel and released when the UI stops asking (so it costs nothing while
   * the RTA is not on screen). Returns false when nothing is available yet
   * (engine not started, channel unassigned); `outDb` is then left untouched.
   */
  getSpectrum(channel: number, outDb: Float32Array): boolean;
  /** Width of one spectrum bin in Hz: sampleRate / SPECTRUM_FFT_SIZE. */
  spectrumBinHz(): number;
  /** Drop the analyser tap now (RTA switched off, PEQ page closed) instead of after the idle timeout. */
  releaseSpectrum(): void;
  // Scenario members are optional only so the FakeEngines in src/ui/*/dev.ts still compile; Engine has them all.
  /** Progress of analysing/baking the current scenario's target stem ('idle' with no scenario). */
  readonly scenarioStatus?: ScenarioStatus;
  /** Subscribe to scenarioStatus changes. Returns an unsubscribe function. */
  onScenarioStatus?(cb: (status: ScenarioStatus) => void): () => void;
  /**
   * Phrase map of the current scenario target's clean stem, or null (no target, not ready yet).
   * With a soft-dip fault, `soft` is the set of phrases the fault dips.
   */
  scenarioPhrases?(): PhraseMap | null;
  /**
   * Input meter reading (dBFS, as ChannelMeters.inPeakDb) of this stem's clean peak with the preamp
   * at 0 dB, trim and pad off. Null for an unknown stem.
   */
  inputPeakAtUnityDb?(stemId: string): number | null;
  /**
   * Snare and kick-only hits of the current scenario's spilled target (from the clean stems), the section
   * the gate simulation uses and the spill level baked. Null with no spill fault on the target, or not ready.
   */
  scenarioGateHits?(): GateHitMap | null;
  /**
   * Run the spilled target stem through `settings` (the target channel's Preamp, HPF and Gate, e.g. the
   * ChannelState itself) with the real gate kernel over the hit map's section. Takes a few tens of ms;
   * the last result is cached per settings, so calling it every check tick is fine. Null as scenarioGateHits.
   */
  scenarioGateSim?(settings: GateSimSettings): GateSimResult | null;
  /** True while a scenario room preset is colouring Main LR (not PAFL). */
  readonly roomActive?: boolean;
}
