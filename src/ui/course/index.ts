// Course controller: owns the panel, the lesson in progress, its events and meter
// history, and the saved progress. The top bar's Learn key and the L key toggle it.
import type { UiContext } from '../context';
import type { AppState } from '../../state/model';
import { diffEvents, type LessonEvent } from '../../course/events';
import {
  assignedChannels,
  hasSong,
  hotGain,
  LEVELS,
  LESSONS,
  lessonById,
  lessonsOf,
  lessonTask,
  levelDef,
  pickHotChannel,
  type Lesson,
  type LessonHistory,
} from '../../course/levels';
import { MeterMonitor } from '../../course/monitor';
import {
  clearDone,
  clearStoredProgress,
  emptyProgress,
  exportProgress,
  isDone,
  levelComplete,
  levelCount,
  levelUnlocked,
  loadProgress,
  markDone,
  progressFileName,
  saveProgress,
  type CourseProgress,
} from '../../course/progress';
import { toast } from '../toast';
import { openSongsDialog } from '../songs';
import { addTestSignal } from '../testsignal';
import { openLearnCard } from '../learn/learn';
import { createPanel, type PanelModel, type PanelView } from './panel';

/** Hint shows after this long with no progress on the lesson. */
export const HINT_AFTER_MS = 20_000;
const TICK_MS = 100;

interface HotChannel {
  ch: number;
  orig: number;
  set: number;
}

export interface CourseApi {
  open(): void;
  close(): void;
  toggle(): void;
  collapse(collapsed: boolean): void;
  isOpen(): boolean;
  isCollapsed(): boolean;
  selectLesson(id: string): void;
  currentLesson(): string | null;
  progress(): CourseProgress;
  /** Run the check now (tests). */
  evaluate(): void;
}

type OpenListener = (open: boolean) => void;
const openListeners = new Set<OpenListener>();
let api: CourseApi | null = null;

/** Lights the top bar key. Returns an unsubscribe function. */
export function onCourseOpen(fn: OpenListener): () => void {
  openListeners.add(fn);
  return () => openListeners.delete(fn);
}

export function toggleCoursePanel(): void {
  api?.toggle();
}

export function isCourseOpen(): boolean {
  return api?.isOpen() ?? false;
}

