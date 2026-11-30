// Top bar chip while a practice scenario or a course lesson runs with the Learn panel closed.
import type { StepInfo } from '../../course/steps';

/** How long the chip shows Done after a pass with the panel closed. */
export const RUN_CHIP_DONE_MS = 3000;

export interface RunChip {
  /** Which Learn tab the chip opens. */
  mode: 'course' | 'practice';
  /** "Practice: Boomy room" or "Lesson: Quick fixes" (truncated by the chip's CSS). */
  title: string;
  /** "Done", "Step 2 of 3, 7 s", "Step 1 of 3", "40 s" (one timed step) or ''. */
  detail: string;
  done: boolean;
}

/** Chip title. Pure for unit tests. */
export function runChipTitle(mode: 'course' | 'practice', name: string): string {
  return `${mode === 'practice' ? 'Practice' : 'Lesson'}: ${name}`;
}

/** Chip detail: Done, or the step with the seconds left while a timed step is live. Pure for unit tests. */
export function runChipDetail(done: boolean, step?: StepInfo | null): string {
  if (done) return 'Done';
  if (!step || step.phase === 'complete' || step.phase === 'failed') return '';
  const n = step.of > 1 ? `Step ${step.n} of ${step.of}` : '';
  const s = step.phase === 'live' && step.secondsLeft !== null ? `${Math.ceil(step.secondsLeft)} s` : '';
  return [n, s].filter(Boolean).join(', ');
}
