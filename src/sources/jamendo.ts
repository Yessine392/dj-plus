import type { TrackInfo } from '../audio/Deck';
import { trackIdOf, type OnlineResult, type OnlineSource } from './types';

/**
 * Jamendo: 600k+ Creative Commons tracks, full length. Needs a free client id
 * (https://devportal.jamendo.com). Licences are mostly non-commercial: fine for
 * practice and personal sets; paid gigs need Jamendo Licensing.
 */
const API = 'https://api.jamendo.com/v3.0';
const CLIENT_ID = process.env.EXPO_PUBLIC_JAMENDO_CLIENT_ID ?? '';

interface JmTrack {
  id: string;
  name: string;
  artist_name: string;
  duration: number;
  audio: string;
  image?: string;
  musicinfo?: { tags?: { genres?: string[] } };
}

async function tracks(params: string): Promise<OnlineResult[]> {
  const res = await fetch(`${API}/tracks/?client_id=${CLIENT_ID}&format=json&limit=40&audioformat=mp32&imagesize=200&include=musicinfo&${params}`);
  if (!res.ok) throw new Error(`Jamendo ${res.status}`);
  const json = (await res.json()) as { headers?: { status: string; error_message?: string }; results: JmTrack[] };
  if (json.headers?.status === 'failed') throw new Error(`Jamendo : ${json.headers.error_message ?? 'erreur'}`);
  return json.results
    .filter((t) => t.audio)
    .map((t) => ({
      source: 'jamendo' as const,
      ref: t.id,
      title: t.name,
      artist: t.artist_name,
      durationSec: t.duration,
      artworkUrl: t.image || undefined,
      genre: t.musicinfo?.tags?.genres?.[0],
    }));
}

/** Audio URL of a track: Jamendo's storage URL is stable for a given id. */
export const streamUrl = (id: string) => `https://prod-1.storage.jamendo.com/?trackid=${encodeURIComponent(id)}&format=mp32`;

export const jamendo: OnlineSource = {
  id: 'jamendo',
  label: 'Jamendo',
  color: '#f59e0b',
  blurb: 'Musique libre (Creative Commons), morceaux entiers. Clé gratuite.',
  setup: 'EXPO_PUBLIC_JAMENDO_CLIENT_ID (gratuit sur devportal.jamendo.com)',
  status: () => (CLIENT_ID ? 'ready' : 'unconfigured'),
  search: (q) => tracks(`search=${encodeURIComponent(q)}`),
  trending: (genre) => tracks(`order=popularity_week${genre ? `&tags=${encodeURIComponent(genre.toLowerCase().replace(/[^a-z]+/g, ''))}` : ''}`),
  async toTrackInfo(r): Promise<TrackInfo> {
    return { id: trackIdOf(r), ref: r.ref, title: r.title, artist: r.artist, uri: streamUrl(r.ref), source: 'jamendo', artworkUrl: r.artworkUrl };
  },
};
