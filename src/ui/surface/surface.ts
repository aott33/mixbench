// Fader surface: layer keys A-F (left, fixed), 24 channel strips of the current
// layer (scroll horizontally when they don't fit), a minimap over the strips,
// and the Main LR strip (right, fixed).
// Reads state from the store, writes via store.update(); meters from ctx.engine.meters per rAF.
//
// Strip order follows the console top to bottom: name/colour display, Mute,
// Sel, PAFL, then the meter (with Pk lamp) beside the fader. Pan lives on the
// selected-channel panel, not on the strip.
//
// Horizontal scrolling inputs: the native scrollbar under the strips, trackpad
// horizontal swipes (native), the minimap (click a cell, drag the window), and
// the mouse wheel over any non-control part of a strip (head, keys, meters,
// padding): plain or Shift+wheel both scroll the strips. Over a fader the wheel
// keeps its hover-to-adjust meaning (Shift = fine), so Shift+wheel there does
// not scroll; a horizontal-dominant swipe over a fader is left to the browser.
import './surface.css';
import type { UiContext } from '../context';
import type { AppState, ArmedKey, ChannelState, SourceKind, StripMeters } from '../../state/model';
import { clearAllPafl, togglePafl } from '../../state/pafl';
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
import { sigZone, STRIP_METERS, STRIP_METERS_LABEL, type SigZone } from '../stripmeters';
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
function led(parent: HTMLElement, label: string, title: string): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.className = `strip-led strip-led-${label.toLowerCase()}`;
  wrap.title = title;
  const lamp = document.createElement('span');
  lamp.className = 'strip-led-lamp';
  lamp.setAttribute('role', 'img');
  lamp.setAttribute('aria-label', title);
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
}

const SIG_ZONES: readonly SigZone[] = ['green', 'yellow', 'red'];

class Strip {
  readonly el: HTMLDivElement;
  readonly meterIn: Meter;
  readonly meterOut: Meter;
  /** Channel shown, or -1 for an unassigned slot. */
  chId = -1;
  /** Set by the surface's scroll culling; meters are only drawn when true. */
  visible = true;

  private readonly head: HTMLDivElement;
  private readonly numEl: HTMLDivElement;
  private readonly nameEl: HTMLDivElement;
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

    // Name / colour display.
    this.head = div('strip-head', this.el);
    this.numEl = div('strip-num', this.head);
    this.nameEl = div('strip-name', this.head);
    this.nameEl.title = 'Double-click to rename';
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
      title: 'Mute (M for the selected channel)',
      onClick: () => this.update((ch) => (ch.mute = !ch.mute)),
    });
    this.sel = createButton('Sel', {
      variant: 'sel',
      toggle: true,
      className: 'strip-sel',
      title: 'Select channel for the screen and the knob panels (1-8, then , and . to step)',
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
      title: 'Listen to this channel in the headphones (S for the selected channel)',
      onClick: () => {
        const id = this.chId;
        if (id < 0) return;
        this.ctx.store.update((d) => {
          togglePafl(d, id);
        });
      },
    });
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
    const tag = div('strip-tag', body);
    tag.textContent = 'Drop stem';
    tag.title = 'No source yet: drop a stem on the page or pick a test signal';

    // Placeholder for a slot with no channel on this layer.
    const empty = div('strip-placeholder', this.el);
    empty.textContent = 'Unassigned';
  }

  /**
   * Light the Pk / signal LEDs from the latest meter reading (rAF). The signal
   * LED carries its console zone as a class (is-green / is-yellow / is-red) so
   * desk-lights mode can colour it by level; bars mode shows it plain green.
   */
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

  /**
   * Sync DOM with channel state (null = unassigned slot). Cheap when nothing
   * changed. `groupMuted` names the active mute groups silencing the channel:
   * the Mute key then shows the "group muted" style (red outline, half lit) so
   * a volunteer sees why the channel is quiet although its own Mute is off.
   */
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
        this.numEl.textContent = '–';
        this.numEl.style.background = '';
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
      return;
    }
    if (this.chId !== ch.id) {
      this.chId = ch.id;
      this.el.dataset['channel'] = String(ch.id);
      this.numEl.textContent = String(ch.id + 1);
      this.meterIn.resetPk();
    }
    if (ch.name !== this.lastName) {
      this.lastName = ch.name;
      this.nameEl.textContent = ch.name;
    }
    if (ch.color !== this.lastColor) {
      this.lastColor = ch.color;
      this.numEl.style.background = ch.color;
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
    this.fader.set(ch.fader);
  }

  private setGroupMuted(names: string): void {
    if (names === this.lastGroupMuted) return;
    this.lastGroupMuted = names;
    this.mute.el.classList.toggle('is-group-muted', names !== '');
    this.el.classList.toggle('is-group-muted', names !== '');
    this.mute.el.title = names
      ? `Muted by mute group ${names} (soft key). This key mutes the channel on its own.`
      : 'Mute (M for the selected channel)';
  }
}

