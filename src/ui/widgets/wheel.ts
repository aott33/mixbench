// Shared wheel handling: a mouse notch is one step; small trackpad deltas accumulate.

export const WHEEL_NOTCH = 50; // accumulated deltaY (px) per step

export interface WheelAcc {
  v: number;
}

export interface WheelLike {
  deltaY: number;
  deltaMode: number;
}

/** Number of steps (0 or 1) for this wheel event. Direction comes from deltaY. */
export function wheelSteps(e: WheelLike, acc: WheelAcc): number {
  const dy = e.deltaMode === 0 ? e.deltaY : e.deltaY * 100;
  if (dy === 0) return 0;
  if (Math.abs(dy) >= WHEEL_NOTCH) {
    acc.v = 0;
    return 1;
  }
  if (Math.sign(acc.v) !== Math.sign(dy)) acc.v = 0;
  acc.v += dy;
  if (Math.abs(acc.v) >= WHEEL_NOTCH) {
    acc.v = 0;
    return 1;
  }
  return 0;
}

/** Signed step: +1 for wheel up (increase), -1 for wheel down, 0 for not yet. */
export function wheelDir(e: WheelLike, acc: WheelAcc): -1 | 0 | 1 {
  if (wheelSteps(e, acc) === 0) return 0;
  return e.deltaY > 0 ? -1 : 1;
}

/** Tooltip text shared by hover-adjustable controls. */
export const WHEEL_HINT = 'Scroll to adjust (Shift = fine). Double-click to reset.';
