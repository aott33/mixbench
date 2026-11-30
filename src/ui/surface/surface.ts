// Fader surface: layer keys, 24 strips of the current layer (scroll sideways; edge tabs point to muted /
// PAFL strips scrolled out of view) and Main LR.
// Reads the store, writes via store.update(); meters from ctx.engine.meters per rAF.
import { createLearnKey } from '../learn/learn';
import './surface.css';
import { onFrame } from '../frames';
import type { UiContext } from '../context';
import type { AppState, ArmedKey, ChannelState, SourceKind, StripMeters } from '../../state/model';
import { togglePafl } from '../../state/pafl';
import { groupsMuting } from '../../state/mutegroups';
import {
  channelLabel,
  copyProcessing,
  nextArmed,
  pasteProcessing,
  resetProcessing,
  type ChannelProcessing,
} from '../../state/clipboard';
import { mountSoftkeys } from '../softkeys/softkeys';
import { sigZone, type SigZone } from '../stripmeters';
import { toast } from '../toast';
import {
  channelAt,
  clampLayer,
  layerName,
  layerRangeLabel,
  NUM_LAYERS,
  slotOf,
  STRIPS_PER_LAYER,
} from '../../state/layers';
import { createButton, type Button } from '../widgets/button';
import { createFader, type Fader } from '../widgets/fader';
import { MAIN_METER_TICKS, Meter } from '../widgets/meter';

function div(cls: string, parent?: HTMLElement): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  parent?.appendChild(d);
  return d;
}

/** Small labelled LED: returns the lamp element (toggle .is-on). */
function led(parent: HTMLElement, label: string, ariaLabel: string): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.className = `strip-led strip-led-${label.toLowerCase()}`;
  const lamp = document.createElement('span');
  lamp.className = 'strip-led-lamp';
  lamp.setAttribute('role', 'img');
  lamp.setAttribute('aria-label', ariaLabel);
  const text = document.createElement('span');
  text.className = 'strip-led-label';
  text.textContent = label;
  wrap.append(lamp, text);
  parent.appendChild(wrap);
  return lamp;
}

const SOURCE_TAG: Record<SourceKind, string> = {
  none: '',
  stem: 'stem',
  pink: 'pink',
  sine: 'sine',
  sweep: 'swp',
};

/** Pixels of breathing room when a strip is scrolled into view. */
const SCROLL_PAD = 6;

/** What a strip asks the surface to do; the surface knows about armed keys. */
interface StripHost {
  /** Sel pressed on channel `id`: select it, or act on it when Copy / Paste / Reset is armed. */
  onSel(id: number): void;
  /** A strip's mute / PAFL alert state changed: the edge tabs may need redrawing. */
  onAlertChange(): void;
}

/** Why a strip should be pointed at when scrolled out of view (PAFL outranks mute). */
type StripAlert = 'pafl' | 'mute' | null;

const SIG_ZONES: readonly SigZone[] = ['green', 'yellow', 'red'];

class Strip {
  readonly el: HTMLDivElement;
  readonly meterIn: Meter;
  readonly meterOut: Meter;
  /** Channel shown, or -1 for an unassigned slot. */
  chId = -1;
  /** Set by the surface's scroll culling; meters are only drawn when true. */
  visible = true;
  /** Muted (own or group) or PAFL on: worth an edge tab when scrolled out of view. */
  alert: StripAlert = null;

  private readonly head: HTMLDivElement;
  private readonly numEl: HTMLDivElement;
  private readonly nameEl: HTMLDivElement;
  private lastStem: string | null = null;
  private readonly srcEl: HTMLSpanElement;
  private readonly mute: Button;
  private readonly sel: Button;
  private readonly pafl: Button;
  private readonly fader: Fader;
  private readonly pkLed: HTMLSpanElement;
  private readonly sigLed: HTMLSpanElement;
  private pkShown = false;
  private sigShown: SigZone = 'off';
  private editing = false;

  // Last rendered values, to avoid touching the DOM when nothing changed.
  private lastName = '';
  private lastColor = '';
  private lastSource: SourceKind | '' = '';
  private lastStereo: boolean | null = null;
  private lastSelected: boolean | null = null;
  private lastUnassigned: boolean | null = null;
  private lastGroupMuted = '';

