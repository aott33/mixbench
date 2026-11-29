import type { Store } from '../state/store';
import type { EngineApi } from '../audio/types';
import type { LoadFilesOptions } from '../songs/assign'; // songs hook: placement hints

/** What a load did: stems decoded and files that failed. */
export interface LoadFilesResult {
  loaded: number;
  failed: string[];
}

/** Everything a UI module needs. UI changes state via store.update(); never touches AudioNodes. */
export interface UiContext {
  store: Store;
  engine: EngineApi;
  /**
   * Ask main.ts to load files (decode + assign to channels). `opts` (songs hook)
   * pins stems to channels, names them and can replace the stems already loaded.
   */
  loadFiles(files: File[], opts?: LoadFilesOptions): Promise<LoadFilesResult | void>;
  /** Ask main.ts to put a test signal on a channel. */
  assignTestSignal(channel: number, kind: 'pink' | 'sine' | 'sweep'): void;
}
