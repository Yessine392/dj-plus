import { bestMatch, searchQuery, type ExternalTrack } from './matching';
import * as sc from './soundcloud';

export type PlaylistService = 'spotify' | 'deezer';

export interface PlaylistSummary {
  service: PlaylistService;
  id: string;
  name: string;
  count?: number;
}

export interface ImportedPlaylist extends PlaylistSummary {
  tracks: ExternalTrack[];
}

export type MatchState =
  | { status: 'pending' }
  | { status: 'searching' }
  | { status: 'found'; result: sc.SoundCloudResult; score: number }
  | { status: 'missing' }
  | { status: 'error'; message: string };

/** Looks a playlist track up on SoundCloud and keeps the best confident match. */
export async function findOnSoundCloud(t: ExternalTrack): Promise<MatchState> {
  try {
    const results = await sc.searchTracks(searchQuery(t));
    const m = bestMatch(
      t,
      results.map((r) => ({ ...r, durationSec: r.durationSec })),
    );
    return m ? { status: 'found', result: m.item, score: m.score } : { status: 'missing' };
  } catch (e) {
    return { status: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}
