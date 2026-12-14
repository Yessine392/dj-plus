import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import type { TrackInfo } from '../audio/Deck';

/** Result of the (slow) audio analysis, cached per track id so it runs once. */
export interface TrackAnalysis {
  bpm: number;
  firstBeat: number;
  key: string | null;
  duration?: number;
  /** Energy 1..10 (see audio/energy.ts); absent for tracks analysed before it existed. */
  energy?: number;
  /** End of the intro / start of the outro, in seconds: best points to mix in and out. */
  introEnd?: number;
  outroStart?: number;
  /** Relative energy curve (0..1 per segment of the track). */
  curve?: number[];
  /** DJ-set markers, remembered per track. */
  cuePoint?: number;
  hotCues?: (number | null)[];
}

export interface Persisted {
  tracks: TrackInfo[];
  analysis: Record<string, TrackAnalysis>;
}

/**
 * Keeps the library and the analysis cache across app restarts.
 *  - Phones: audio files are copied into the app's documents folder (the picker's
 *    cache copy can be purged by the OS) and the index is a JSON file next to them.
 *  - Web: the audio itself goes into IndexedDB (blob URLs die with the page),
 *    metadata into localStorage.
 */
const isWeb = Platform.OS === 'web';
const META_KEY = 'djplus.meta.v1';

// ---------- web: IndexedDB ----------
const DB_NAME = 'djplus';
const STORE = 'tracks';

interface StoredTrack {
  id: string;
  title: string;
  artist?: string;
  addedAt: number;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise((resolve) => {
        if (!db) return resolve(null);
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      }),
  );
}

// ---------- native: documents folder ----------
function nativeDir(): Directory {
  const dir = new Directory(Paths.document, 'library');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}
const indexFile = () => new File(Paths.document, 'djplus-library.json');

// ---------- public API ----------
export async function loadPersisted(): Promise<Persisted> {
  const empty: Persisted = { tracks: [], analysis: {} };
  try {
    if (isWeb) {
      const meta = JSON.parse(globalThis.localStorage?.getItem(META_KEY) ?? '{}') as Partial<Persisted> & { online?: TrackInfo[] };
      const rows = ((await idb('readonly', (s) => s.getAll())) ?? []) as StoredTrack[];
      const tracks: TrackInfo[] = rows
        .sort((a, b) => a.addedAt - b.addedAt)
        .map((r) => ({ id: r.id, title: r.title, artist: r.artist, addedAt: r.addedAt, uri: URL.createObjectURL(r.blob), source: 'local' }));
      // Online tracks (Audius, SoundCloud…) are only metadata: they live in localStorage.
      const online = (meta.online ?? []).filter((t) => !tracks.some((x) => x.id === t.id));
      return { tracks: [...tracks, ...online].sort((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0)), analysis: meta.analysis ?? {} };
    }
    const f = indexFile();
    if (!f.exists) return empty;
    const data = JSON.parse(await f.text()) as Partial<Persisted>;
    const tracks = (data.tracks ?? []).filter((t) => t.source !== 'local' || new File(t.uri).exists);
    return { tracks, analysis: data.analysis ?? {} };
  } catch {
    return empty;
  }
}

/** Copies a freshly imported file somewhere durable. Returns the track to keep (uri may change). */
export async function persistTrack(t: TrackInfo): Promise<TrackInfo> {
  if (t.source !== 'local') return t;
  try {
    if (isWeb) {
      const blob = await (await fetch(t.uri)).blob();
      await idb('readwrite', (s) => s.put({ id: t.id, title: t.title, artist: t.artist, addedAt: t.addedAt ?? Date.now(), blob } satisfies StoredTrack));
      return t;
    }
    const src = new File(t.uri);
    if (t.uri.startsWith(nativeDir().uri)) return t;
    const name = `${Date.now()}-${src.name}`.replace(/[^\w.\-]/g, '_');
    const dest = new File(nativeDir(), name);
    await src.copy(dest);
    return { ...t, uri: dest.uri };
  } catch {
    return t; // keeps working for this session
  }
}

export async function forgetTrack(t: TrackInfo): Promise<void> {
  try {
    if (isWeb) {
      await idb('readwrite', (s) => s.delete(t.id));
    } else if (t.uri.startsWith(nativeDir().uri)) {
      const f = new File(t.uri);
      if (f.exists) f.delete();
    }
  } catch {
    // ignore
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Saves the index + analysis cache (debounced). */
export function saveIndex(data: Persisted) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    try {
      // Tokens and signed URLs expire: online tracks are re-resolved when loaded.
      const online = data.tracks.filter((t) => t.source !== 'local').map(({ headers: _h, ...t }) => t);
      if (isWeb) {
        globalThis.localStorage?.setItem(META_KEY, JSON.stringify({ analysis: data.analysis, online }));
      } else {
        const local = data.tracks.filter((t) => t.source === 'local');
        void indexFile().write(JSON.stringify({ tracks: [...local, ...online], analysis: data.analysis }));
      }
    } catch {
      // storage full or blocked: keep going in memory
    }
  }, 400);
}
