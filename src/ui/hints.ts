// One-off coaching hints. Currently: the "quiet first play" hint, shown once
// per session the first time Play starts with stems loaded and every stem
// channel still at Gain 0 dB (sources arrive about -12 on the meter).
import type { AppState } from '../state/model';
import type { UiContext } from './context';
import { toast } from './toast';

export const QUIET_PLAY_HINT =
  'Inputs arrive quiet, like a real stagebox. Select a channel and raise Gain until peaks hit 0 to +12 on the meter.';

/** Pure check so it can be unit tested: should the hint fire for this play start? */
export function shouldShowQuietHint(state: Readonly<AppState>): boolean {
  const stems = state.mix.channels.filter((c) => c.source === 'stem');
  if (stems.length === 0) return false;
  return stems.every((c) => c.preamp.gainDb <= 0);
}

export function mountHints(ctx: UiContext): void {
  let shownQuiet = false;
  ctx.store.subscribe((state, prev) => {
    if (shownQuiet) return;
    if (!state.transport.playing || prev.transport.playing) return;
    if (!shouldShowQuietHint(state)) return;
    shownQuiet = true;
    const first = state.mix.channels.find((c) => c.source === 'stem');
    toast(QUIET_PLAY_HINT, {
      variant: 'info',
      duration: null,
      id: 'quiet-hint',
      action: {
        label: 'Show me',
        onClick: () => {
          ctx.store.update(
            (d) => {
              if (first) d.ui.selected = first.id;
              d.ui.tab = 'preamp';
              if (d.ui.viewMode === 'mix') d.ui.viewMode = 'balanced';
            },
            { history: false },
          );
        },
      },
    });
  });
}
