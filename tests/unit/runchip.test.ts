import { describe, expect, it } from 'vitest';
import { runChipDetail, runChipTitle } from '../../src/ui/course/runchip';

describe('Learn run chip text', () => {
  it('names the practice scenario or the lesson', () => {
    expect(runChipTitle('practice', 'Boomy room')).toBe('Practice: Boomy room');
    expect(runChipTitle('course', 'Quick fixes')).toBe('Lesson: Quick fixes');
  });

  it('shows Done, the step, and the seconds left while a timed step is live', () => {
    expect(runChipDetail(true, { n: 2, of: 3, label: 'x', secondsLeft: 4, phase: 'live' })).toBe('Done');
    expect(runChipDetail(false)).toBe('');
    expect(runChipDetail(false, { n: 2, of: 3, label: 'x', secondsLeft: 6.2, phase: 'live' })).toBe('Step 2 of 3, 7 s');
    expect(runChipDetail(false, { n: 1, of: 3, label: 'x', secondsLeft: null, phase: 'armed' })).toBe('Step 1 of 3');
    expect(runChipDetail(false, { n: 1, of: 1, label: 'x', secondsLeft: 40, phase: 'live' })).toBe('40 s');
    expect(runChipDetail(false, { n: 1, of: 1, label: 'x', secondsLeft: null, phase: 'armed' })).toBe('');
    expect(runChipDetail(false, { n: 3, of: 3, label: 'x', secondsLeft: null, phase: 'failed' })).toBe('');
  });
});
