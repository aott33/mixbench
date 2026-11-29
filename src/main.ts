import './ui/styles.css';
import { store } from './state/store';
import { assignStemsToDesk } from './state/assign';
import { applyPreset, WORSHIP_24 } from './state/presets';
import type { StemInfo } from './audio/types';
import type { AppState } from './state/model';
import { exportMix, importMixText } from './state/serialize';
import { toast } from './ui/toast';
import { mountHints } from './ui/hints';
import { installHistoryKeys } from './ui/history-keys';
import { Engine } from './audio/engine';
import { createLayout } from './ui/layout';
import type { UiContext } from './ui/context';
import { mountSurface } from './ui/surface/surface';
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
// songs hook: zip expansion, song placement hints, Songs dialog (src/songs, src/ui/songs)
import { clearStemChannels, placeSongStems, type LoadFilesOptions } from './songs/assign';
import { expandZipFiles } from './ui/songs/unzip';
import { mountSongs } from './ui/songs';
import { mountCourse } from './ui/course';

// The desk starts labelled like a typical worship band (names, colours, VOX and
// BAND mute groups) so stems land on named channels. Not an undo step.
store.update((d) => applyPreset(d, WORSHIP_24), { history: false });

const engine = new Engine(store);

const TEST_NAMES = { pink: 'Pink', sine: 'Sine 1k', sweep: 'Sweep' } as const;

/** Stems the engine has decoded in this session (id -> info), for import matching and exports. */
const loadedStems = new Map<string, StemInfo>();

/** Channels waiting for a stem by file name (set by a mix import before the audio was loaded). */
function pendingChannelFor(draft: AppState, fileName: string, newIds: ReadonlySet<string>): number {
  const lower = fileName.toLowerCase();
  return draft.mix.channels.findIndex(
    (c) => c.source === 'stem' && !!c.stemId && !newIds.has(c.stemId) && !loadedStems.has(c.stemId) && c.stemId.toLowerCase() === lower,
  );
}

const ctx: UiContext = {
  store,
  engine,
  async loadFiles(files: File[], opts: LoadFilesOptions = {}) {
    // songs hook: a .zip (a multitrack download) is unpacked into its audio files first.
    files = await expandZipFiles(files);
    const audio = sortFiles(files.filter(isAudioFile));
    if (audio.length === 0) {
      if (files.length > 0) toast(NO_AUDIO_FILES_MSG, { variant: 'error' });
      return { loaded: 0, failed: [] };
    }
    const progress = toast(`Loading ${audio.length} file${audio.length === 1 ? '' : 's'}…`, { duration: null, id: 'load' });
    try {
      await engine.start();
    } catch (err) {
      progress.update(`Audio failed to start: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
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
          if (opts.replace) replaced = clearStemChannels(d); // songs hook: a song replaces the loaded stems
          // Stems a mix import is waiting for go to their channel; the rest go
          // to the channel whose name fits the file (Kick -> "Kick"), then to
          // empty channels; on a blank desk that is plain filename order.
          const rest: StemInfo[] = [];
          for (const s of stems) {
            const i = pendingChannelFor(d, s.fileName, newIds);
            const ch = i >= 0 ? d.mix.channels[i] : undefined;
            if (ch) {
              ch.stemId = s.id;
              ch.stereo = s.channels === 2;
              if (ch.fader === 0) ch.fader = 0.75;
            } else rest.push(s);
          }
          if (rest.length > 0) {
            // songs hook: pack stems carry channel / name hints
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
      // songs hook: drop the buffers of the song that was replaced
      if (!newIds.has(id)) engine.removeStem(id);
      loadedStems.delete(id);
    }

    if (stems.length > 0) {
      progress.update(`Loaded ${stems.length} stem${stems.length === 1 ? '' : 's'}`, { variant: 'success', duration: 4000 });
    } else {
      progress.close();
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

/** Mix export/import helpers for the topbar: the engine's stem list is what the file names come from. */
const mixIo: MixIo = {
  exportFile: () => exportMix(store.get(), { stemName: (id) => loadedStems.get(id)?.fileName }),
  importText: (text) => {
    const loaded = [...loadedStems.values()].map((s) => ({ id: s.id, fileName: s.fileName, channels: s.channels }));
    return importMixText(text, store.get(), loaded);
  },
};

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
mountScreen(regions.screen, ctx);
mountScreenKeys(regions.screenKeys, ctx);
mountMainMeter(regions.mainMeter, ctx);
mountRotary(regions.rotary, ctx);
mountChanPanel(regions.chanStrip, ctx);
mountEqPanel(regions.eqStrip, ctx);
mountSurface(regions, ctx);
installKeyboard(ctx);
installHistoryKeys(ctx);
mountHints(ctx);
mountWelcome(root, ctx);
mountSongs(ctx); // window.__mixbenchSongs for tests, #songs opens the dialog
mountCourse(root, ctx); // Learn panel: course levels and lessons (window.__mixbenchCourse for tests)

// Handy for debugging and e2e tests.
(window as unknown as { __foh: unknown }).__foh = { store, engine };
