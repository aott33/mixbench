// Small button helpers for the console surface. Toggle buttons expose aria-pressed.
import './controls.css';

export type ButtonVariant = 'plain' | 'sel' | 'pafl' | 'mute' | 'accent';

export interface ButtonOptions {
  variant?: ButtonVariant;
  /** Mark as a toggle (aria-pressed). Visual state is set via setActive(). */
  toggle?: boolean;
  title?: string;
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
  el.textContent = label;
  if (opts.title) el.title = opts.title;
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
      if (el.textContent !== text) el.textContent = text;
    },
    setDisabled(disabled: boolean) {
      el.disabled = disabled;
    },
  };
}
