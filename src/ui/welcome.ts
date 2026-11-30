// First-run card.
import type { UiContext } from './context';
import { addTestSignal } from './testsignal';
import { openSongsDialog } from './songs';

export function mountWelcome(root: HTMLElement, ctx: UiContext): void {
  const hasSource = ctx.store.get().mix.channels.some((c) => c.source !== 'none');
  if (hasSource) return;

  const overlay = document.createElement('div');
  overlay.className = 'welcome';
  overlay.innerHTML = `
    <div class="welcome-card" role="dialog" aria-labelledby="welcome-title">
      <div class="phead">
        <h1 id="welcome-title" class="phead-title">Mixbench</h1>
        <button type="button" class="cbtn cbtn-plain phead-key welcome-close" aria-label="Close">×</button>
      </div>
      <div class="welcome-body">
        <p>Practice gain, HPF, EQ, gate and compression on real multitrack audio. It never leaves your computer.</p>
        <div class="welcome-actions">
          <button class="welcome-btn primary" data-action="songs">Open a song</button>
          <button class="welcome-btn" data-action="test">Try test signals</button>
        </div>
      </div>
    </div>`;
  root.appendChild(overlay);

  const close = (): void => overlay.remove();
  overlay.querySelector('[data-action=songs]')?.addEventListener('click', () => {
    close();
    openSongsDialog(ctx);
  });
  overlay.querySelector('[data-action=test]')?.addEventListener('click', () => {
    close();
    const first = addTestSignal(ctx, 'pink', { quiet: true });
    addTestSignal(ctx, 'sine', { quiet: true });
    addTestSignal(ctx, 'sweep', { quiet: true });
    if (first >= 0) ctx.store.update((d) => (d.ui.selected = first), { history: false });
  });
  overlay.querySelector('.welcome-close')?.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
}
