// First-run card: get the user to sound within seconds.
import type { UiContext } from './context';
import { TARGET_TEXT } from './meterscale';
import { addTestSignal } from './testsignal';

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
        <li>Load a folder of stems (WAV, FLAC, MP3, OGG, M4A, AIFF) or drop them anywhere on the page. The desk is labelled like a worship band; a file called Kick, OH L or LeadVox lands on that channel.</li>
        <li>Press <b>Play</b>. Inputs arrive quiet (around -12 on the meter), like a real stagebox.</li>
        <li>Press <b>Sel</b> on a channel and raise <b>Gain</b> on the Preamp tab. ${TARGET_TEXT}</li>
      </ol>
      <div class="welcome-actions">
        <label class="welcome-btn primary">Load stems…
          <input type="file" multiple accept="audio/*" hidden data-testid="welcome-files" />
        </label>
        <label class="welcome-btn">Load folder…
          <input type="file" multiple hidden webkitdirectory />
        </label>
        <button class="welcome-btn" data-action="test">Try with test signals</button>
      </div>
      <p class="welcome-foot">No stems? Free multitracks: cambridge-mt.com/ms/mtk. Audio never leaves your computer.</p>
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
  overlay.querySelector('[data-action=test]')?.addEventListener('click', () => {
    close();
    // Same path as the topbar menu: each signal lands on the first empty channel.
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
