// Small button helpers for the console surface. Toggle buttons expose aria-pressed.
import './controls.css';

export type ButtonVariant = 'plain' | 'sel' | 'pafl' | 'mute' | 'accent';

export interface ButtonOptions {
  variant?: ButtonVariant;
  /** Mark as a toggle (aria-pressed). Visual state is set via setActive(). */
  toggle?: boolean;
  /** Small second line under the label (layer keys: "1-8"). */
  sub?: string;
  /** Accessible name for keys whose label is a glyph, or extra state the label does not carry. */
  ariaLabel?: string;
  className?: string;
  onClick?: (ev: MouseEvent) => void;
}

export interface Button {
  el: HTMLButtonElement;
  setActive(on: boolean): void;
  isActive(): boolean;
  setLabel(text: string): void;
  setDisabled(disabled: boolean): void;
}

export function createButton(label: string, opts: ButtonOptions = {}): Button {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `cbtn cbtn-${opts.variant ?? 'plain'}${opts.className ? ' ' + opts.className : ''}`;
  let labelNode: Text | HTMLSpanElement;
  if (opts.sub !== undefined) {
    el.classList.add('cbtn-stacked');
    const main = document.createElement('span');
    main.className = 'cbtn-label';
    main.textContent = label;
    const sub = document.createElement('span');
    sub.className = 'cbtn-sub';
    sub.textContent = opts.sub;
    el.append(main, sub);
    labelNode = main;
  } else {
    labelNode = document.createTextNode(label);
    el.appendChild(labelNode);
  }
  if (opts.ariaLabel) el.setAttribute('aria-label', opts.ariaLabel);
  if (opts.toggle) el.setAttribute('aria-pressed', 'false');
  if (opts.onClick) el.addEventListener('click', opts.onClick);

  let active = false;
  return {
    el,
    setActive(on: boolean) {
      if (on === active) return;
      active = on;
      el.classList.toggle('is-active', on);
      if (opts.toggle) el.setAttribute('aria-pressed', on ? 'true' : 'false');
    },
    isActive: () => active,
    setLabel(text: string) {
      if (labelNode.textContent !== text) labelNode.textContent = text;
    },
    setDisabled(disabled: boolean) {
      el.disabled = disabled;
    },
  };
}
