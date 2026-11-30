import { mountSmallScreenNotice } from './ui/smallscreen';
import './ui/styles.css';
import { store } from './state/store';
import { assignStemsToDesk } from './state/assign';
import { applyPreset, WORSHIP_24 } from './state/presets';
import type { StemInfo } from './audio/types';
import type { AppState } from './state/model';
import { exportMix, importMix, importMixText, type LoadedStem } from './state/serialize';
import { installAutosave, newMix, readSavedMix, restore } from './state/persist';
import { stateToSave } from './scenarios/controller';
import { toast, type ToastOptions } from './ui/toast';
import { mountHints } from './ui/hints';
import { installHistoryKeys } from './ui/history-keys';
import { Engine } from './audio/engine';
import { createLayout } from './ui/layout';
import type { UiContext } from './ui/context';
import { mountSurface } from './ui/surface/surface';
import { mountFxStrip } from './ui/surface/fxstrip';
import { isAudioFile, mountTopbar, NO_AUDIO_FILES_MSG, sortFiles, type MixIo } from './ui/surface/topbar';
import { installKeyboard } from './ui/surface/keyboard';
import { mountScreen } from './ui/screen/screen';
import { mountRotary } from './ui/widgets/rotary';
import { mountChanPanel, mountEqPanel } from './ui/chanpanel/chanpanel';
import { mountScreenKeys } from './ui/screenkeys/screenkeys';
import { mountMainMeter } from './ui/meters/mainmeter';
import { mountWelcome } from './ui/welcome';
import { loadViewMode, saveViewMode, VIEW_MODES, viewModeClass } from './ui/viewmode';
import { loadStripMeters, saveStripMeters } from './ui/stripmeters';
import { clearStemChannels, placeSongStems, type LoadFilesOptions } from './songs/assign';
import { expandZipFiles } from './ui/songs/unzip';
import { mountSongs } from './ui/songs';
import { mountCourse } from './ui/course';
import { lastFolder, openSongsDialog, reopenLabel, reopenLastFolder } from './ui/songs';
import { cachedMatches, forgetLastSong, loadLastSong, rememberLastSong } from './songs/lastsong';
import { createScenesController, installSceneKeys, type SceneIo } from './ui/scenes/scenes';

// Toasts raised before the page is built; shown once the top bar exists.
const startupToasts: Array<[string, ToastOptions]> = [];

// The last autosaved mix comes back (settings only; its stems follow from the
// last-song cache below). Without one, the desk starts labelled like a typical
// worship band (names, colours, VOX and BAND mute groups). Not an undo step.
let restoredStems: string[] = [];
let restored = false;
const saved = readSavedMix();
if (saved !== null) {
  try {
    const res = restore(saved, store.get(), []);
    store.replace(res.state, { history: false });
    restoredStems = res.missingStems;
    restored = true;
  } catch {
    startupToasts.push(['Saved mix could not be read. Started fresh.', { variant: 'info', duration: 8000 }]);
  }
}
if (!restored) store.update((d) => applyPreset(d, WORSHIP_24), { history: false });

const engine = new Engine(store);

const TEST_NAMES = { pink: 'Pink', sine: 'Sine 1k', sweep: 'Sweep' } as const;

/** Stems the engine has decoded in this session (id -> info), for import matching and exports. */
const loadedStems = new Map<string, StemInfo>();

/**
 * Channel waiting for a stem by file name (set by a mix import or the restored
 * mix before the audio was loaded). `taken` holds channels given a stem in this load.
 */
function pendingChannelFor(draft: AppState, fileName: string, taken: ReadonlySet<number>): number {
  const lower = fileName.toLowerCase();
  return draft.mix.channels.findIndex(
    (c) => c.source === 'stem' && !!c.stemId && !taken.has(c.id) && !loadedStems.has(c.stemId) && c.stemId.toLowerCase() === lower,
  );
}

