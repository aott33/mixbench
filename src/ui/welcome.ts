// First-run card: three steps to sound.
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
      <h1 id="welcome-title">Mixbench</h1>
      <p>Practice gain, HPF, EQ, gate and compression on real multitrack audio.</p>
      <ol>
        <li>Drop a song's zip or folder here, or press <b>Songs</b> to find free multitracks.</li>
        <li>Press <b>Play</b>. Inputs arrive quiet, like a real stagebox.</li>
        <li>Press <b>Sel</b> on a channel and raise <b>Gain</b> until peaks sit between 0 and +12.</li>
      </ol>
      <div class="welcome-actions">
        <button class="welcome-btn primary" data-action="songs">Songs…</button>
        <label class="welcome-btn">Load stems…
          <input type="file" multiple accept="audio/*,.zip" hidden data-testid="welcome-files" />
        </label>
        <label class="welcome-btn">Load folder…
          <input type="file" multiple hidden webkitdirectory />
        </label>
        <button class="welcome-btn" data-action="test">Try with test signals</button>
      </div>
      <p class="welcome-foot">Audio never leaves your computer.</p>
      <button class="welcome-close" aria-label="Close">×</button>
    </div>`;
  root.appendChild(overlay);

  const close = (): void => overlay.remove();
  overlay.querySelectorAll<HTMLInputElement>('input[type=file]').forEach((inp) =>
    inp.addEventListener('change', () => {
      const files = Array.from(inp.files ?? []);
      close();
      void ctx.loadFiles(files);
    }),
  );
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