  constructor(
    private readonly ctx: UiContext,
    readonly slot: number,
    private readonly host: StripHost,
  ) {
    this.el = div('strip');
    this.el.dataset['strip'] = String(slot);

    // Number cell over the scribble strip: the number travels with its strip, so it
    // always lines up (a row above the scrolling strips would not).
    const top = div('strip-top', this.el);
    this.numEl = div('strip-num', top);
    this.numEl.textContent = String(slot + 1);
    this.head = div('strip-head', top);
    this.nameEl = div('strip-name', this.head);
    this.nameEl.addEventListener('dblclick', () => this.beginRename());
    this.srcEl = document.createElement('span');
    this.srcEl.className = 'strip-src';
    this.head.appendChild(this.srcEl);

    // Keys: Mute, Sel, PAFL (console order).
    const keys = div('strip-keys', this.el);
    this.mute = createButton('Mute', {
      variant: 'mute',
      toggle: true,
      className: 'strip-mute',
      onClick: () => this.update((ch) => (ch.mute = !ch.mute)),
    });
    this.sel = createButton('Sel', {
      variant: 'sel',
      toggle: true,
      className: 'strip-sel',
      onClick: () => {
        const id = this.chId;
        if (id < 0) return;
        this.host.onSel(id);
      },
    });
    this.pafl = createButton('PAFL', {
      variant: 'pafl',
      toggle: true,
      className: 'strip-pafl',
      ariaLabel: 'PAFL', // the printed label hides in narrow process-view strips (lamp only)
      onClick: () => {
        const id = this.chId;
        if (id < 0) return;
        this.ctx.store.update((d) => {
          togglePafl(d, id);
        });
      },
    });
    const paflLabel = document.createElement('span');
    paflLabel.className = 'strip-pafl-label';
    paflLabel.textContent = 'PAFL';
    this.pafl.el.replaceChildren(paflLabel);
    keys.append(this.mute.el, this.sel.el, this.pafl.el);

    // Pk / signal LED pair, as beside the console's fader.
    const leds = div('strip-leds', this.el);
    this.pkLed = led(leds, 'Pk', 'Peak: input reached -3 dBFS');
    this.sigLed = led(leds, 'Sig', 'Signal present');

    // Meter + fader.
    const body = div('strip-body', this.el);
    const meters = div('strip-meters', body);
    this.meterIn = new Meter({ channels: 1, ariaLabel: 'Input meter' });
    this.meterIn.el.classList.add('strip-meter-in');
    this.meterOut = new Meter({ channels: 1, noPk: true, ariaLabel: 'Post-fader meter' });
    this.meterOut.el.classList.add('strip-meter-out');
    meters.appendChild(this.meterIn.el);
    meters.appendChild(this.meterOut.el);
    this.fader = createFader({
      ariaLabel: 'Channel fader',
      onChange: (pos) => this.update((ch) => (ch.fader = pos)),
    });
    body.appendChild(this.fader.el);

    // Placeholder for a slot with no channel on this layer.
    const empty = div('strip-placeholder', this.el);
    empty.textContent = 'Unassigned';
  }

  /** Light the Pk / signal LEDs (rAF). The signal LED carries its zone class for desk-lights mode. */
  drawLeds(inPeakDb: number, pkLit: boolean = this.meterIn.isPk()): void {
    if (pkLit !== this.pkShown) {
      this.pkShown = pkLit;
      this.pkLed.classList.toggle('is-on', pkLit);
    }
    const sig = sigZone(inPeakDb);
    if (sig !== this.sigShown) {
      this.sigShown = sig;
      this.sigLed.classList.toggle('is-on', sig !== 'off');
      for (const z of SIG_ZONES) this.sigLed.classList.toggle(`is-${z}`, sig === z);
    }
  }

  /** Pk lamp state kept by the input meter (also when the meter itself is hidden). */
  trackPk(inPeakDb: number, inHoldDb: number, now: number): void {
    one[0] = inPeakDb;
    oneHold[0] = inHoldDb;
    this.meterIn.draw(one, oneHold, now);
  }

