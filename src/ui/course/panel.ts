// Course panel view. Pure DOM; the controller in index.ts feeds it a model.
import './course.css';
import type { Lesson, LevelDef } from '../../course/levels';
import type { StepInfo } from '../../course/steps';
import { getLearnCard, type LearnCardId } from '../learn/learn';

export interface LessonRow {
  id: string;
  title: string;
  done: boolean;
  current: boolean;
}

export interface LevelRow {
  level: number;
  title: string;
  done: number;
  total: number;
  unlocked: boolean;
  shown: boolean;
}

export interface PanelModel {
  levels: LevelRow[];
  level: LevelDef;
  unlocked: boolean;
  /** Earlier lessons not done yet (shown as a warning, never blocks). */
  skipped: number;
  rows: LessonRow[];
  lesson: Lesson | null;
  /** Lesson number inside its level, 1-based. */
  index: number;
  task: string;
  /** 'song' needs stems, 'source' needs any source, null when the lesson can run. */
  missing: 'song' | 'source' | null;
  canBack: boolean;
  canNext: boolean;
}

export interface PanelHandlers {
  onCollapse(collapsed: boolean): void;
  onClose(): void;
  onLevel(level: number): void;
  onLesson(id: string): void;
  onBack(): void;
  onNext(): void;
  onResetLesson(): void;
  onSongs(): void;
  onTestSignals(): void;
  onCard(id: LearnCardId, anchor: HTMLElement): void;
  onExport(): void;
  onResetProgress(): void;
  /** Course or Practice tab picked. */
  onMode(mode: PanelMode): void;
}

/** Which tab the panel shows: the course lessons or the practice scenarios. */
export type PanelMode = 'course' | 'practice';

