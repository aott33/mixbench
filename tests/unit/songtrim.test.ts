import { describe, expect, it } from 'vitest';
import { SONG_PEAK_DB } from '../../src/audio/testsignals';
describe('song trim constant', () => {
  it('loudest stem lands below the healthy range so gain is needed', () => {
    expect(SONG_PEAK_DB).toBeLessThan(-18);
    expect(SONG_PEAK_DB).toBeGreaterThan(-30);
  });
});
