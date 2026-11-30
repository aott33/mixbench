// First-run card.
import type { UiContext } from './context';
import { addTestSignal } from './testsignal';
import { lastFolder, openSongsDialog, reopenLabel, reopenLastFolder } from './songs';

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
        <p>Practise gain, HPF, EQ, gate and compression on your own multitracks. Audio stays on your computer.</p>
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
  // A remembered stems folder (Chrome, Edge) gets its own key once its handle is read.
  void lastFolder?.ready().then((name) => {
    const actions = overlay.querySelector('.welcome-actions');
    if (!name || !actions || !overlay.isConnected) return;
    const b = document.createElement('button');
    b.className = 'welcome-btn';
    b.dataset['testid'] = 'welcome-reopen-folder';
    b.textContent = reopenLabel(name);
    b.addEventListener('click', () => {
      close();
      void reopenLastFolder(ctx);
    });
    actions.insertBefore(b, actions.querySelector('[data-action=test]'));
  });
  overlay.querySelector('.welcome-close')?.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
}
