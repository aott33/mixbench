// Soft keys: PFL Clear, one mute key per mute group, TAP and REC (disabled). Also the mute-group editor.
import { createLearnKey } from '../learn/learn';
import './softkeys.css';
import type { UiContext } from '../context';
import type { AppState } from '../../state/model';
import { clearAllPafl } from '../../state/pafl';
import {
  addMuteGroup,
  MAX_MUTE_GROUPS,
  MUTE_GROUP_NAME_MAX,
  removeMuteGroup,
  renameMuteGroup,
  setGroupChannel,
  setGroupFx,
  muteGroupTitle,
  toggleMuteGroup,
} from '../../state/mutegroups';
import { createButton, type Button } from '../widgets/button';
import { toast } from '../toast';

function div(cls: string, parent?: HTMLElement): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  parent?.appendChild(d);
  return d;
}

export function mountSoftkeys(host: HTMLElement, ctx: UiContext): void {
  const { store } = ctx;
  host.innerHTML = '';
  host.classList.add('softkeys');
  host.setAttribute('role', 'group');
  host.setAttribute('aria-label', 'Soft keys');
  host.dataset['testid'] = 'softkeys';

  const label = div('softkeys-label', host);
  label.textContent = 'Soft keys';
  const muteLearn = createLearnKey('mute');
  host.appendChild(muteLearn);

  const pflClear = createButton('PFL Clear', {
    variant: 'pafl',
    className: 'softkey softkey-pfl',
    onClick: () => store.update((d) => clearAllPafl(d), { coalesce: false }),
  });
  pflClear.el.dataset['testid'] = 'softkey-pfl-clear';
  host.appendChild(pflClear.el);
  const paflLearn = createLearnKey('pafl');
  host.appendChild(paflLearn);

  const groupHost = div('softkeys-groups', host);
  const groupKeys: Button[] = [];

  for (const name of ['TAP', 'REC'] as const) {
    const b = createButton(name, {
      variant: 'plain',
      className: 'softkey softkey-na',
      ariaLabel: `${name} (not in Mixbench yet)`,
    });
    b.setDisabled(true);
    b.el.setAttribute('aria-disabled', 'true');
    b.el.dataset['testid'] = `softkey-${name.toLowerCase()}`;
    host.appendChild(b.el);
  }

  const render = (st: Readonly<AppState>): void => {
    const groups = st.mix.muteGroups;
    while (groupKeys.length < groups.length) {
      const i = groupKeys.length;
      const b = createButton(groups[i]?.name ?? '', {
        variant: 'mute',
        toggle: true,
        className: 'softkey softkey-group',
        onClick: () =>
          store.update(
            (d) => {
              toggleMuteGroup(d.mix.muteGroups, i);
            },
            { coalesce: false },
          ),
      });
      b.el.dataset['group'] = String(i);
      groupKeys.push(b);
      groupHost.appendChild(b.el);
    }
    while (groupKeys.length > groups.length) groupKeys.pop()?.el.remove();
    groups.forEach((g, i) => {
      const b = groupKeys[i]!;
      b.setLabel(g.name);
      b.setActive(g.on);
      // The key reads the group name; the channel list goes to assistive tech.
      const t = muteGroupTitle(g);
      if (b.el.getAttribute('aria-label') !== t) b.el.setAttribute('aria-label', t);
    });
  };
  render(store.get());
  store.subscribe(render);
}

// ---- Mute-group editor -------------------------------------------------------------

/** Channels the editor lists by default: has a source, is on Layer A, or is already in the group. */
function listed(st: Readonly<AppState>, id: number, members: readonly number[]): boolean {
  return st.mix.channels[id]?.source !== 'none' || (st.mix.layers[0] ?? []).includes(id) || members.includes(id);
}