const ctx: UiContext = {
  store,
  engine,
  async loadFiles(files: File[], opts: LoadFilesOptions = {}) {
    // A .zip is unpacked into its audio files first.
    files = await expandZipFiles(files);
    const audio = sortFiles(files.filter(isAudioFile));
    if (audio.length === 0) {
      if (files.length > 0) toast(NO_AUDIO_FILES_MSG, { variant: 'error' });
      return { loaded: 0, failed: [] };
    }
    const progress = opts.quiet ? null : toast(`Loading ${audio.length} file${audio.length === 1 ? '' : 's'}…`, { duration: null, id: 'load' });
    try {
      await engine.start();
    } catch (err) {
      const msg = `Audio failed to start: ${err instanceof Error ? err.message : String(err)}`;
      if (progress) progress.update(msg, { variant: 'error' });
      else toast(msg, { variant: 'error' });
      return { loaded: 0, failed: audio.map((f) => f.name) };
    }
    // One engine call per file: a file that fails to decode (the engine either
    // rejects or returns no stem for it) must not take the others down with it,
    // and must never shorten the transport.
    const stems: StemInfo[] = [];
    const failed: string[] = [];
    for (const f of audio) {
      try {
        const got = await engine.loadFiles([f]);
        if (got.length > 0) stems.push(...got);
        else failed.push(f.name);
      } catch {
        failed.push(f.name);
      }
    }
    // Files loaded together are one song: trim them as a group so each keeps its natural level.
    if (stems.length > 0) engine.setSongTrim(stems.map((s) => s.id));
    const newIds = new Set(stems.map((s) => s.id));
    let replaced: string[] = [];

    if (stems.length > 0) {
      const prevDuration = store.get().transport.duration;
      store.update(
        (d) => {
          if (opts.replace) replaced = clearStemChannels(d); // a song replaces the loaded stems
          // Stems a mix import is waiting for go to their channel; the rest go
          // to the channel whose name fits the file (Kick -> "Kick"), then to
          // empty channels; on a blank desk that is plain filename order.
          const rest: StemInfo[] = [];
          const taken = new Set<number>();
          for (const s of stems) {
            const i = pendingChannelFor(d, s.fileName, taken);
            const ch = i >= 0 ? d.mix.channels[i] : undefined;
            if (ch) {
              taken.add(ch.id);
              ch.stemId = s.id;
              ch.stereo = s.channels === 2;
              if (ch.fader === 0) ch.fader = 0.75;
            } else rest.push(s);
          }
          if (rest.length > 0) {
            const placed = opts.hints ? placeSongStems(d, rest, opts.hints) : { pinned: 0, ...assignStemsToDesk(d, rest) };
            const first = placed.channels[0];
            if (first !== undefined && d.mix.channels[d.ui.selected]?.source === 'none') d.ui.selected = first;
          }
          const longest = Math.max(0, ...stems.map((s) => s.duration));
          d.transport.duration = Math.max(d.transport.duration, longest);
          // A failed file must never make the transport shorter than it was.
          if (failed.length > 0) d.transport.duration = Math.max(d.transport.duration, prevDuration);
        },
        { coalesce: false },
      );
    }
    for (const s of stems) loadedStems.set(s.id, s);
    for (const id of replaced) {
      // Drop the buffers of the replaced song.
      if (!newIds.has(id)) engine.removeStem(id);
      loadedStems.delete(id);
    }

    if (stems.length > 0) {
      progress?.update(`Loaded ${stems.length} stem${stems.length === 1 ? '' : 's'}`, { variant: 'success', duration: 4000 });
      // Keep the song's files so the restored mix can play after a reload.
      if (opts.remember !== false) void rememberLastSong(audio.filter((f) => !failed.includes(f.name)));
    } else {
      progress?.close();
    }
    for (const name of failed) toast(`${name}: could not read this file`, { variant: 'error' });
    return { loaded: stems.length, failed };
  },
  assignTestSignal(channel, kind) {
    void engine.start();
    store.update(
      (d) => {
        const ch = d.mix.channels[channel];
        if (!ch) return;
        ch.source = kind;
        ch.stemId = null;
        ch.stereo = false;
        ch.name = TEST_NAMES[kind];
        if (ch.fader === 0) ch.fader = 0.75;
      },
      { coalesce: false },
    );
  },
};

/** Stems the engine has decoded, for import matching. */
const loadedList = (): LoadedStem[] => [...loadedStems.values()].map((s) => ({ id: s.id, fileName: s.fileName, channels: s.channels }));
const stemName = (id: string): string | undefined => loadedStems.get(id)?.fileName;

