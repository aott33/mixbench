// One requestAnimationFrame loop for every live view (meters, graphs, LEDs, transport
// position). It runs the callbacks at about 30 fps: on a 60 Hz display every other
// frame is skipped, which halves the main-thread time spent drawing while audio plays.

export type FrameFn = (now: number) => void;

/** Shortest gap between two drawn frames (ms). 25 lands on every second 60 Hz frame. */
const MIN_INTERVAL_MS = 25;

const fns = new Set<FrameFn>();
let running = false;
let last = -Infinity;

function loop(now: number): void {
  if (now - last >= MIN_INTERVAL_MS) {
    last = now;
    for (const fn of fns) fn(now);
  }
  if (fns.size > 0) requestAnimationFrame(loop);
  else running = false;
}

/** Run `fn` on each drawn frame. Returns a function that stops it. */
export function onFrame(fn: FrameFn): () => void {
  fns.add(fn);
  if (!running) {
    running = true;
    requestAnimationFrame(loop);
  }
  return () => {
    fns.delete(fn);
  };
}