export interface PanelView {
  el: HTMLElement;
  render(m: PanelModel): void;
  /** `step`: a lesson with timed steps shows "Step n of m", the label and the seconds left beside the state. */
  setStatus(done: boolean, hint: string, step?: StepInfo): void;
  setCollapsed(collapsed: boolean): void;
  /** Show the Course or the Practice tab. */
  setMode(mode: PanelMode): void;
  /** Where the practice view mounts (shown only on the Practice tab). */
  practiceHost: HTMLElement;
  /** The collapsed tab's Not yet / Done line (the practice view sets it on its tab). */
  setTabState(done: boolean): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function key(label: string, cls: string, onClick: () => void, opts: { ariaLabel?: string; testid?: string } = {}): HTMLButtonElement {
  const b = el('button', `cbtn cbtn-plain ${cls}`, label);
  b.type = 'button';
  if (opts.ariaLabel) b.setAttribute('aria-label', opts.ariaLabel);
  if (opts.testid) b.dataset['testid'] = opts.testid;
  b.addEventListener('click', onClick);
  return b;
}

export function createPanel(h: PanelHandlers): PanelView {
  const root = el('aside', 'course');
  root.dataset['testid'] = 'course';
  root.setAttribute('aria-label', 'Learn');

  // Slim tab shown while collapsed.
  const tab = el('button', 'course-tab');
  tab.type = 'button';
  tab.dataset['testid'] = 'course-tab';
  tab.setAttribute('aria-label', 'Open the lesson');
  const tabText = el('span', 'course-tab-text', 'Learn');
  const tabState = el('span', 'course-tab-state', '');
  tab.append(tabText, tabState);
  tab.addEventListener('click', () => h.onCollapse(false));

  // Header: the Learn title, the Course / Practice tabs beside it, then collapse and close.
  const head = el('div', 'course-head phead');
  const title = el('span', 'course-title phead-title', 'Learn');
  const modes = el('div', 'course-modes');
  modes.setAttribute('role', 'tablist');
  modes.setAttribute('aria-label', 'Learn mode');
  const modeKeys = new Map<PanelMode, HTMLButtonElement>();
  for (const [m, label] of [['course', 'Course'], ['practice', 'Practice']] as const) {
    const b = el('button', 'course-mode', label);
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.dataset['testid'] = `course-tab-${m}`;
    b.addEventListener('click', () => h.onMode(m));
    modeKeys.set(m, b);
    modes.appendChild(b);
  }
  const collapse = key('‹', 'course-iconkey phead-key', () => h.onCollapse(true), { ariaLabel: 'Collapse', testid: 'course-collapse' });
  const close = key('×', 'course-iconkey phead-key', () => h.onClose(), { ariaLabel: 'Close', testid: 'course-close' });
  head.append(title, modes, collapse, close);

  const practiceHost = el('div', 'course-practice');
  practiceHost.dataset['testid'] = 'practice';

  const body = el('div', 'course-body');
  // One row: level keys, the level's lesson steps, then the level name and count.
  const levelRow = el('div', 'course-levelrow');
  const levels = el('div', 'course-levels');
  levels.setAttribute('role', 'tablist');
  levels.setAttribute('aria-label', 'Levels');
  const levelName = el('span', 'course-levelname');
  levelName.dataset['testid'] = 'course-level-name';
  const steps = el('div', 'course-steps');
  steps.setAttribute('role', 'tablist');
  steps.setAttribute('aria-label', 'Lessons');
  levelRow.append(levels, steps, levelName);

  const lessonBox = el('div', 'course-lesson');
  const skipNote = el('p', 'course-skip');
  skipNote.dataset['testid'] = 'course-skip';
  const lessonTitle = el('h3', 'course-lesson-title');
  lessonTitle.dataset['testid'] = 'course-lesson-title';
  const intro = el('p', 'course-intro');
  const taskP = el('p', 'course-task');
  const taskLabel = el('b', '', 'Task');
  const taskText = el('span', '');
  taskText.dataset['testid'] = 'course-task';
  taskP.append(taskLabel, ' ', taskText);

  const missingBox = el('div', 'course-missing');
  missingBox.dataset['testid'] = 'course-missing';
  const missingText = el('span', 'course-missing-text');
  const songsKey = key('Songs', 'course-key', () => h.onSongs(), { testid: 'course-songs' });
  const testKey = key('Test signals', 'course-key', () => h.onTestSignals(), { testid: 'course-test-signals' });
  missingBox.append(missingText, songsKey, testKey);

  const status = el('div', 'course-status');
  const state = el('span', 'course-state', 'Not yet');
  state.dataset['testid'] = 'course-state';
  const stepEl = el('span', 'course-stepinfo', '');
  stepEl.dataset['testid'] = 'course-stepinfo';
  stepEl.hidden = true;
  const hint = el('span', 'course-hint', '');
  hint.dataset['testid'] = 'course-hint';
  status.append(state, stepEl, hint);

  const actions = el('div', 'course-actions');
  const back = key('Back', 'course-key', () => h.onBack(), { testid: 'course-back' });
  const next = key('Next', 'course-key course-key-next', () => h.onNext(), { testid: 'course-next' });
  const cards = el('span', 'course-cards');
  const cardsLabel = el('span', 'course-cards-label', 'Card');
  const cardKeys = el('span', 'course-cards-keys');
  cards.append(cardsLabel, cardKeys);
  actions.append(back, next, cards);

  // Status and keys stay in view under the scrolling text.
  const live = el('div', 'course-live');
  live.append(status, actions);

  // The skip warning sits beside the title (it wraps under it when the title is long).
  const titleRow = el('div', 'course-titlerow');
  titleRow.append(lessonTitle, skipNote);
  lessonBox.append(titleRow, intro, taskP, missingBox);

  const locked = el('div', 'course-locked');
  locked.dataset['testid'] = 'course-locked';
  const lockedNote = el('p', 'course-locked-note');
  const lockedList = el('ul', 'course-locked-list');
  locked.append(lockedNote, lockedList);

  body.append(levelRow, lessonBox, locked);

  const foot = el('div', 'course-foot');
  const reset = key('Reset lesson', 'course-key course-key-quiet', () => h.onResetLesson(), { testid: 'course-reset-lesson' });
  const spacer = el('span', 'course-foot-spacer');
  const exp = key('Export progress', 'course-key course-key-quiet', () => h.onExport(), { testid: 'course-export' });
  const resetAll = key('Reset progress', 'course-key course-key-quiet', () => h.onResetProgress(), { testid: 'course-reset-progress' });
  foot.append(reset, spacer, exp, resetAll);

  root.append(tab, head, body, live, practiceHost, foot);

  let shownDone: boolean | null = null;
  let shownHint = '';
  let shownStep = '';
  let mode: PanelMode = 'course';
  let isCollapsed = false;
  const applyVisibility = (): void => {
    const course = mode === 'course' && !isCollapsed;
    body.hidden = !course;
    live.hidden = !course || lessonBox.hidden;
    reset.hidden = mode !== 'course' || lessonBox.hidden;
    practiceHost.hidden = isCollapsed || mode !== 'practice';
    foot.hidden = !course; // progress keys belong to the course
    for (const [m, b] of modeKeys) {
      b.classList.toggle('is-shown', m === mode);
      b.setAttribute('aria-selected', String(m === mode));
    }
  };
  const setTabState = (done: boolean): void => {
    tabState.textContent = done ? 'Done' : 'Not yet';
    tabState.classList.toggle('is-done', done);
  };
  applyVisibility();

  return {
    el: root,
    render(m) {
      levels.innerHTML = '';
      for (const lv of m.levels) {
        const b = el('button', 'course-level');
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(lv.shown));
        b.classList.toggle('is-shown', lv.shown);
        // Levels after an unfinished one are dimmed as a hint, but still open.
        b.classList.toggle('is-ahead', !lv.unlocked);
        b.classList.toggle('is-complete', lv.total > 0 && lv.done === lv.total);
        b.dataset['testid'] = `course-level-${lv.level}`;
        b.setAttribute('aria-label', `Level ${lv.level} ${lv.title}${lv.total ? ` (${lv.done} of ${lv.total} done)` : ''}${lv.unlocked ? '' : ' (earlier level not done)'}`);
        b.textContent = String(lv.level);
        b.addEventListener('click', () => h.onLevel(lv.level));
        levels.appendChild(b);
      }
      const shown = m.levels.find((l) => l.shown);
      levelName.textContent = shown && shown.total > 0 ? `${m.level.title} ${shown.done}/${shown.total}` : m.level.title;

      lessonBox.hidden = !m.unlocked || !m.lesson;
      skipNote.hidden = m.skipped === 0;
      skipNote.textContent =
        m.skipped === 1
          ? '1 earlier lesson is not done yet. You can carry on.'
          : `${m.skipped} earlier lessons are not done yet. You can carry on.`;
      applyVisibility();
      locked.hidden = m.unlocked && !!m.lesson;
      steps.hidden = !m.unlocked || m.rows.length === 0;

      if (!m.unlocked || !m.lesson) {
        lockedNote.textContent = m.unlocked ? m.level.summary : m.rows.length > 0 ? `Finish level ${m.level.level - 1} first.` : m.level.summary;
        lockedList.innerHTML = '';
        for (const r of m.rows) lockedList.appendChild(el('li', '', r.title));
        return;
      }

      steps.innerHTML = '';
      for (const r of m.rows) {
        const b = el('button', 'course-step');
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(r.current));
        b.classList.toggle('is-current', r.current);
        b.classList.toggle('is-done', r.done);
        b.dataset['testid'] = `course-step-${r.id}`;
        b.setAttribute('aria-label', `${r.title}${r.done ? ' (done)' : ''}`);
        b.textContent = r.done ? '✓' : String(m.rows.indexOf(r) + 1);
        b.addEventListener('click', () => h.onLesson(r.id));
        steps.appendChild(b);
      }

      const lesson = m.lesson;
      lessonTitle.textContent = `${m.index}. ${lesson.title}`;
      intro.innerHTML = '';
      lesson.intro.split('\n').forEach((line, i) => {
        if (i > 0) intro.appendChild(el('br'));
        appendWithLinks(intro, line);
      });
      taskText.textContent = m.task;

      missingBox.hidden = m.missing === null;
      status.hidden = m.missing !== null;
      if (m.missing) {
        missingText.textContent = m.missing === 'song' ? 'Load a song first.' : 'Load a song or use test signals.';
        testKey.hidden = m.missing === 'song';
      }
      back.disabled = !m.canBack;
      next.disabled = !m.canNext;

      cardKeys.innerHTML = '';
      cards.hidden = lesson.learnCards.length === 0;
      for (const id of lesson.learnCards) {
        const b = key(getLearnCard(id).title, 'course-key course-key-card', () => h.onCard(id, b), { testid: `course-card-${id}` });
        b.setAttribute('aria-haspopup', 'dialog');
        cardKeys.appendChild(b);
      }
      shownDone = null;
      shownHint = '';
      hint.textContent = '';
      hint.hidden = true;
      shownStep = '';
      stepEl.textContent = '';
      stepEl.hidden = true;
    },
    setStatus(done, hintText, step) {
      const stepText = step && !done ? stepLine(step) : '';
      if (stepText !== shownStep) {
        shownStep = stepText;
        stepEl.textContent = stepText;
        stepEl.hidden = stepText === '';
        stepEl.classList.toggle('is-timed', !!step && step.secondsLeft !== null);
      }
      if (done !== shownDone) {
        shownDone = done;
        state.textContent = done ? 'Done' : 'Not yet';
        state.classList.toggle('is-done', done);
        if (mode === 'course') setTabState(done);
      }
      if (hintText !== shownHint) {
        shownHint = hintText;
        hint.textContent = hintText;
        hint.hidden = hintText === '';
      }
    },
    setCollapsed(collapsed) {
      root.classList.toggle('is-collapsed', collapsed);
      isCollapsed = collapsed;
      head.hidden = collapsed;
      tab.hidden = !collapsed;
      applyVisibility();
    },
    setMode(m) {
      if (m === mode) return;
      mode = m;
      if (m === 'course') shownDone = null; // the course's next setStatus repaints the collapsed tab
      applyVisibility();
    },
    practiceHost,
    setTabState,
  };
}

/** "Step 2 of 3: Vocal drops out, 7 s" (seconds left only while a timed step is live). */
export function stepLine(s: StepInfo): string {
  const left = s.secondsLeft === null ? '' : `, ${Math.ceil(s.secondsLeft)} s`;
  return `Step ${s.n} of ${s.of}: ${s.label}${left}`;
}

/** Text with [label](https://...) links; links open in a new tab. */
function appendWithLinks(host: HTMLElement, text: string): void {
  const re = /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) host.appendChild(document.createTextNode(text.slice(last, m.index)));
    const a = document.createElement('a');
    a.href = m[2]!;
    a.textContent = m[1]!;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'course-link';
    host.appendChild(a);
    last = m.index + m[0].length;
  }
  if (last < text.length) host.appendChild(document.createTextNode(text.slice(last)));
}