/** Mix export/import helpers for the topbar: the engine's stem list is what the file names come from. */
const mixIo: MixIo = {
  exportFile: () => exportMix(store.get(), { stemName }),
  importText: (text) => importMixText(text, store.get(), loadedList()),
  newMix: () => store.update((d) => newMix(d), { coalesce: false }),
  forgetLastSong: () => forgetLastSong(),
};

const sceneIo: SceneIo = {
  snapshot: () => exportMix(store.get(), { stemName }),
  recall: (mix) => importMix(mix, store.get(), loadedList()),
};
const scenes = createScenesController(ctx, sceneIo);

// Autosave the mix every few seconds while it changes, and when the page hides.
// A running practice scenario or lesson setup saves the user's own mix, never the practice one.
const autosave = installAutosave(store, { stemName }, { source: () => stateToSave(store) });

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('#app missing');
const regions = createLayout(root);

// View mode: remembered per viewer; mirrored as a class on the root for CSS.
const remembered = loadViewMode();
if (remembered) store.update((d) => (d.ui.viewMode = remembered));
let shownMode = '';
const applyMode = (): void => {
  const mode = store.get().ui.viewMode;
  if (mode === shownMode) return;
  shownMode = mode;
  for (const m of VIEW_MODES) root.classList.toggle(viewModeClass(m), m === mode);
  saveViewMode(mode);
};
applyMode();
store.subscribe(applyMode);

// Strip meter style (bars / desk lights): remembered per viewer.
const rememberedMeters = loadStripMeters();
if (rememberedMeters) store.update((d) => (d.ui.stripMeters = rememberedMeters), { history: false });
let savedMeters = store.get().ui.stripMeters;
store.subscribe((st) => {
  if (st.ui.stripMeters === savedMeters) return;
  savedMeters = st.ui.stripMeters;
  saveStripMeters(savedMeters);
});

mountTopbar(regions.topbar, ctx, mixIo);
mountScreen(regions.screen, ctx, { scenes });
mountScreenKeys(regions.screenKeys, ctx);
mountMainMeter(regions.mainMeter, ctx);
mountRotary(regions.rotary, ctx);
mountChanPanel(regions.chanStrip, ctx);
mountEqPanel(regions.eqStrip, ctx);
mountSurface(regions, ctx);
mountFxStrip(regions.fxReturn, ctx);
installKeyboard(ctx);
installHistoryKeys(ctx);
installSceneKeys(scenes);
mountHints(ctx);
mountWelcome(root, ctx);
mountSmallScreenNotice();
mountSongs(ctx); // window.__mixbenchSongs for tests, #songs opens the dialog
mountCourse(root, ctx, { scenes: scenes.list });

for (const [msg, o] of startupToasts) toast(msg, o);

// The restored mix wants stems: the last song's files, when kept, go back on their channels.
const LOAD_STEMS_MSG = (names: string[]): string => `Load these stems to hear them: ${names.join(', ')}`;
/** "Load song", or "Reopen <folder>" while a stems folder is remembered (Chrome, Edge). */
async function loadStemsAction(): Promise<{ label: string; onClick: () => void }> {
  const folder = await lastFolder?.ready();
  if (folder) return { label: reopenLabel(folder), onClick: () => void reopenLastFolder(ctx) };
  return { label: 'Load song', onClick: () => openSongsDialog(ctx) };
}
async function restoreLastSong(wanted: string[]): Promise<void> {
  const files = await loadLastSong();
  const have = cachedMatches(wanted, files.map((f) => f.name));
  if (have.length === 0) {
    toast(LOAD_STEMS_MSG(wanted), { variant: 'info', duration: null, action: await loadStemsAction() });
    return;
  }
  const res = await ctx.loadFiles(files, { remember: false, quiet: true });
  const n = res?.loaded ?? 0;
  if (n > 0) toast(`Restored ${n} stem${n === 1 ? '' : 's'} from last time.`, { variant: 'success' });
  const still = wanted.filter((w) => !loadedList().some((s) => s.fileName.toLowerCase() === w.toLowerCase()));
  if (still.length > 0) toast(LOAD_STEMS_MSG(still), { variant: 'info', duration: null, action: await loadStemsAction() });
}
if (restoredStems.length > 0) void restoreLastSong(restoredStems);

// For debugging and e2e tests.
(window as unknown as { __foh: unknown }).__foh = { store, engine, autosave, scenes };