export function openMuteGroupEditor(ctx: UiContext): void {
  const { store } = ctx;
  if (document.querySelector('.mg-overlay')) return;
  const overlay = div('mg-overlay');
  overlay.dataset['testid'] = 'mutegroup-editor';
  const card = div('mg-card', overlay);
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'mg-title');
  const head = div('mg-head phead', card);
  const title = document.createElement('h2');
  title.className = 'phead-title';
  title.id = 'mg-title';
  title.textContent = 'Mute groups';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cbtn cbtn-plain phead-key mg-close';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.textContent = '×';
  head.append(title, closeBtn);
  const list = div('mg-list', card);
  const foot = div('mg-foot', card);
  const addBtn = createButton('Add group', {
    variant: 'accent',
    className: 'mg-add',
    onClick: () => {
      store.update(
        (d) => {
          if (addMuteGroup(d.mix.muteGroups) < 0) toast(`At most ${MAX_MUTE_GROUPS} mute groups.`, { variant: 'error' });
        },
        { coalesce: false },
      );
    },
  });
  addBtn.el.dataset['testid'] = 'mg-add';
  const done = createButton('Done', { variant: 'plain', className: 'mg-done', onClick: () => close() });
  // Channels with a source (or on Layer A) are listed; this reveals the rest.
  let showAll = false;
  const allLink = document.createElement('button');
  allLink.type = 'button';
  allLink.className = 'mg-showall';
  allLink.dataset['testid'] = 'mg-show-all';
  allLink.addEventListener('click', () => {
    showAll = !showAll;
    render(store.get());
  });
  foot.append(allLink, addBtn.el, done.el);

  let unsub: (() => void) | null = null;
  const close = (): void => {
    unsub?.();
    unsub = null;
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);

  // Rebuild the list on every store change unless a name field has focus
  // (typing must not be interrupted); the field commits on blur / Enter.
  let typing = false;
  const render = (st: Readonly<AppState>): void => {
    if (typing) return;
    list.innerHTML = '';
    const groups = st.mix.muteGroups;
    if (groups.length === 0) {
      const p = document.createElement('p');
      p.className = 'mg-empty';
      p.textContent = 'No mute groups.';
      list.appendChild(p);
    }
    groups.forEach((g, gi) => {
      const row = div('mg-group', list);
      row.dataset['group'] = String(gi);
      const top = div('mg-group-head', row);
      const name = document.createElement('input');
      name.className = 'mg-name';
      name.value = g.name;
      name.maxLength = MUTE_GROUP_NAME_MAX;
      name.setAttribute('aria-label', `Name of group ${gi + 1}`);
      name.placeholder = 'Name';
      const commit = (): void => {
        typing = false;
        const v = name.value;
        if (v.trim() && v.trim() !== g.name) {
          store.update(
            (d) => {
              renameMuteGroup(d.mix.muteGroups, gi, v);
            },
            { coalesce: false },
          );
        } else render(store.get());
      };
      name.addEventListener('focus', () => (typing = true));
      name.addEventListener('blur', commit);
      name.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') name.blur();
        if (e.key === 'Escape') {
          name.value = g.name;
          name.blur();
        }
      });
      const count = document.createElement('span');
      count.className = 'mg-count';
      count.textContent = `${g.channels.length} ch${g.fx ? ' + FX' : ''}`;
      const onKeyBtn = createButton('Muted', {
        variant: 'mute',
        toggle: true,
        className: 'mg-on',
        onClick: () =>
          store.update(
            (d) => {
              toggleMuteGroup(d.mix.muteGroups, gi);
            },
            { coalesce: false },
          ),
      });
      onKeyBtn.setActive(g.on);
      const remove = createButton('Remove', {
        variant: 'plain',
        className: 'mg-remove',
        onClick: () =>
          store.update(
            (d) => {
              removeMuteGroup(d.mix.muteGroups, gi);
            },
            { coalesce: false },
          ),
      });
      top.append(name, count, onKeyBtn.el, remove.el);
      const grid = div('mg-channels', row);
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', `Channels in ${g.name}`);
      // The FX return can be in a group too (first, so it is easy to find).
      const fxLab = document.createElement('label');
      fxLab.className = 'mg-ch mg-fx' + (g.fx ? ' is-in' : '');
      const fxCb = document.createElement('input');
      fxCb.type = 'checkbox';
      fxCb.checked = g.fx === true;
      fxCb.dataset['fx'] = 'true';
      fxCb.addEventListener('change', () =>
        store.update(
          (d) => {
            setGroupFx(d.mix.muteGroups, gi, fxCb.checked);
          },
          { coalesce: false },
        ),
      );
      const fxNum = document.createElement('b');
      fxNum.textContent = 'FX';
      const fxName = document.createElement('span');
      fxName.textContent = 'Return';
      fxLab.append(fxCb, fxNum, fxName);
      grid.appendChild(fxLab);
      for (const ch of st.mix.channels) {
        if (!showAll && !listed(st, ch.id, g.channels)) continue;
        const lab = document.createElement('label');
        lab.className = 'mg-ch' + (g.channels.includes(ch.id) ? ' is-in' : '') + (ch.source === 'none' ? ' is-empty' : '');
        lab.style.setProperty('--ch-color', ch.color);
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = g.channels.includes(ch.id);
        cb.dataset['channel'] = String(ch.id);
        cb.addEventListener('change', () =>
          store.update(
            (d) => {
              setGroupChannel(d.mix.muteGroups, gi, ch.id, cb.checked);
            },
            { coalesce: false },
          ),
        );
        const num = document.createElement('b');
        num.textContent = String(ch.id + 1);
        const nm = document.createElement('span');
        nm.textContent = ch.name;
        lab.append(cb, num, nm);
        grid.appendChild(lab);
      }
    });
    addBtn.setDisabled(groups.length >= MAX_MUTE_GROUPS);
    const hidden = st.mix.channels.some((c) => !listed(st, c.id, []));
    allLink.hidden = groups.length === 0 || (!hidden && !showAll);
    allLink.textContent = showAll ? 'Show fewer' : `Show all ${st.mix.channels.length}`;
  };
  render(store.get());
  unsub = store.subscribe(render);
  document.body.appendChild(overlay);
  closeBtn.focus();
}
