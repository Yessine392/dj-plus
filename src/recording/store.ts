import type { MixTrack } from './format';

/** A recorded mix, as listed in "Mes mixes" (the audio itself is stored apart). */
export interface MixMeta {
  id: string;
  name: string;
  /** epoch ms, start of the recording. */
  createdAt: number;
  /** seconds */
  duration: number;
  sampleRate: number;
  channels: number;
  /** size of the WAV file in bytes. */
  bytes: number;
  /** ~800 peak values (0..1) for the overview waveform. */
  peaks: number[];
  tracks: MixTrack[];
  /** Rebuilt after the app closed while recording. */
  recovered?: boolean;
}

/** Recording in progress, saved so it can be rebuilt after a crash or a closed tab. */
export interface LiveRecording {
  id: string;
  startedAt: number;
  sampleRate: number;
  audibleAtStart: MixTrack[];
}

/**
 * IndexedDB storage for recorded mixes (web). A separate database from the track
 * library so each can evolve its schema alone.
 *  - mixes:  { meta, blob }  (blob = the WAV file)
 *  - chunks: PCM pieces of the recording in progress, key [mixId, n]
 *  - live:   LiveRecording of the recording in progress
 */
const DB_NAME = 'djplus-mixes';

let dbPromise: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('mixes', { keyPath: 'meta.id' });
      d.createObjectStore('chunks');
      d.createObjectStore('live', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  return db().then(
    (d) =>
      new Promise((resolve) => {
        if (!d) return resolve(null);
        const tx = d.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        let result: T | null = null;
        if (req) req.onsuccess = () => (result = req.result);
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      }),
  );
}

export async function listMixes(): Promise<MixMeta[]> {
  const rows = ((await run<{ meta: MixMeta }[]>('mixes', 'readonly', (s) => s.getAll() as IDBRequest<{ meta: MixMeta }[]>)) ?? []) as { meta: MixMeta }[];
  return rows.map((r) => r.meta).sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveMix(meta: MixMeta, blob: Blob) {
  // Ask the browser not to evict our data under storage pressure (best effort).
  void navigator.storage?.persist?.();
  await run('mixes', 'readwrite', (s) => s.put({ meta, blob }));
}

export async function updateMixMeta(meta: MixMeta) {
  const blob = await getMixBlob(meta.id);
  if (blob) await run('mixes', 'readwrite', (s) => s.put({ meta, blob }));
}

export async function getMixBlob(id: string): Promise<Blob | null> {
  const row = await run<{ blob: Blob }>('mixes', 'readonly', (s) => s.get(id) as IDBRequest<{ blob: Blob }>);
  return row?.blob ?? null;
}

export async function deleteMix(id: string) {
  await run('mixes', 'readwrite', (s) => s.delete(id));
}

// ---------- recording in progress ----------
export async function beginLive(live: LiveRecording) {
  await run('live', 'readwrite', (s) => s.put(live));
}

export async function saveChunk(id: string, n: number, blob: Blob) {
  await run('chunks', 'readwrite', (s) => s.put(blob, [id, n]));
}

export async function endLive(id: string) {
  await run('live', 'readwrite', (s) => s.delete(id));
  await run('chunks', 'readwrite', (s) => s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])));
}

export async function pendingLive(): Promise<LiveRecording[]> {
  return ((await run<LiveRecording[]>('live', 'readonly', (s) => s.getAll() as IDBRequest<LiveRecording[]>)) ?? []) as LiveRecording[];
}

export async function liveChunks(id: string): Promise<Blob[]> {
  return ((await run<Blob[]>('chunks', 'readonly', (s) => s.getAll(IDBKeyRange.bound([id, 0], [id, Infinity])) as IDBRequest<Blob[]>)) ?? []) as Blob[];
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  const e = await navigator.storage?.estimate?.();
  return e && e.quota ? { usage: e.usage ?? 0, quota: e.quota } : null;
}
