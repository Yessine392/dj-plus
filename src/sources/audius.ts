import type { TrackInfo } from '../audio/Deck';
import { parseKeyName } from '../audio/key';
import { trackIdOf, type OnlineResult, type OnlineSource } from './types';

/**
 * Audius: open music network (lots of electronic music, remixes, edits) with a free
 * public API. Full-length streams, no account and no key needed; only an app name
 * is sent. Tracks often come with BPM and key already analysed.
 * Checked 2026-12-10: search + /stream answer with CORS from any origin.
 */
const API = 'https://api.audius.co/v1';
const APP = process.env.EXPO_PUBLIC_AUDIUS_APP_NAME || 'djplus';

interface AuTrack {
  id: string;
  title: string;
  duration: number;
  user?: { name?: string; handle?: string };
  artwork?: Record<string, string> | null;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  is_delete?: boolean;
  is_available?: boolean;
  access?: { stream?: boolean };
  bpm?: number | null;
  musical_key?: string | null;
  isrc?: string | null;
  genre?: string;
}

async function get<T>(path: string): Promise<T> {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API}${path}${sep}app_name=${encodeURIComponent(APP)}`);
  if (!res.ok) throw new Error(`Audius ${res.status}`);
  const json = (await res.json()) as { data: T };
  return json.data;
}

const playable = (t: AuTrack) =>
  t.is_streamable !== false && !t.is_stream_gated && t.is_delete !== true && t.is_available !== false && t.access?.stream !== false;

export function toResult(t: AuTrack): OnlineResult {
  return {
    source: 'audius',
    ref: t.id,
    title: t.title,
    artist: t.user?.name || t.user?.handle || '',
    durationSec: t.duration,
    artworkUrl: t.artwork?.['480x480'] ?? t.artwork?.['150x150'],
    bpm: t.bpm && t.bpm > 40 ? Math.round(t.bpm * 10) / 10 : undefined,
    key: parseKeyName(t.musical_key),
    isrc: t.isrc ?? undefined,
    genre: t.genre,
  };
}

/** Stable URL: the API redirects to a working content node. */
export const streamUrl = (id: string) => `${API}/tracks/${encodeURIComponent(id)}/stream?app_name=${encodeURIComponent(APP)}`;

export const AUDIUS_GENRES = ['Electronic', 'House', 'Deep House', 'Tech House', 'Techno', 'Trance', 'Dubstep', 'Drum & Bass', 'Hip-Hop/Rap', 'Afrobeats'];

export const audius: OnlineSource = {
  id: 'audius',
  label: 'Audius',
  color: '#cc0fe0',
  blurb: 'Gratuit, sans compte : remixes, edits, électro, hip-hop. Morceaux entiers.',
  setup: '',
  status: () => 'ready',
  async search(q) {
    const items = await get<AuTrack[]>(`/tracks/search?query=${encodeURIComponent(q)}&limit=40`);
    return items.filter(playable).map(toResult);
  },
  async trending(genre) {
    const g = genre ? `&genre=${encodeURIComponent(genre)}` : '';
    const items = await get<AuTrack[]>(`/tracks/trending?time=week${g}`);
    return items.filter(playable).map(toResult);
  },
  async toTrackInfo(r): Promise<TrackInfo> {
    return {
      id: trackIdOf(r),
      ref: r.ref,
      title: r.title,
      artist: r.artist,
      uri: streamUrl(r.ref),
      source: 'audius',
      artworkUrl: r.artworkUrl,
    };
  },
};
