// Where songs come from: a default hosted pack (none yet) and song-pack links
// the user adds, remembered in localStorage. The manifests themselves are
// fetched by loader.ts; this module only keeps the list of sources.
// No generated or bundled audio: Mixbench ships no songs of its own.

/** Hosted song pack with licence-clean stems. Empty until one exists. */
export const DEFAULT_PACK_URL = '';

const STORAGE_KEY = 'mixbench.songPacks.v1';
const MAX_SAVED = 50;

type Listener = () => void;
const listeners = new Set<Listener>();

function notify(): void {
  for (const l of listeners) l();
}

/** Be told when the saved links change. Returns an unsubscribe function. */
export function onCatalogueChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Normalise a user-typed link: trim, add https:// when the scheme is missing. Returns null when it is not an http(s) URL. */
export function normaliseLink(input: string): string | null {
  let s = input.trim();
  if (!s || /\s/.test(s)) return null; // Chromium would percent-encode a space in the host
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

/** Pack / file links the user saved, oldest first. */
export function savedPackUrls(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && normaliseLink(x) !== null).slice(0, MAX_SAVED);
  } catch {
    return [];
  }
}

function write(urls: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(urls.slice(-MAX_SAVED)));
  } catch {
    /* private mode or storage full: the list lives for this page view only */
  }
  notify();
}

/** Remember a link (deduplicated). Returns the normalised URL, or null when it is not a usable link. */
export function savePackUrl(input: string): string | null {
  const url = normaliseLink(input);
  if (!url) return null;
  const urls = savedPackUrls().filter((u) => u !== url);
  urls.push(url);
  write(urls);
  return url;
}

export function removePackUrl(url: string): void {
  write(savedPackUrls().filter((u) => u !== url));
}

/** Every pack source to show: the default pack (when set) then the saved links. */
export function packSources(): string[] {
  const out: string[] = [];
  if (DEFAULT_PACK_URL) out.push(DEFAULT_PACK_URL);
  for (const u of savedPackUrls()) if (!out.includes(u)) out.push(u);
  return out;
}
