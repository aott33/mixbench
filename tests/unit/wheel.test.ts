import { describe, expect, it } from 'vitest';
import { wheelDir, wheelSteps, type WheelAcc } from '../../src/ui/widgets/wheel';

describe('wheel', () => {
  it('one mouse notch is one step, direction from deltaY', () => {
    const acc: WheelAcc = { v: 0 };
    expect(wheelDir({ deltaY: -100, deltaMode: 0 }, acc)).toBe(1);
    expect(wheelDir({ deltaY: 100, deltaMode: 0 }, acc)).toBe(-1);
    expect(wheelDir({ deltaY: 3, deltaMode: 1 }, acc)).toBe(-1); // line mode (Firefox)
  });
  it('accumulates small trackpad deltas', () => {
    const acc: WheelAcc = { v: 0 };
    const steps = Array.from({ length: 10 }, () => wheelSteps({ deltaY: 10, deltaMode: 0 }, acc));
    expect(steps.reduce((a, b) => a + b, 0)).toBe(2);
  });
  it('resets accumulation on direction change', () => {
    const acc: WheelAcc = { v: 0 };
    wheelSteps({ deltaY: 40, deltaMode: 0 }, acc);
    expect(wheelSteps({ deltaY: -40, deltaMode: 0 }, acc)).toBe(0);
    expect(acc.v).toBe(-40);
  });
});
