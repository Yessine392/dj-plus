import { Platform } from 'react-native';
import type { ExternalTrack } from './matching';
import type { ImportedPlaylist, PlaylistSummary } from './playlists';

/**
 * Deezer: playlist IMPORT only. Deezer's public API exposes public playlists and
 * profiles without login, but only 30 s previews of the audio, so tracks are matched
 * to SoundCloud for playback.
 */
const API = 'https://api.deezer.com';
/**
 * api.deezer.com has no CORS headers: the web build goes through api/deezer.js
 * (Vercel). Phones call Deezer directly. EXPO_PUBLIC_DEEZER_PROXY overrides it.
 */
const PROXY = process.env.EXPO_PUBLIC_DEEZER_PROXY || (Platform.OS === 'web' ? '/api/deezer' : '');

function viaProxy(url: string): string {
  const full = url.startsWith('http') ? url : `${API}${url}`;
  if (!PROXY) return full;
  return `${PROXY}?path=${encodeURIComponent(full.slice(API.length))}`;
}

interface DzTrack {
  title: string;
  duration: number;
  artist: { name: string };
  isrc?: string;
}
interface DzPage<T> {
  data: T[];
  next?: string;
  error?: { message: string };
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(viaProxy(url));
  if (res.status === 404 && PROXY) throw new Error("Le relais Deezer n'est pas joignable (il n'existe que sur la version en ligne, pas en local)");
  if (!res.ok) throw new Error(`Deezer ${res.status}`);
  let json: any;
  try {
    json = await res.json();
  } catch {
    throw new Error(PROXY ? "Le relais Deezer n'est pas joignable (il n'existe que sur la version en ligne, pas en local)" : 'Réponse Deezer illisible');
  }
  if (json?.error) throw new Error(`Deezer : ${json.error.message ?? 'erreur'}`);
  return json as T;
}

async function all<T>(first: string, max = 2000): Promise<T[]> {
  const out: T[] = [];
  let url: string | undefined = first;
  while (url && out.length < max) {
    const page: DzPage<T> = await get<DzPage<T>>(url);
    out.push(...page.data);
    url = page.next;
  }
  return out;
}

/**
 * Accepts a Deezer playlist or profile link (deezer.com/fr/playlist/123, /profile/456,
 * or a bare number = playlist id). Short links (link.deezer.com/…) are followed.
 */
export async function parseDeezerLink(input: string): Promise<{ kind: 'playlist' | 'profile'; id: string } | null> {
  let s = input.trim();
  if (/^\d+$/.test(s)) return { kind: 'playlist', id: s };
  if (/link\.deezer\.com|deezer\.page\.link/.test(s)) {
    if (PROXY) {
      const r = await fetch(`${PROXY}?resolve=${encodeURIComponent(s)}`);
      if (r.ok) s = ((await r.json()) as { url: string }).url;
    } else {
      const res = await fetch(s, { method: 'GET' });
      s = res.url;
    }
  }
  const m = s.match(/deezer\.com\/(?:[a-z]{2}\/)?(playlist|profile)\/(\d+)/);
  return m ? { kind: m[1] as 'playlist' | 'profile', id: m[2] } : null;
}

export async function deezerProfilePlaylists(userId: string): Promise<PlaylistSummary[]> {
  const items = await all<{ id: number; title: string; nb_tracks: number }>(`/user/${userId}/playlists?limit=100`, 500);
  return items.map((p) => ({ service: 'deezer' as const, id: String(p.id), name: p.title, count: p.nb_tracks }));
}

export async function deezerPlaylistSummary(id: string): Promise<PlaylistSummary> {
  const p = await get<{ id: number; title: string; nb_tracks: number }>(`/playlist/${id}`);
  return { service: 'deezer', id: String(p.id), name: p.title, count: p.nb_tracks };
}

export async function deezerPlaylist(summary: PlaylistSummary): Promise<ImportedPlaylist> {
  const items = await all<DzTrack>(`/playlist/${summary.id}/tracks?limit=100`);
  const tracks: ExternalTrack[] = items.map((t) => ({
    title: t.title,
    artist: t.artist.name,
    durationSec: t.duration,
    isrc: t.isrc,
  }));
  return { ...summary, tracks, count: tracks.length };
}
