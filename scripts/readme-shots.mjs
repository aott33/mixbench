// Renders the README images from generated test audio (nothing real is loaded or committed).
// Usage: start a dev server (npx vite --port 5180 --bypass-lock), then
//   node scripts/readme-shots.mjs [baseUrl]
// Writes docs/screenshot.png (1920x1080 @2x) and docs/learn.png.
import { chromium } from '@playwright/test';
import { zipSync } from 'fflate';

const BASE = process.argv[2] ?? 'http://localhost:5180/';
const SR = 48000;
const SECONDS = 16;
const BPM = 112;
const BEAT = 60 / BPM;
const N = SR * SECONDS;

// Deterministic noise so renders are repeatable.
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1;

const midi = (m) => 440 * 2 ** ((m - 69) / 12);
// I-V-vi-IV in D: D A Bm G, one bar each.
const CHORDS = [[62, 66, 69], [61, 64, 69], [59, 62, 66], [59, 62, 67]];
const ROOTS = [38, 33, 35, 31];
const chordAt = (t) => Math.floor(t / (BEAT * 4)) % 4;

function render(fn) {
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) x[i] = fn(i / SR, i);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const g = 0.5 / (peak || 1); // peak about -6 dBFS
  for (let i = 0; i < N; i++) x[i] *= g;
  return x;
}

function onePole(x, a) {
  const y = new Float32Array(x.length);
  let s = 0;
  for (let i = 0; i < x.length; i++) y[i] = s += a * (x[i] - s);
  return y;
}

const kick = render((t) => {
  const p = t % BEAT;
  const f = 50 + 90 * Math.exp(-p * 40);
  return Math.sin(2 * Math.PI * f * p) * Math.exp(-p * 9);
});

const snareNoise = new Float32Array(N).map(() => rnd());
const snare = render((t, i) => {
  const beat = Math.floor(t / BEAT) % 4;
  if (beat !== 1 && beat !== 3) return 0;
  const p = t % BEAT;
  return (0.7 * snareNoise[i] + 0.6 * Math.sin(2 * Math.PI * 190 * p)) * Math.exp(-p * 18);
});

const hatSrc = new Float32Array(N).map(() => rnd());
const hatLow = onePole(hatSrc, 0.5);
const overheads = (pan) =>
  render((t, i) => {
    const p = t % (BEAT / 2);
    const hp = hatSrc[i] - hatLow[i];
    const crashP = t % (BEAT * 16);
    return pan * hp * Math.exp(-p * 30) + 0.4 * hp * Math.exp(-crashP * 1.5);
  });

const bass = render((t) => {
  const r = midi(ROOTS[chordAt(t)]);
  const p = t % (BEAT / 2);
  let s = 0;
  for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * r * h * t) / (h * h);
  return s * (0.6 + 0.4 * Math.exp(-p * 6));
});

const gtr = render((t) => {
  const p = t % (BEAT / 2);
  let s = 0;
  for (const m of CHORDS[chordAt(t)]) {
    const f = midi(m);
    for (let h = 1; h <= 8; h++) s += Math.sin(2 * Math.PI * f * h * t + h) / h;
  }
  return s * Math.exp(-p * 5);
});

const piano = render((t) => {
  const p = t % (BEAT * 2);
  let s = 0;
  for (const m of CHORDS[chordAt(t)]) {
    const f = midi(m + 12);
    for (let h = 1; h <= 5; h++) s += Math.sin(2 * Math.PI * f * h * t) * Math.exp(-p * (1 + h)) / h;
  }
  return s;
});

