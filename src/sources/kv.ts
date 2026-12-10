import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';

/**
 * Small JSON key/value store for non-secret data (imported playlists, match cache).
 * localStorage on the web, one JSON file per key in the app's documents on phones.
 */
const isWeb = Platform.OS === 'web';
const fileOf = (key: string) => new File(Paths.document, `djplus-${key.replace(/[^\w.-]/g, '_')}.json`);

export async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    if (isWeb) {
      const raw = globalThis.localStorage?.getItem(`djplus.${key}`);
      return raw ? (JSON.parse(raw) as T) : fallback;
    }
    const f = fileOf(key);
    return f.exists ? (JSON.parse(await f.text()) as T) : fallback;
  } catch {
    return fallback;
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Debounced write. */
export function writeJson(key: string, value: unknown, delay = 500) {
  const prev = timers.get(key);
  if (prev) clearTimeout(prev);
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      try {
        const raw = JSON.stringify(value);
        if (isWeb) globalThis.localStorage?.setItem(`djplus.${key}`, raw);
        else fileOf(key).write(raw);
      } catch {
        // storage full or blocked: keep it in memory
      }
    }, delay),
  );
}