// Scratch buffers for single-channel meter draws (module level: no per-frame allocation).
const one = new Float64Array(1);
const oneHold = new Float64Array(1);

/** One minimap cell: channel number plus mute / PAFL dots. */
class MinimapCell {
  readonly el: HTMLButtonElement;
  private readonly num: HTMLSpanElement;
  private lastNum = '';
  private lastMute: boolean | null = null;
  private lastPafl: boolean | null = null;
  private lastSel: boolean | null = null;
  private lastEmpty: boolean | null = null;

  constructor(slot: number) {
    this.el = document.createElement('button');
    this.el.type = 'button';
    this.el.className = 'mm-cell';
    this.el.dataset['slot'] = String(slot);
    this.el.title = `Strip ${slot + 1}: click to scroll it into view`;
    const mute = document.createElement('i');
    mute.className = 'mm-dot mm-mute';
    const pafl = document.createElement('i');
    pafl.className = 'mm-dot mm-pafl';
    this.num = document.createElement('span');
    this.num.className = 'mm-num';
    this.el.append(mute, this.num, pafl);
  }

  render(ch: ChannelState | null, selected: boolean, groupMuted = false): void {
    const empty = ch === null;
    const num = ch ? String(ch.id + 1) : '·';
    if (num !== this.lastNum) {
      this.lastNum = num;
      this.num.textContent = num;
    }
    if (empty !== this.lastEmpty) {
      this.lastEmpty = empty;
      this.el.classList.toggle('is-empty', empty);
    }
    const mute = !!ch?.mute || (ch !== null && groupMuted);
    if (mute !== this.lastMute) {
      this.lastMute = mute;
      this.el.classList.toggle('is-muted', mute);
    }
    const pafl = !!ch?.pafl;
    if (pafl !== this.lastPafl) {
      this.lastPafl = pafl;
      this.el.classList.toggle('is-pafl', pafl);
    }
    if (selected !== this.lastSel) {
      this.lastSel = selected;
      this.el.classList.toggle('is-selected', selected);
      this.el.setAttribute('aria-current', selected ? 'true' : 'false');
    }
  }
}

