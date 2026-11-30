// Setup screen, Layers view: pick layer A-F, touch a strip slot, choose a channel (1-48) or None.
// Reset / Copy / Paste work on the whole layer. Every change is one undo step; the surface follows.
import './setup.css';
import type { AppState } from '../../state/model';
import type { UiContext } from '../context';
import { channelAt, clampLayer, layerName, layerRangeLabel, NUM_LAYERS, STRIPS_PER_LAYER, type LayerSlot } from '../../state/layers';
import { assignLayerSlot, layerEquals, pasteLayer, resetLayer, resetSlots } from '../../state/layeredit';
import { createButton, type Button } from '../widgets/button';
import { createLearnKey } from '../learn/learn';
import { toast } from '../toast';

export interface SetupPage {
  readonly el: HTMLElement;
  update(state: Readonly<AppState>): void;
  /** Called when the page is shown. */
  focus(): void;
  /** Called when the page is hidden: closes the channel list. */
  blur(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

export function createSetupPage(ctx: UiContext): SetupPage {
  const { store } = ctx;
  const root = el('div', 'setup-page');
  root.dataset['testid'] = 'setup-page';

  const head = el('div', 'setup-head', root);
  const title = el('div', 'setup-title', head, 'Layers');
  title.appendChild(createLearnKey('setup-layers'));
  const hint = el('div', 'setup-hint', head);

  const body = el('div', 'setup-body', root);

  // ---- Layer keys A-F (same caps as the surface's layer keys) ----
  const keysCol = el('div', 'setup-layer-keys', body);
  keysCol.setAttribute('role', 'group');
  keysCol.setAttribute('aria-label', 'Layer to edit');
  const layerButtons: Button[] = [];
  for (let l = 0; l < NUM_LAYERS; l++) {
    const b = createButton(layerName(l), {
      variant: 'sel',
      toggle: true,
      sub: '',
      className: 'setup-layer-key',
      onClick: () => {
        picking = null;
        store.update((d) => (d.ui.layer = l));
        render(true);
      },
    });
    b.el.dataset['testid'] = `setup-layer-${layerName(l)}`;
    layerButtons.push(b);
    keysCol.appendChild(b.el);
  }

  // ---- Slot grid, or the channel list for the touched slot ----
  const main = el('div', 'setup-main', body);
  const grid = el('div', 'setup-grid', main);
  grid.setAttribute('role', 'group');
  grid.dataset['testid'] = 'layer-grid';
  const slotEls: HTMLButtonElement[] = [];
  for (let s = 0; s < STRIPS_PER_LAYER; s++) {
    const b = el('button', 'ls-slot', grid);
    b.type = 'button';
    b.dataset['slot'] = String(s);
    b.dataset['testid'] = 'layer-slot';
    el('span', 'ls-num', b, String(s + 1));
    el('span', 'ls-ch', b);
    el('span', 'ls-name', b);
    b.addEventListener('click', () => {
      picking = s;
      render(true);
      picker.querySelector<HTMLButtonElement>('.lp-ch.is-current, .lp-none.is-current')?.focus();
    });
    slotEls.push(b);
  }

  const picker = el('div', 'setup-picker', main);
  picker.dataset['testid'] = 'layer-picker';
  picker.hidden = true;
  const pickHead = el('div', 'lp-head', picker);
  const pickTitle = el('div', 'lp-title', pickHead);
  const noneBtn = el('button', 'cbtn cbtn-plain lp-none', pickHead, 'None');
  noneBtn.type = 'button';
  noneBtn.dataset['testid'] = 'pick-none';
  noneBtn.addEventListener('click', () => choose(null));
  const cancelBtn = el('button', 'cbtn cbtn-plain lp-cancel', pickHead, 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.dataset['testid'] = 'pick-cancel';
  cancelBtn.addEventListener('click', () => closePicker());
  const pickGrid = el('div', 'lp-grid', picker);
  const chButtons: HTMLButtonElement[] = [];
  const numChannels = store.get().mix.channels.length;
  for (let c = 0; c < numChannels; c++) {
    const b = el('button', 'lp-ch', pickGrid);
    b.type = 'button';
    b.dataset['ch'] = String(c + 1);
    b.dataset['testid'] = 'pick-ch';
    el('span', 'lp-num', b, String(c + 1));
    el('span', 'lp-name', b);
    b.addEventListener('click', () => choose(c));
    chButtons.push(b);
  }
  // Escape closes the list; stopped here so the document-level keys do not see it.
  picker.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePicker();
    }
  });

