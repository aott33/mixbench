// Dev-only harness for the live Engine (real AudioContext): stems, transport,
// meters, mute, PAFL and test signals. Driven by e2e/engine.spec.ts.
import { Engine } from '../src/audio/engine';
import { Store } from '../src/state/store';
import { sine } from '../src/audio/testsignals';
import { dbToGain } from '../src/audio/dsp/math';

declare global {
  interface Window {
    runEngineChecks(): Promise<Record<string, number | boolean>>;
  }
}

const SR = 48000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 16-bit PCM WAV File of a sine at `levelDb`, `channels` wide. */
function wavFile(name: string, channels: 1 | 2, freqHz: number, seconds: number, levelDb: number): File {
  const data = sine(SR, freqHz, seconds);
  const amp = dbToGain(levelDb);
  const frames = data.length;
  const bytes = 44 + frames * channels * 2;
  const buf = new ArrayBuffer(bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, bytes - 8, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, SR, true);
  v.setUint32(28, SR * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, frames * channels * 2, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    const s = Math.round(data[i]! * amp * 32767);
    for (let c = 0; c < channels; c++) {
      v.setInt16(o, s, true);
      o += 2;
    }
  }
  return new File([buf], name, { type: 'audio/wav' });
}

export async function runEngineChecks(): Promise<Record<string, number | boolean>> {
  const r: Record<string, number | boolean> = {};
  const store = new Store();
  const engine = new Engine(store);

  // EQ / HPF response works before start(). The HPF is reported separately from the PEQ.
  store.update((d) => {
    const ch = d.mix.channels[0]!;
    ch.hpf = { on: true, freq: 200, slope: 12 };
    ch.peq.bands[2] = { freq: 1000, gainDb: 6, q: 1, type: 'bell' };
  });
  const freqs = new Float32Array([50, 1000, 10000]);
  const resp = new Float32Array(3);
  const hpf = new Float32Array(3);
  engine.getEqResponse(0, freqs, resp);
  engine.getHpfResponse(0, freqs, hpf);
  r.eqPreStart50Db = hpf[0]!; // HPF 200 Hz at 50 Hz
  r.eqPeqOnly50Db = resp[0]!; // PEQ alone is flat there
  r.eqPreStart1kDb = resp[1]!;
  r.eqPreStart10kDb = resp[2]!;
  store.update((d) => {
    const ch = d.mix.channels[0]!;
    ch.hpf.on = false;
    ch.peq.on = false;
  });
  engine.getEqResponse(0, freqs, resp);
  engine.getHpfResponse(0, freqs, hpf);
  r.eqBypassed50Db = resp[0]! + hpf[0]!;

  r.startedBefore = engine.started;
  await engine.start();
  r.startedAfter = engine.started;

  // Decode two generated stems: mono -6 dBFS and stereo -12 dBFS, 2 s each.
  const infos = await engine.loadFiles([
    wavFile('01 Kick.wav', 1, 440, 2, -6),
    wavFile('02 Keys.wav', 2, 660, 2, -12),
  ]);
  r.stemCount = infos.length;
  r.stem0Channels = infos[0]?.channels ?? 0;
  r.stem1Channels = infos[1]?.channels ?? 0;
  r.stem0PeakDb = infos[0]?.peakDb ?? -999;
  r.stem1PeakDb = infos[1]?.peakDb ?? -999;
  r.stem0Duration = infos[0]?.duration ?? 0;
  r.storeDuration = store.get().transport.duration;

  store.update((d) => {
    const a = d.mix.channels[0]!;
    a.source = 'stem';
    a.stemId = infos[0]!.id;
    a.stereo = false;
    a.fader = 0.75;
    const b = d.mix.channels[1]!;
    b.source = 'stem';
    b.stemId = infos[1]!.id;
    b.stereo = true;
    b.fader = 0.75;
    const c = d.mix.channels[2]!;
    c.source = 'sine';
    c.fader = 0.75;
  });

  // Test signal plays without the transport. (resume() is not awaited by start(),
  // so the context state is checked once things have settled.)
  await sleep(400);
  r.contextRunning = engine.context?.state === 'running';
  r.sineInPeakDb = engine.meters.channels[2]!.inPeakDb;
  r.stemIdleInPeakDb = engine.meters.channels[0]!.inPeakDb;
  r.positionIdle = engine.position();

  // RTA spectrum on the 1 kHz sine channel (plays without the transport): the
  // loudest bin sits at 1 kHz and the analyser taps that channel; it is released
  // once nobody asks for it. Done before play so the sleeps leave the timeline alone.
  const spec = new Float32Array(4096);
  r.spectrumOk = engine.getSpectrum(2, spec);
  await sleep(250); // let the analyser's smoothing settle on real audio
  engine.getSpectrum(2, spec);
  let peakBin = 0;
  for (let i = 1; i < spec.length; i++) if (spec[i]! > spec[peakBin]!) peakBin = i;
  r.spectrumPeakHz = peakBin * engine.spectrumBinHz();
  r.spectrumPeakDb = spec[peakBin]!;
  r.spectrumChannelWhileUsed = engine.spectrumChannel;
  r.spectrumUnassigned = engine.getSpectrum(40, spec);
  await sleep(800);
  r.spectrumChannelAfterIdle = engine.spectrumChannel;

  // Play: both stems trimmed to -30 dBFS pre-preamp.
  store.update((d) => {
    d.transport.playing = true;
  });
  await sleep(600);
  r.positionAfter600ms = engine.position();
  const m0 = engine.meters.channels[0]!;
  const m1 = engine.meters.channels[1]!;
  r.ch0InPeakDb = m0.inPeakDb;
  r.ch0InHoldDb = m0.inHoldDb;
  r.ch0OutPeakDb = m0.outPeakDb;
  r.ch1InPeakDb = m1.inPeakDb;
  r.ch1OutPeakDb = m1.outPeakDb;
  r.mainPeakLDb = engine.meters.mainPeakDb[0];
  r.mainPeakRDb = engine.meters.mainPeakDb[1];
  r.paflActiveBefore = engine.meters.paflActive;
  r.paflPeakIdleDb = engine.meters.paflPeakDb[0];

  // Preamp +10 dB on ch0 moves the input meter by 10 dB.
  store.update((d) => {
    d.mix.channels[0]!.preamp.gainDb = 10;
  });
  await sleep(300);
  r.ch0InPeakAfterGainDb = engine.meters.channels[0]!.inPeakDb;

  // Mute ch0: post-fader meter drops, input meter does not. PAFL ch1 flips the flag.
  store.update((d) => {
    d.mix.channels[0]!.mute = true;
    d.mix.channels[1]!.pafl = true;
  });
  await sleep(400);
  r.ch0OutMutedDb = engine.meters.channels[0]!.outPeakDb;
  r.ch0InMutedDb = engine.meters.channels[0]!.inPeakDb;
  r.paflActiveAfter = engine.meters.paflActive;
  r.paflPeakActiveDb = engine.meters.paflPeakDb[0];

  // Pause holds position; meters fall silent.
  store.update((d) => {
    d.transport.playing = false;
  });
  await sleep(300);
  const paused = engine.position();
  await sleep(300);
  r.pausedPos = paused;
  r.pausedPosStable = Math.abs(engine.position() - paused) < 1e-9;
  r.ch1InPausedDb = engine.meters.channels[1]!.inPeakDb;

  // Seek while paused, then play and loop past the 2 s end.
  engine.seek(1.5);
  r.seekPos = engine.position();
  store.update((d) => {
    d.transport.playing = true;
  });
  await sleep(1000);
  r.positionAfterLoop = engine.position(); // ~0.5 after wrapping at 2 s
  r.ch1InAfterLoopDb = engine.meters.channels[1]!.inPeakDb;
  r.stillPlaying = store.get().transport.playing;

  // Loop off: reaches the end and the engine flips transport.playing to false.
  store.update((d) => {
    d.transport.loop = false;
  });
  engine.seek(1.7);
  await sleep(700);
  r.playingAfterEnd = store.get().transport.playing;
  r.positionAfterEnd = engine.position();

  await engine.dispose();
  return r;
}

window.runEngineChecks = runEngineChecks;

const out = document.querySelector<HTMLPreElement>('#out');
document.querySelector('#run')?.addEventListener('click', async () => {
  if (out) out.textContent = 'running...';
  try {
    const r = await runEngineChecks();
    if (out) out.textContent = JSON.stringify(r, null, 2);
  } catch (err) {
    if (out) out.textContent = String(err);
  }
});
