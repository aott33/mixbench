// "Add test signal": put a generated signal on the first empty channel and
// select it, so the user can see which strip lit up.
import { firstEmptyChannel } from '../state/assign';
import type { UiContext } from './context';
import { toast } from './toast';

export type TestKind = 'pink' | 'sine' | 'sweep';

export const TEST_SIGNAL_LABEL: Record<TestKind, string> = {
  pink: 'Pink noise',
  sine: 'Sine 1 kHz',
  sweep: 'Sweep',
};

/**
 * Add a test signal on the first empty channel and select it. Returns the
 * channel index, or -1 (and shows a toast) when the desk is full.
 */
export function addTestSignal(ctx: UiContext, kind: TestKind, opts: { quiet?: boolean } = {}): number {
  const ch = firstEmptyChannel(ctx.store.get());
  if (ch < 0) {
    toast('No empty channel. Clear a channel or load fewer stems to add a test signal.', { variant: 'error' });
    return -1;
  }
  ctx.assignTestSignal(ch, kind);
  ctx.store.update(
    (d) => {
      d.ui.selected = ch;
    },
    { history: false },
  );
  if (!opts.quiet) toast(`${TEST_SIGNAL_LABEL[kind]} on channel ${ch + 1}`, { variant: 'success' });
  return ch;
}
