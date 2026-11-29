import { describe, expect, it } from 'vitest';
import { formatDb, UNITY_POS } from '../../src/ui/widgets/fader';
import { formatPan } from '../../src/ui/widgets/knob';
import { isAudioFile } from '../../src/ui/surface/topbar';

describe('fader readout', () => {
  it('formats dB with sign and one decimal', () => {
    expect(formatDb(0)).toBe('0.0');
    expect(formatDb(-0.04)).toBe('0.0');
    expect(formatDb(3.46)).toBe('+3.5');
    expect(formatDb(-12.04)).toBe('-12.0');
    expect(formatDb(-Infinity)).toBe('-∞');
    expect(formatDb(-95)).toBe('-∞');
  });
  it('unity position is 75% travel', () => {
    expect(UNITY_POS).toBeCloseTo(0.75, 6);
  });
});

describe('pan readout', () => {
  it('formats centre, left and right', () => {
    expect(formatPan(0)).toBe('C');
    expect(formatPan(-0.35)).toBe('L35');
    expect(formatPan(1)).toBe('R100');
    expect(formatPan(0.004)).toBe('C');
  });
});

describe('audio file filter', () => {
  const f = (name: string, type = ''): File => new File([''], name, { type });
  it('accepts by MIME or extension and rejects sidecars', () => {
    expect(isAudioFile(f('kick.wav'))).toBe(true);
    expect(isAudioFile(f('vox.FLAC'))).toBe(true);
    expect(isAudioFile(f('x.bin', 'audio/x-foo'))).toBe(true);
    expect(isAudioFile(f('._kick.wav'))).toBe(false);
    expect(isAudioFile(f('notes.txt'))).toBe(false);
  });
});
