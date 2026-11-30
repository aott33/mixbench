import { describe, expect, it } from 'vitest';
import { tooSmall } from '../../src/ui/smallscreen';

describe('small screen notice', () => {
  it('shows below 1100 x 640 only', () => {
    expect(tooSmall(390, 844)).toBe(true);
    expect(tooSmall(1024, 768)).toBe(true);
    expect(tooSmall(1366, 600)).toBe(true);
    expect(tooSmall(1100, 640)).toBe(false);
    expect(tooSmall(1920, 1080)).toBe(false);
  });
});