  private update(mutate: (ch: ChannelState) => void): void {
    const id = this.chId;
    if (id < 0) return;
    this.ctx.store.update((d) => {
      const ch = d.mix.channels[id];
      if (ch) mutate(ch);
    });
  }

  private beginRename(): void {
    if (this.editing || this.chId < 0) return;
    this.editing = true;
    const input = document.createElement('input');
    input.className = 'strip-name-input';
    input.value = this.lastName;
    input.maxLength = 24;
    input.setAttribute('aria-label', 'Channel name');
    const finish = (commit: boolean): void => {
      if (!this.editing) return;
      this.editing = false;
      const name = input.value.trim();
      input.replaceWith(this.nameEl);
      if (commit && name && name !== this.lastName) {
        this.update((ch) => (ch.name = name));
      }
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') finish(true);
      else if (ev.key === 'Escape') finish(false);
      ev.stopPropagation();
    });
    input.addEventListener('blur', () => finish(true));
    this.nameEl.replaceWith(input);
    input.focus();
    input.select();
  }

  /** Sync DOM with channel state (null = unassigned). `groupMuted` names the groups silencing the channel. */
  render(ch: ChannelState | null, selected: boolean, groupMuted: readonly string[] = []): void {
    const unassigned = ch === null;
    if (unassigned !== this.lastUnassigned) {
      this.lastUnassigned = unassigned;
      this.el.classList.toggle('is-unassigned', unassigned);
      this.mute.setDisabled(unassigned);
      this.sel.setDisabled(unassigned);
      this.pafl.setDisabled(unassigned);
    }
    if (!ch) {
      if (this.chId !== -1) {
        this.chId = -1;
        delete this.el.dataset['channel'];
        this.numEl.textContent = String(this.slot + 1);
        this.head.style.setProperty('--strip-color', '#4d5460');
        this.lastColor = '';
        this.lastName = '';
        this.nameEl.textContent = 'Unassigned';
        this.srcEl.textContent = '';
        this.lastSource = '';
        this.el.classList.remove('is-empty');
        this.meterIn.resetPk();
      }
      if (this.lastSelected !== false) {
        this.lastSelected = false;
        this.el.classList.remove('is-selected');
        this.sel.setActive(false);
      }
      this.pafl.setActive(false);
      this.mute.setActive(false);
      this.setGroupMuted('');
      this.setAlert(null);
      return;
    }
    if (this.chId !== ch.id) {
      this.chId = ch.id;
      this.el.dataset['channel'] = String(ch.id);
      this.numEl.textContent = String(ch.id + 1);
      this.meterIn.resetPk();
    }
    if (ch.name !== this.lastName || ch.stemId !== this.lastStem) {
      this.lastName = ch.name;
      this.lastStem = ch.stemId;
      this.nameEl.textContent = ch.name;
    }
    if (ch.color !== this.lastColor) {
      this.lastColor = ch.color;
      this.head.style.setProperty('--strip-color', ch.color);
    }
    if (ch.source !== this.lastSource || ch.stereo !== this.lastStereo) {
      this.lastSource = ch.source;
      this.lastStereo = ch.stereo;
      this.el.classList.toggle('is-empty', ch.source === 'none');
      const tag = ch.source === 'stem' ? (ch.stereo ? 'st' : 'mono') : SOURCE_TAG[ch.source];
      this.srcEl.textContent = tag;
    }
    if (selected !== this.lastSelected) {
      this.lastSelected = selected;
      this.el.classList.toggle('is-selected', selected);
      this.sel.setActive(selected);
    }
    this.pafl.setActive(ch.pafl);
    this.mute.setActive(ch.mute);
    this.setGroupMuted(groupMuted.join(', '));
    this.setAlert(ch.pafl ? 'pafl' : ch.mute || groupMuted.length > 0 ? 'mute' : null);
    this.fader.set(ch.fader);
  }

  private setAlert(a: StripAlert): void {
    if (a === this.alert) return;
    this.alert = a;
    this.host.onAlertChange();
  }

  private setGroupMuted(names: string): void {
    if (names === this.lastGroupMuted) return;
    this.lastGroupMuted = names;
    this.mute.el.classList.toggle('is-group-muted', names !== '');
    this.el.classList.toggle('is-group-muted', names !== '');
    // The key still reads Mute; the group state goes to assistive tech only.
    if (names) this.mute.el.setAttribute('aria-label', `Mute (muted by mute group ${names})`);
    else this.mute.el.removeAttribute('aria-label');
  }
}