function downloadJson(fileName: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Mount the panel as the last column of the middle row. Returns the controller (also on window.__mixbenchCourse). */
export function mountCourse(root: HTMLElement, ctx: UiContext): CourseApi {
  const { store, engine } = ctx;
  const middle = root.querySelector<HTMLElement>('.region-middle') ?? root;
  const region = document.createElement('div');
  region.className = 'region-course';
  middle.appendChild(region);

  let progress = loadProgress();
  const monitor = new MeterMonitor(store.get().mix.channels.length);
  let open = false;
  let collapsed = false;
  let lessonId: string | null = progress.lesson ?? LESSONS[0]!.id;
  let viewLevel = lessonById(lessonId)?.level ?? 1;
  let events: LessonEvent[] = [];
  let hot: HotChannel | null = null;
  let restoring = false;
  let hintSince = 0;
  let lastHint = '';
  let renderKey = '';

  const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const lesson = (): Lesson | null => (lessonId ? (lessonById(lessonId) ?? null) : null);
  const history = (): LessonHistory => ({ events, target: hot?.ch ?? null });

  const emitOpen = (): void => {
    for (const l of openListeners) l(open);
  };

  // ---- lesson 4: one hot channel ----
  const setupHot = (): void => {
    const l = lesson();
    if (!l?.hotChannel || hot) return;
    const st = store.get();
    const ch = pickHotChannel(st);
    if (ch === null) return;
    const orig = st.mix.channels[ch]!.preamp.gainDb;
    const set = hotGain(orig);
    hot = { ch, orig, set };
    store.update((d) => (d.mix.channels[ch]!.preamp.gainDb = set), { history: false });
  };
  const restoreHot = (): void => {
    if (!hot) return;
    const { ch, orig, set } = hot;
    hot = null;
    restoring = true; // the store listener must not heat a new channel on this change
    try {
      store.update(
        (d) => {
          const c = d.mix.channels[ch];
          if (c && c.preamp.gainDb === set) c.preamp.gainDb = orig; // leave a gain the tech changed
        },
        { history: false },
      );
    } finally {
      restoring = false;
    }
  };

  const beginLesson = (): void => {
    events = [];
    hintSince = now();
    lastHint = '';
    setupHot();
  };
  const endLesson = (): void => {
    restoreHot();
  };

  // ---- model ----
  const missingFor = (l: Lesson, st: Readonly<AppState>): PanelModel['missing'] => {
    if (l.needsSong && !hasSong(st)) return 'song';
    if (assignedChannels(st).length === 0) return 'source';
    return null;
  };
  const neighbour = (dir: 1 | -1): Lesson | null => {
    const l = lesson();
    if (!l) return null;
    const i = LESSONS.indexOf(l) + dir;
    const n = LESSONS[i];
    if (!n) return null;
    return n;
  };
  // Every lesson can be opened; earlier lessons not done yet only raise a warning.
  const hasLessons = (level: number): boolean => lessonsOf(level).length > 0;
  const skippedBefore = (l: Lesson | null): number => {
    if (!l) return 0;
    return LESSONS.slice(0, LESSONS.indexOf(l)).filter((x) => !isDone(progress, x.id)).length;
  };
  const model = (st: Readonly<AppState>): PanelModel => {
    const l = lesson();
    const lv = levelDef(viewLevel) ?? LEVELS[0]!;
    const unlocked = hasLessons(viewLevel);
    const rows = lessonsOf(viewLevel).map((x) => ({ id: x.id, title: x.title, done: isDone(progress, x.id), current: x.id === l?.id }));
    const shownLesson = l && l.level === viewLevel ? l : null;
    return {
      levels: LEVELS.map((d) => ({ level: d.level, title: d.title, ...levelCount(progress, d.level), unlocked: levelUnlocked(progress, d.level), shown: d.level === viewLevel })),
      level: lv,
      unlocked,
      skipped: shownLesson ? skippedBefore(shownLesson) : 0,
      rows,
      lesson: shownLesson,
      index: shownLesson ? lessonsOf(shownLesson.level).indexOf(shownLesson) + 1 : 0,
      task: shownLesson ? lessonTask(shownLesson, st, history()) : '',
      missing: shownLesson ? missingFor(shownLesson, st) : null,
      canBack: neighbour(-1) !== null,
      canNext: neighbour(1) !== null,
    };
  };

  const view: PanelView = createPanel({
    onCollapse: (c) => ctl.collapse(c),
    onClose: () => ctl.close(),
    onLevel: (level) => {
      viewLevel = level;
      if (hasLessons(level) && lesson()?.level !== level) {
        const ls = lessonsOf(level);
        const first = ls.find((x) => !isDone(progress, x.id)) ?? ls[0];
        if (first) ctl.selectLesson(first.id);
      }
      renderFull();
    },
    onLesson: (id) => ctl.selectLesson(id),
    onBack: () => {
      const n = neighbour(-1);
      if (n) ctl.selectLesson(n.id);
    },
    onNext: () => {
      const n = neighbour(1);
      if (n) ctl.selectLesson(n.id);
    },
    onResetLesson: () => {
      const l = lesson();
      if (!l) return;
      clearDone(progress, l.id);
      saveProgress(progress);
      endLesson();
      beginLesson();
      renderFull();
    },
    onSongs: () => openSongsDialog(ctx),
    onTestSignals: () => {
      const first = addTestSignal(ctx, 'pink', { quiet: true });
      addTestSignal(ctx, 'sine', { quiet: true });
      addTestSignal(ctx, 'sweep', { quiet: true });
      if (first >= 0) store.update((d) => (d.ui.selected = first), { history: false });
    },
    onCard: (id, anchor) => openLearnCard(id, anchor),
    onExport: () => {
      const name = progressFileName();
      downloadJson(name, exportProgress(progress));
      toast(`Exported ${name}`, { variant: 'success' });
    },
    onResetProgress: () => {
      toast('Reset course progress? Every lesson goes back to Not yet.', {
        duration: null,
        id: 'course-reset',
        action: {
          label: 'Reset',
          onClick: () => {
            progress = emptyProgress();
            clearStoredProgress();
            endLesson();
            lessonId = LESSONS[0]!.id;
            viewLevel = 1;
            beginLesson();
            renderFull();
            toast('Course progress reset', { variant: 'success', id: 'course-reset' });
          },
        },
      });
    },
  });
  region.appendChild(view.el);

  const renderFull = (): void => {
    const st = store.get();
    const m = model(st);
    renderKey = JSON.stringify([m.lesson?.id, m.task, m.missing, m.canBack, m.canNext, m.rows.map((r) => r.done), viewLevel]);
    view.render(m);
    evaluate(true);
  };
  /** Re-render only when something the panel shows has changed. */
  const renderIfChanged = (): void => {
    const st = store.get();
    const m = model(st);
    const k = JSON.stringify([m.lesson?.id, m.task, m.missing, m.canBack, m.canNext, m.rows.map((r) => r.done), viewLevel]);
    if (k === renderKey) return;
    renderKey = k;
    view.render(m);
    evaluate(true);
  };

  // ---- the live check ----
  function evaluate(force = false): void {
    if (!open && !force) return;
    const l = lesson();
    if (!l) return;
    const st = store.get();
    if (missingFor(l, st) !== null) {
      view.setStatus(isDone(progress, l.id), '');
      return;
    }
    const res = l.check(st, monitor, history());
    const t = now();
    const hint = res.done ? '' : (res.hint ?? '');
    if (hint !== lastHint) {
      lastHint = hint;
      hintSince = t; // a new hint means the tech moved on; give them time again
    }
    if (res.done && markDone(progress, l.id)) {
      saveProgress(progress);
      if (levelComplete(progress, l.level)) toast(`Level ${l.level} complete`, { variant: 'success', id: 'course-level' });
      renderIfChanged(); // tick the step, unlock Next
    }
    const done = isDone(progress, l.id);
    view.setStatus(done, done ? '' : t - hintSince >= HINT_AFTER_MS ? hint : '');
  }

  const ctl: CourseApi = {
    open() {
      if (open) {
        if (collapsed) ctl.collapse(false);
        return;
      }
      open = true;
      collapsed = false;
      // Mix view has a one-line middle row; the panel needs the full row.
      if (store.get().ui.viewMode === 'mix') store.update((d) => (d.ui.viewMode = 'balanced'), { history: false });
      root.classList.add('course-open');
      root.classList.remove('course-collapsed');
      view.setCollapsed(false);
      beginLesson();
      renderFull();
      emitOpen();
    },
    close() {
      if (!open) return;
      open = false;
      endLesson();
      root.classList.remove('course-open', 'course-collapsed');
      emitOpen();
    },
    toggle() {
      if (open) ctl.close();
      else ctl.open();
    },
    collapse(c) {
      if (!open || c === collapsed) return;
      collapsed = c;
      root.classList.toggle('course-collapsed', c);
      view.setCollapsed(c);
    },
    isOpen: () => open,
    isCollapsed: () => collapsed,
    selectLesson(id) {
      const l = lessonById(id);
      if (!l) return;
      if (l.id !== lessonId) {
        endLesson();
        lessonId = l.id;
        progress.lesson = l.id;
        saveProgress(progress);
        if (open) beginLesson();
      }
      viewLevel = l.level;
      if (open) renderFull();
    },
    currentLesson: () => lessonId,
    progress: () => progress,
    evaluate: () => evaluate(true),
  };
  api = ctl;

  // Events and re-renders follow the store while a lesson is open.
  store.subscribe((st, prev) => {
    if (!open) return;
    events.push(...diffEvents(prev, st));
    if (events.length > 2000) events.splice(0, events.length - 2000);
    if (!hot && !restoring && lesson()?.hotChannel) setupHot();
    renderIfChanged();
    evaluate();
  });

  // Meter history at ~10 Hz, and the check with it.
  setInterval(() => {
    monitor.sample(now() / 1000, engine.meters, store.get().transport.playing);
    evaluate();
  }, TICK_MS);

  // L toggles the panel; Esc collapses it (after the other Esc jobs).
  window.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isTextTarget(ev.target)) return;
    if (ev.key === 'l' || ev.key === 'L') {
      ctl.toggle();
      ev.preventDefault();
    } else if (ev.key === 'Escape' && open && !collapsed) {
      ctl.collapse(true);
    }
  });

  (window as unknown as { __mixbenchCourse: CourseApi }).__mixbenchCourse = ctl;
  return ctl;
}