// Vocal-ish: a sawtooth melody shaped by two formants, with vibrato and phrase gaps.
const MELODY = [69, 71, 69, 66, 64, 66, 69, 74];
const vocRaw = new Float32Array(N);
{
  let ph = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const note = MELODY[Math.floor(t / BEAT) % MELODY.length];
    const f = midi(note) * (1 + 0.006 * Math.sin(2 * Math.PI * 5.5 * t));
    ph = (ph + f / SR) % 1;
    const phrase = (t % (BEAT * 8)) < BEAT * 7 ? 1 : 0;
    vocRaw[i] = (2 * ph - 1) * phrase;
  }
}
function bandpass(x, fc, q) {
  const w = (2 * Math.PI * fc) / SR, al = Math.sin(w) / (2 * q), c = Math.cos(w);
  const b0 = al, b2 = -al, a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
const f1 = bandpass(vocRaw, 700, 4), f2 = bandpass(vocRaw, 1200, 5), f3 = bandpass(vocRaw, 2800, 6);
const vox = render((_t, i) => f1[i] + 0.6 * f2[i] + 0.3 * f3[i] + 0.05 * vocRaw[i]);

function wav(x) {
  const buf = Buffer.alloc(44 + x.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + x.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  return new Uint8Array(buf);
}

const zip = Buffer.from(
  zipSync({
    'Test_Song/01_Kick.wav': wav(kick),
    'Test_Song/02_Snare.wav': wav(snare),
    'Test_Song/04_OH_L.wav': wav(overheads(1)),
    'Test_Song/05_OH_R.wav': wav(overheads(0.6)),
    'Test_Song/06_Bass.wav': wav(bass),
    'Test_Song/09_Gtr_1.wav': wav(gtr),
    'Test_Song/13_Piano.wav': wav(piano),
    'Test_Song/16_VOX_1.wav': wav(vox),
  }),
);

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

async function openWithSong(viewport, init) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  if (init) await page.addInitScript(init.fn, init.arg);
  await page.goto(BASE);
  await page.locator('.welcome-close').click();
  await page.getByTestId('load-files').setInputFiles([{ name: 'Test_Song.zip', mimeType: 'application/zip', buffer: zip }]);
  await page.waitForFunction(() => window.__foh.store.get().mix.channels.filter((c) => c.source === 'stem').length === 8);
  await page.locator('.toast-stack').evaluate((e) => (e.style.display = 'none')).catch(() => {});
  // Gain so the meters sit around 0 (= -18 dBFS), a mix-like fader spread.
  await page.evaluate(() => {
    const levels = { Kick: 0.74, Snare: 0.72, 'OH L': 0.62, 'OH R': 0.62, Bass: 0.72, 'Gtr 1': 0.66, Piano: 0.64, 'VOX 1': 0.78 };
    // Reverb on the vocal, a little on snare, keys and guitar (FX sends, dB).
    const sends = { Snare: -14, 'VOX 1': -6, Piano: -16, 'Gtr 1': -18 };
    window.__foh.store.update((d) => {
      for (const c of d.mix.channels) {
        if (c.source !== 'stem') continue;
        c.preamp.gainDb = 10;
        c.fader = levels[c.name] ?? 0.7;
        if (sends[c.name] !== undefined) c.fxSendDb = sends[c.name];
      }
      d.mix.channels[0].pan = 0; d.mix.channels[3].pan = -0.6; d.mix.channels[4].pan = 0.6;
      d.mix.channels[8].pan = -0.3; d.mix.channels[12].pan = 0.3;
      // VOX 1 EQ: a little low cut, presence lift.
      const v = d.mix.channels[15];
      v.hpf.on = true; v.hpf.freq = 100;
      v.peq.bands[0].gainDb = -3; v.peq.bands[0].freq = 160;
      v.peq.bands[1].gainDb = -2.5; v.peq.bands[1].freq = 350;
      v.peq.bands[2].gainDb = 3; v.peq.bands[2].freq = 3200;
      v.peq.bands[3].gainDb = 1.5; v.peq.bands[3].freq = 10000;
    });
  });
  return page;
}

// 1. Main screen: balanced view, PEQ page on VOX 1, playing with RTA.
{
  const page = await openWithSong({ width: 1920, height: 1080 });
  await page.evaluate(() => window.__foh.store.update((d) => { d.ui.selected = 15; d.ui.tab = 'peq'; d.ui.viewMode = 'balanced'; d.ui.rta = true; }));
  await page.locator('[data-testid="eq-panel"] .ep-band[data-band="2"]').click(); // HM lit amber
  await page.keyboard.press('Space');
  await page.waitForTimeout(5400); // mid-phrase on the vocal
  await page.mouse.move(0, 0);
  await page.screenshot({ path: 'docs/screenshot.png' });
  await page.close();
}


// 2. Learn panel: the Level 2 HPF lesson beside the screen, cropped to the top half.
{
  const done = {};
  for (const id of ['l1-find-your-way', 'l1-faders-mute', 'l1-pafl', 'l1-meters', 'l2-get-song', 'l2-set-gain', 'l2-gain-band'])
    done[id] = '2026-11-29T10:00:00.000Z';
  const page = await openWithSong(
    { width: 1920, height: 1080 },
    { fn: (v) => localStorage.setItem('mixbench.course.v1', v), arg: JSON.stringify({ v: 1, done, lesson: 'l2-hpf' }) },
  );
  await page.getByTestId('learn-open').click();
  await page.evaluate(() => window.__foh.store.update((d) => { d.ui.selected = 15; d.ui.tab = 'hpf'; }));
  await page.keyboard.press('Space');
  await page.waitForTimeout(5400);
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.activeElement?.blur());
  const box = await page.getByTestId('course').boundingBox();
  const h = Math.ceil(box.y + box.height + 8);
  await page.screenshot({ path: 'docs/learn.png', clip: { x: 0, y: 0, width: 1920, height: h } });
  await page.close();
}

await browser.close();