export function mountSurface(regions: { surface: HTMLElement; master: HTMLElement }, ctx: UiContext): void {
  const { store } = ctx;

  // ---- surface: a key row on top (Copy / Paste / Reset, soft keys, meter style),
  //      then layer keys (left) + minimap over strips ----
  regions.surface.innerHTML = '';
  const root = div('surface', regions.surface);
  const topRow = div('surface-row', root);
  const main = div('surface-main', root);

  // Copy / Paste / Reset, as the keys above the console's layer keys: arm one,
  // then press a channel's Sel. Click arms (the key blinks) until used once or
  // disarmed (click again, Esc); press-and-hold keeps it armed for several Sel
  // presses and disarms on release.
  let clipboard: ChannelProcessing | null = null;
  const armKeys = div('arm-keys', topRow);
  armKeys.setAttribute('role', 'group');
  armKeys.setAttribute('aria-label', 'Copy, Paste and Reset channel processing');
  const ARM_TITLE: Record<Exclude<ArmedKey, null>, string> = {
    copy: 'Copy: arm, then press Sel on a channel to copy its processing (preamp, HPF, gate, PEQ, comp, pan)',
    paste: 'Paste: arm, then press Sel on a channel to paste the copied processing onto it (undoable)',
    reset: 'Reset: arm, then press Sel on a channel to reset its processing to defaults (undoable)',
  };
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
      title: ARM_TITLE[key],
    });
    b.el.dataset['testid'] = `key-${key}`;
    // Pointer down arms at once (hold mode: a second finger can press Sel keys
    // meanwhile). On release: a hold that was used disarms; a plain press on an
    // unarmed key leaves it armed (click-to-arm); a press on the armed key
    // disarms through the click handler, which keyboard activation also uses.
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
      toast(`Copied ${label} processing. Arm Paste, then press Sel on another channel.`, { variant: 'success', id: 'clipboard' });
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
      toast(`Pasted processing to ${label}`, { variant: 'success', id: 'clipboard' });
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

  // Strip meter style: bar meters or desk-style LEDs.
  const meterSeg = div('meter-seg', topRow);
  meterSeg.setAttribute('role', 'group');
  meterSeg.setAttribute('aria-label', 'Strip meters');
  meterSeg.dataset['testid'] = 'strip-meters';
  const meterLabel = document.createElement('span');
  meterLabel.className = 'meter-seg-label';
  meterLabel.textContent = 'Meters';
  meterSeg.appendChild(meterLabel);
  const meterButtons = new Map<StripMeters, HTMLButtonElement>();
  const METER_TITLE: Record<StripMeters, string> = {
    bars: 'Bar meters beside each fader',
    desk: 'Desk lights only: Pk and signal LEDs, as on the console strips',
  };
  for (const m of STRIP_METERS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = STRIP_METERS_LABEL[m];
    b.title = METER_TITLE[m];
    b.dataset['meters'] = m;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => store.update((d) => (d.ui.stripMeters = m), { history: false }));
    meterSeg.appendChild(b);
    meterButtons.set(m, b);
  }

  const layerCol = div('layer-col', main);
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
  const hint = div('layer-hint', layerCol);
  hint.innerHTML = [
    ['1-8', 'Sel'],
    [', .', 'Sel ±'],
    ['M', 'Mute'],
    ['S', 'PAFL'],
    ['[ ]', 'Layer'],
    ['Spc', 'Play'],
    ['V', 'View'],
  ]
    .map(([k, what]) => `<span><kbd>${k}</kbd> ${what}</span>`)
    .join('');

  const stripCol = div('strip-col', main);
  const minimap = div('minimap', stripCol);
  minimap.setAttribute('role', 'group');
  minimap.setAttribute('aria-label', 'Strip overview: click to scroll, drag the window');
  const mmCells = div('minimap-cells', minimap);
  const cells: MinimapCell[] = [];
  for (let i = 0; i < STRIPS_PER_LAYER; i++) {
    const c = new MinimapCell(i);
    cells.push(c);
    mmCells.appendChild(c.el);
  }
  const mmWindow = div('minimap-window', minimap);
  mmWindow.title = 'Visible strips: drag to scroll';

  const stripsEl = div('strips', stripCol);
  stripsEl.dataset['testid'] = 'strips';
  const strips: Strip[] = [];
  const stripHost: StripHost = { onSel };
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
  const paflRow = div('master-pafl-row', master);
  const paflInd = document.createElement('button');
  paflInd.type = 'button';
  paflInd.className = 'master-pafl';
  paflInd.textContent = 'PAFL';
  paflInd.title = 'Lit when the headphones hear a PAFL solo instead of Main LR. Click to clear all PAFL keys.';
  paflInd.addEventListener('click', () => store.update((d) => clearAllPafl(d)));
  paflRow.appendChild(paflInd);
  const additive = createButton('Add', {
    variant: 'plain',
    toggle: true,
    className: 'master-additive',
    title: 'PAFL additive: keys toggle independently. Off (console default): one channel at a time.',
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

  // ---- horizontal scrolling: culling, minimap window, scroll-into-view ----
  const canScroll = (): boolean => stripsEl.scrollWidth > stripsEl.clientWidth + 1;

  /** Recompute which strips are in view and move the minimap window. */
  const updateViewport = (): void => {
    const viewL = stripsEl.scrollLeft;
    const viewW = stripsEl.clientWidth;
    const viewR = viewL + viewW;
    for (const s of strips) {
      const left = s.el.offsetLeft;
      s.visible = left < viewR && left + s.el.offsetWidth > viewL;
    }
    const sw = Math.max(1, stripsEl.scrollWidth);
    const W = minimap.clientWidth;
    const scrollable = canScroll();
    minimap.classList.toggle('is-full', !scrollable);
    mmWindow.style.left = `${(viewL / sw) * W}px`;
    mmWindow.style.width = `${Math.min(W, (viewW / sw) * W)}px`;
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
    ro.observe(minimap);
  } else {
    window.addEventListener('resize', updateViewport);
  }

  // Wheel over the strips (but not over a fader, which owns its wheel) scrolls
  // horizontally. Vertical deltas are converted, so a plain mouse wheel or
  // Shift+wheel both work; horizontal-dominant deltas (trackpad swipe) are left
  // to the browser's native scrolling.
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

  // Minimap: click a cell to bring that strip into view; drag the window to scroll.
  mmCells.addEventListener('click', (ev) => {
    const cell = ev.target instanceof Element ? ev.target.closest<HTMLElement>('.mm-cell') : null;
    if (!cell) return;
    scrollSlotIntoView(Number(cell.dataset['slot']), true);
  });
  let dragStartX = 0;
  let dragStartScroll = 0;
  let dragMoved = false;
  mmWindow.addEventListener('pointerdown', (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    dragStartX = ev.clientX;
    dragStartScroll = stripsEl.scrollLeft;
    dragMoved = false;
    mmWindow.setPointerCapture(ev.pointerId);
    mmWindow.classList.add('is-dragging');
  });
  mmWindow.addEventListener('pointermove', (ev: PointerEvent) => {
    if (!mmWindow.hasPointerCapture(ev.pointerId)) return;
    const dx = ev.clientX - dragStartX;
    if (Math.abs(dx) > 2) dragMoved = true;
    if (!dragMoved) return;
    const W = Math.max(1, minimap.clientWidth);
    stripsEl.scrollLeft = dragStartScroll + dx * (stripsEl.scrollWidth / W);
  });
  const endWindowDrag = (ev: PointerEvent): void => {
    if (!mmWindow.classList.contains('is-dragging')) return;
    mmWindow.classList.remove('is-dragging');
    if (mmWindow.hasPointerCapture(ev.pointerId)) mmWindow.releasePointerCapture(ev.pointerId);
    if (!dragMoved) {
      // A click on the window counts as a click on the cell under it.
      const r = minimap.getBoundingClientRect();
      const slot = Math.floor(((ev.clientX - r.left) / Math.max(1, r.width)) * STRIPS_PER_LAYER);
      scrollSlotIntoView(Math.min(STRIPS_PER_LAYER - 1, Math.max(0, slot)), true);
    }
  };
  mmWindow.addEventListener('pointerup', endWindowDrag);
  mmWindow.addEventListener('pointercancel', endWindowDrag);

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
      const titleText = `Layer ${layerName(l)}: channels ${range} ([ and ] step layers)`;
      if (b.el.title !== titleText) b.el.title = titleText;
    }
    const anyGroupOn = st.mix.muteGroups.some((g) => g.on);
    for (let i = 0; i < STRIPS_PER_LAYER; i++) {
      const id = channelAt(layers, layer, i);
      const ch = id === null ? null : (st.mix.channels[id] ?? null);
      const selected = ch !== null && st.ui.selected === ch.id;
      const groups = ch && anyGroupOn ? groupsMuting(st.mix, ch.id) : NO_GROUPS;
      strips[i]!.render(ch, selected, groups);
      cells[i]!.render(ch, selected, groups.length > 0);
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
      for (const [m, b] of meterButtons) {
        b.classList.toggle('is-on', m === lastMeters);
        b.setAttribute('aria-pressed', String(m === lastMeters));
      }
    }
    masterMute.setActive(st.mix.main.mute);
    masterFader.set(st.mix.main.fader);
    additive.setActive(st.ui.paflAdditive);

    // Follow the selection: when it changes (keyboard, chan panel) and the
    // channel is on this layer, bring its strip into view. Switching layers
    // does not scroll unless the selected channel sits on the new layer; a
    // selection off the current layer never switches layers by itself.
    if (st.ui.selected !== lastSelected || layer !== lastLayer) {
      const layerChanged = layer !== lastLayer;
      lastSelected = st.ui.selected;
      lastLayer = layer;
      const slot = slotOf(layers, layer, st.ui.selected);
      if (slot >= 0) scrollSlotIntoView(slot, !layerChanged);
    }
  };
  render(store.get());
  store.subscribe(render);
  updateViewport();

  // ---- meters: one rAF loop, visible strips only ----
  // In desk-lights mode the bar meters are hidden; the input meter still gets
  // fed so its Pk latch (1 s hold) keeps driving the Pk LED.
  let paflShown = false;
  const tick = (): void => {
    const m = ctx.engine.meters;
    const now = performance.now();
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
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