  // ---- Layer keys on the right: Reset / Copy / Paste ----
  const actions = el('div', 'setup-actions', body);
  const action = (label: string, testid: string, onClick: () => void): HTMLButtonElement => {
    const b = el('button', 'cbtn cbtn-plain setup-key', actions, label);
    b.type = 'button';
    b.dataset['testid'] = testid;
    b.addEventListener('click', onClick);
    return b;
  };
  const resetBtn = action('Reset layer', 'layer-reset', () => {
    const l = curLayer();
    picking = null;
    store.update((d) => void resetLayer(d, l), { coalesce: false });
    toast(`Layer ${layerName(l)} reset`, { variant: 'success', id: 'layers' });
  });
  const copyBtn = action('Copy layer', 'layer-copy', () => {
    const l = curLayer();
    copied = { from: l, slots: (store.get().mix.layers[l] ?? []).slice() };
    toast(`Layer ${layerName(l)} copied`, { variant: 'success', id: 'layers' });
    render(true);
  });
  const pasteBtn = action('Paste layer', 'layer-paste', () => {
    if (!copied) return;
    const l = curLayer();
    const slots = copied.slots;
    picking = null;
    store.update((d) => void pasteLayer(d, l, slots), { coalesce: false });
    toast(`Layer ${layerName(copied.from)} pasted to ${layerName(l)}`, { variant: 'success', id: 'layers' });
  });

  let picking: number | null = null;
  // Kept for the session only, like the channel Copy key.
  let copied: { from: number; slots: LayerSlot[] } | null = null;

  const curLayer = (): number => clampLayer(store.get().ui.layer);

  function choose(channel: number | null): void {
    const slot = picking;
    if (slot === null) return;
    const l = curLayer();
    picking = null;
    if (channelAt(store.get().mix.layers, l, slot) !== channel) {
      store.update((d) => void assignLayerSlot(d, l, slot, channel), { coalesce: false });
    }
    render(true);
    slotEls[slot]?.focus();
  }

  function closePicker(): void {
    const slot = picking;
    picking = null;
    render(true);
    if (slot !== null) slotEls[slot]?.focus();
  }

  let lastKey = '';
  function render(force = false): void {
    const st = store.get();
    const layer = clampLayer(st.ui.layer);
    const layers = st.mix.layers;
    const key = JSON.stringify([
      layer,
      picking,
      copied?.from ?? null,
      layers,
      st.mix.channels.map((c) => [c.name, c.color]),
      resetSlots(st, layer),
    ]);
    if (!force && key === lastKey) return;
    lastKey = key;

    for (let l = 0; l < NUM_LAYERS; l++) {
      const b = layerButtons[l]!;
      b.setActive(l === layer);
      const sub = b.el.querySelector('.cbtn-sub');
      const range = layers[l] ? layerRangeLabel(layers[l]!) : '—';
      if (sub && sub.textContent !== range) sub.textContent = range;
    }
    for (let s = 0; s < STRIPS_PER_LAYER; s++) {
      const b = slotEls[s]!;
      const id = channelAt(layers, layer, s);
      const ch = id === null ? null : (st.mix.channels[id] ?? null);
      b.classList.toggle('is-empty', ch === null);
      b.classList.toggle('is-picking', picking === s);
      b.style.setProperty('--ch', ch?.color ?? 'transparent');
      b.querySelector('.ls-ch')!.textContent = ch ? String(ch.id + 1) : '';
      b.querySelector('.ls-name')!.textContent = ch ? ch.name : 'None';
      b.setAttribute('aria-label', `Strip ${s + 1}: ${ch ? `channel ${ch.id + 1}, ${ch.name}` : 'none'}`);
    }

    const open = picking !== null;
    grid.hidden = open;
    picker.hidden = !open;
    if (open) {
      const cur = channelAt(layers, layer, picking!);
      pickTitle.textContent = `Layer ${layerName(layer)}, strip ${picking! + 1}`;
      for (let c = 0; c < chButtons.length; c++) {
        const b = chButtons[c]!;
        const ch = st.mix.channels[c];
        b.style.setProperty('--ch', ch?.color ?? 'transparent');
        b.querySelector('.lp-name')!.textContent = ch?.name ?? '';
        b.classList.toggle('is-current', cur === c);
        b.setAttribute('aria-label', `Channel ${c + 1}: ${ch?.name ?? ''}`);
      }
      noneBtn.classList.toggle('is-current', cur === null);
    }

    hint.textContent = open ? 'Choose a channel for this strip.' : 'Touch a strip to choose its channel.';
    resetBtn.disabled = layerEquals(layers[layer], resetSlots(st, layer));
    pasteBtn.disabled = copied === null;
    copyBtn.disabled = false;
  }

  render(true);
  return {
    el: root,
    update: () => render(),
    focus: () => render(true),
    blur: () => {
      if (picking !== null) {
        picking = null;
        render(true);
      }
    },
  };
}
