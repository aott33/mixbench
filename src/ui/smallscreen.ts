// Mixbench is a desktop tool. Below this window size the desk does not fit, so a
// notice covers the page; it goes away as soon as the window is large enough.
export const MIN_WIDTH = 1100;
export const MIN_HEIGHT = 640;

export function tooSmall(width: number, height: number): boolean {
  return width < MIN_WIDTH || height < MIN_HEIGHT;
}

export function mountSmallScreenNotice(): void {
  const el = document.createElement('div');
  el.className = 'smallscreen';
  el.dataset['testid'] = 'smallscreen';
  el.setAttribute('role', 'alert');
  el.innerHTML = `
    <div class="smallscreen-card">
      <h1>Mixbench needs a bigger screen</h1>
      <p>Open it in Chrome on a desktop or laptop, with the window at least ${MIN_WIDTH} × ${MIN_HEIGHT} pixels.</p>
      <p class="smallscreen-now"></p>
      <button type="button" class="smallscreen-anyway">Continue anyway</button>
    </div>`;
  document.body.appendChild(el);
  const now = el.querySelector<HTMLElement>('.smallscreen-now')!;
  let dismissed = false;
  el.querySelector('.smallscreen-anyway')!.addEventListener('click', () => {
    dismissed = true;
    update();
  });
  function update(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    now.textContent = `This window is ${w} × ${h}.`;
    el.hidden = dismissed || !tooSmall(w, h);
  }
  window.addEventListener('resize', update);
  update();
}