// Scratch buffers for single-channel meter draws (module level: no per-frame allocation).
const one = new Float64Array(1);
const oneHold = new Float64Array(1);

export function mountSurface(regions: { surface: HTMLElement; master: HTMLElement }, ctx: UiContext): void {
  const { store } = ctx;

  // ---- surface: a key row on top (Copy / Paste / Reset, soft keys, meter style),
  //      then layer keys (left) + strips ----
  regions.surface.innerHTML = '';
  const root = div('surface', regions.surface);
  const topRow = div('surface-row', root);
  const main = div('surface-main', root);

  // Copy / Paste / Reset: arm one, then press a channel's Sel. A click arms until used once;
  // press-and-hold keeps it armed for several Sel presses.
  let clipboard: ChannelProcessing | null = null;
  const armKeys = div('arm-keys', topRow);
  armKeys.setAttribute('role', 'group');
  armKeys.setAttribute('aria-label', 'Copy, Paste and Reset channel processing');
  const armButtons = new Map<Exclude<ArmedKey, null>, Button>();
  const setArmed = (v: ArmedKey): void => store.update((d) => (d.ui.armed = v), { history: false });
  let holding: ArmedKey = null; // key currently held down with the pointer
  let holdUsed = false; // a Sel was pressed during this hold
  let armedBeforeHold = false;
  let skipClick = false;
  for (const key of ['copy', 'paste', 'reset'] as const) {
    const b = createButton(key[0]!.toUpperCase() + key.slice(1), {
      variant: key === 'reset' ? 'mute' : 'accent',
      toggle: true,
      className: `arm-key arm-key-${key}`,
    });
    b.el.dataset['testid'] = `key-${key}`;
    // Pointer down arms at once. On release a used hold disarms; a plain press stays armed
    // (click-to-arm); a press on the armed key disarms through the click handler.
    b.el.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      holding = key;
      holdUsed = false;
      skipClick = false;
      armedBeforeHold = store.get().ui.armed === key;
      if (!armedBeforeHold) setArmed(key);
      try {
        b.el.setPointerCapture(ev.pointerId);
      } catch {
        // Pointer capture is a convenience; the hold still works without it.
      }
    });
    const endHold = (): void => {
      if (holding !== key) return;
      holding = null;
      if (holdUsed) {
        setArmed(null);
        skipClick = true;
      } else if (!armedBeforeHold) {
        skipClick = true; // pointerdown armed it; keep it armed
      }
    };
    b.el.addEventListener('pointerup', endHold);
    b.el.addEventListener('pointercancel', endHold);
    b.el.addEventListener('click', () => {
      if (skipClick) {
        skipClick = false;
        return;
      }
      setArmed(nextArmed(store.get().ui.armed, key));
    });
    armButtons.set(key, b);
    armKeys.appendChild(b.el);
  }

  /** Sel pressed on a channel: select it, and act on it when a key is armed. */
  const onSel = (id: number): void => {
    const armed = store.get().ui.armed;
    const ch = store.get().mix.channels[id];
    if (!armed || !ch) {
      store.update((d) => (d.ui.selected = id));
      return;
    }
    const label = channelLabel(ch);
    const done = (): void => {
      if (holding) holdUsed = true;
      else setArmed(null);
    };
    if (armed === 'copy') {
      clipboard = copyProcessing(ch);
      store.update((d) => (d.ui.selected = id), { history: false });
      toast(`Copied ${ch.name}`, { variant: 'success', id: 'clipboard' });
      done();
      return;
    }
    if (armed === 'paste') {
      if (!clipboard) {
        toast('Nothing copied yet. Arm Copy and press Sel on a channel first.', { variant: 'error', id: 'clipboard' });
        return;
      }
      const clip = clipboard;
      store.update(
        (d) => {
          const c = d.mix.channels[id];
          if (c) pasteProcessing(c, clip);
          d.ui.selected = id;
        },
        { coalesce: false },
      );
      toast(`Pasted to ${ch.name}`, { variant: 'success', id: 'clipboard' });
      done();
      return;
    }
    store.update(
      (d) => {
        const c = d.mix.channels[id];
        if (c) resetProcessing(c);
        d.ui.selected = id;
      },
      { coalesce: false },
    );
    toast(`${label} reset`, { variant: 'success', id: 'clipboard' });
    done();
  };

  // Soft keys: PFL Clear, mute groups, TAP / REC.
  const softHost = div('surface-softkeys', topRow);
  mountSoftkeys(softHost, ctx);
  // One key for the strip controls (fader, Mute, PAFL), beside the Copy row.
  const stripLearn = createLearnKey('fader', { className: 'strip-learn' });
  topRow.insertBefore(stripLearn, softHost);

  const layerCol = div('layer-col', main);
  layerCol.appendChild(createLearnKey('layers', { className: 'is-corner layer-learn' }));
  const layerKeys = div('layer-keys', layerCol);
  layerKeys.setAttribute('role', 'group');
  layerKeys.setAttribute('aria-label', 'Fader layers');
  const layerButtons: Button[] = [];
  for (let l = 0; l < NUM_LAYERS; l++) {
    const b = createButton(layerName(l), {
      variant: 'sel', // the chosen layer lights teal, as any selection does
      toggle: true,
      sub: '',
      className: 'layer-key',
      onClick: () => store.update((d) => (d.ui.layer = l)),
    });
    b.el.dataset['layer'] = String(l);
    layerButtons.push(b);
    layerKeys.appendChild(b.el);
  }
  const stripCol = div('strip-col', main);
  const stripsEl = div('strips', stripCol);
  stripsEl.dataset['testid'] = 'strips';
  const strips: Strip[] = [];
  let alertsDirty = false;
  const stripHost: StripHost = { onSel, onAlertChange: () => (alertsDirty = true) };
  for (let i = 0; i < STRIPS_PER_LAYER; i++) {
    const s = new Strip(ctx, i, stripHost);
    strips.push(s);
    stripsEl.appendChild(s.el);
  }

  // ---- master ----
  regions.master.innerHTML = '';
  const master = div('master', regions.master);
  const title = div('master-title', master);
  title.textContent = 'Main LR';
  title.appendChild(createLearnKey('mainlr'));
  const paflRow = div('master-pafl-row', master);
  const paflInd = document.createElement('div');
  paflInd.className = 'master-pafl';
  paflInd.textContent = 'PAFL';
  paflInd.setAttribute('role', 'status');
  paflInd.setAttribute('aria-label', 'PAFL off');
  paflRow.appendChild(paflInd);
  const additive = createButton('Add', {
    variant: 'plain',
    toggle: true,
    className: 'master-additive',
    ariaLabel: 'PAFL additive',
    onClick: () => store.update((d) => (d.ui.paflAdditive = !d.ui.paflAdditive)),
  });
  additive.el.dataset['testid'] = 'pafl-additive';
  paflRow.appendChild(additive.el);
  const masterMute = createButton('Mute', {
    variant: 'mute',
    toggle: true,
    className: 'master-mute',
    onClick: () => store.update((d) => (d.mix.main.mute = !d.mix.main.mute)),
  });
  master.appendChild(masterMute.el);
  const masterBody = div('master-body', master);
  // Slim meter (ticks only): the labelled Main LR LED ladder lives beside the screen (ui/meters/mainmeter.ts).
  const masterMeter = new Meter({
    channels: 2,
    ticks: true,
    labels: false,
    tickValues: MAIN_METER_TICKS,
    ariaLabel: 'Main LR meter',
  });
  const masterMeterWrap = div('master-meter-wrap', masterBody);
  masterMeterWrap.appendChild(masterMeter.el);
  const masterFader = createFader({
    ariaLabel: 'Main LR fader',
    onChange: (pos) => store.update((d) => (d.mix.main.fader = pos)),
  });
  masterBody.appendChild(masterFader.el);

  // ---- edge tabs: a muted / PAFL strip scrolled out of view gets a tab at that edge ----
  const edgeTab = (side: 'left' | 'right'): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `edge-alert edge-alert-${side}`;
    b.dataset['testid'] = `edge-alert-${side}`;
    b.hidden = true;
    stripCol.appendChild(b);
    return b;
  };
  const tabs = { left: edgeTab('left'), right: edgeTab('right') };
  // Nearest qualifying slot on each side; -1 when none. Set by updateViewport.
  const nearest = { left: -1, right: -1 };

  const describe = (pafl: number, mute: number, side: string): string => {
    const part = (n: number, what: string): string => `${n} ${what} channel${n === 1 ? '' : 's'}`;
    const what = pafl && mute ? `${part(pafl, 'PAFL')} and ${part(mute, 'muted')}` : pafl ? part(pafl, 'PAFL') : part(mute, 'muted');
    return `${what} to the ${side}`;
  };

  const setTab = (side: 'left' | 'right', pafl: number, mute: number, slot: number): void => {
    const b = tabs[side];
    nearest[side] = slot;
    const show = slot >= 0;
    if (b.hidden === show) b.hidden = !show;
    if (!show) return;
    b.classList.toggle('is-pafl', pafl > 0);
    b.classList.toggle('is-mute', pafl === 0);
    const label = describe(pafl, mute, side);
    if (b.getAttribute('aria-label') !== label) b.setAttribute('aria-label', label);
  };

  // ---- horizontal scrolling: culling, edge tabs, scroll-into-view ----
  const canScroll = (): boolean => stripsEl.scrollWidth > stripsEl.clientWidth + 1;

  /** Recompute which strips are in view (meter culling) and the edge tabs for alerts out of view. */
  const updateViewport = (): void => {
    alertsDirty = false;
    const viewL = stripsEl.scrollLeft;
    const viewR = viewL + stripsEl.clientWidth;
    const scrollable = canScroll();
    let lPafl = 0;
    let lMute = 0;
    let lSlot = -1;
    let rPafl = 0;
    let rMute = 0;
    let rSlot = -1;
    for (const s of strips) {
      const left = s.el.offsetLeft;
      const w = s.el.offsetWidth;
      s.visible = left < viewR && left + w > viewL;
      if (!scrollable || s.alert === null) continue;
      // A strip counts as off screen once its centre has left the view.
      const mid = left + w / 2;
      if (mid < viewL) {
        if (s.alert === 'pafl') lPafl++;
        else lMute++;
        lSlot = s.slot; // strips run left to right: the last one found is nearest
      } else if (mid > viewR) {
        if (s.alert === 'pafl') rPafl++;
        else rMute++;
        if (rSlot < 0) rSlot = s.slot;
      }
    }
    setTab('left', lPafl, lMute, lSlot);
    setTab('right', rPafl, rMute, rSlot);
  };

  const scrollSlotIntoView = (slot: number, smooth: boolean): void => {
    const s = strips[slot];
    if (!s) return;
    const left = s.el.offsetLeft;
    const right = left + s.el.offsetWidth;
    const viewL = stripsEl.scrollLeft;
    const viewR = viewL + stripsEl.clientWidth;
    let target: number | null = null;
    if (left < viewL + SCROLL_PAD) target = left - SCROLL_PAD;
    else if (right > viewR - SCROLL_PAD) target = right - stripsEl.clientWidth + SCROLL_PAD;
    if (target === null) return;
    stripsEl.scrollTo({ left: Math.max(0, target), behavior: smooth ? 'smooth' : 'auto' });
  };

  stripsEl.addEventListener('scroll', updateViewport, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => updateViewport());
    ro.observe(stripsEl);
  } else {
    window.addEventListener('resize', updateViewport);
  }
  for (const side of ['left', 'right'] as const) {
    tabs[side].addEventListener('click', () => {
      if (nearest[side] >= 0) scrollSlotIntoView(nearest[side], true);
    });
  }

  // Wheel over the strips (not over a fader) scrolls sideways; trackpad swipes are left to the browser.
  stripsEl.addEventListener(
    'wheel',
    (ev: WheelEvent) => {
      if (ev.target instanceof Element && ev.target.closest('.fader')) return;
      if (!canScroll()) return;
      if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
      if (ev.deltaY === 0) return;
      ev.preventDefault();
      const dy = ev.deltaMode === 1 ? ev.deltaY * 40 : ev.deltaMode === 2 ? ev.deltaY * stripsEl.clientWidth : ev.deltaY;
      stripsEl.scrollLeft += dy;
    },
    { passive: false },
  );

  // ---- state -> DOM ----
  let lastSelected = -1;
  let lastLayer = -1;
  let lastArmed: ArmedKey | undefined;
  let lastMeters: StripMeters | '' = '';
  const NO_GROUPS: readonly string[] = [];
  const render = (st: Readonly<AppState>): void => {
    const layer = clampLayer(st.ui.layer);
    const layers = st.mix.layers;
    for (let l = 0; l < NUM_LAYERS; l++) {
      const b = layerButtons[l]!;
      b.setActive(layer === l);
      const slots = layers[l];
      const range = slots ? layerRangeLabel(slots) : '—';
      const sub = b.el.querySelector('.cbtn-sub');
      if (sub && sub.textContent !== range) sub.textContent = range;
    }
    const anyGroupOn = st.mix.muteGroups.some((g) => g.on);
    for (let i = 0; i < STRIPS_PER_LAYER; i++) {
      const id = channelAt(layers, layer, i);
      const ch = id === null ? null : (st.mix.channels[id] ?? null);
      const selected = ch !== null && st.ui.selected === ch.id;
      const groups = ch && anyGroupOn ? groupsMuting(st.mix, ch.id) : NO_GROUPS;
      strips[i]!.render(ch, selected, groups);
    }
    // Armed key: lit and blinking; the strips show which key the next Sel serves.
    if (st.ui.armed !== lastArmed) {
      lastArmed = st.ui.armed;
      for (const [k, b] of armButtons) b.setActive(k === st.ui.armed);
      for (const k of ['copy', 'paste', 'reset'] as const) root.classList.toggle(`is-armed-${k}`, st.ui.armed === k);
    }
    if (st.ui.stripMeters !== lastMeters) {
      lastMeters = st.ui.stripMeters;
      root.classList.toggle('meters-desk', lastMeters === 'desk');
    }
    masterMute.setActive(st.mix.main.mute);
    masterFader.set(st.mix.main.fader);
    additive.setActive(st.ui.paflAdditive);

    // Follow the selection onto this layer; a selection off the layer never switches layers.
    if (st.ui.selected !== lastSelected || layer !== lastLayer) {
      const layerChanged = layer !== lastLayer;
      lastSelected = st.ui.selected;
      lastLayer = layer;
      const slot = slotOf(layers, layer, st.ui.selected);
      if (slot >= 0) scrollSlotIntoView(slot, !layerChanged);
    }
    if (alertsDirty) updateViewport();
  };
  render(store.get());
  store.subscribe(render);
  updateViewport();

  // ---- meters: one rAF loop, visible strips only. Hidden bar meters still feed the Pk latch. ----
  let paflShown = false;
  const tick = (now: number): void => {
    const m = ctx.engine.meters;
    const desk = lastMeters === 'desk';
    for (const s of strips) {
      if (!s.visible || s.chId < 0) continue;
      const cm = m.channels[s.chId];
      if (!cm) continue;
      s.trackPk(cm.inPeakDb, cm.inHoldDb, now);
      s.drawLeds(cm.inPeakDb);
      if (desk) continue;
      one[0] = cm.outPeakDb;
      oneHold[0] = -Infinity;
      s.meterOut.draw(one, oneHold, now);
    }
    masterMeter.draw(m.mainPeakDb, m.mainHoldDb, now);
    if (m.paflActive !== paflShown) {
      paflShown = m.paflActive;
      paflInd.classList.toggle('is-on', paflShown);
      paflInd.setAttribute('aria-label', paflShown ? 'PAFL active' : 'PAFL off');
    }
  };
  onFrame(tick);
}
