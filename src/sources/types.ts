import type { TrackInfo } from '../audio/Deck';

/** Online sources DJ + can actually play (full-length audio). */
export type SourceId = 'audius' | 'soundcloud' | 'jamendo';

/** A search result from any online source. */
export interface OnlineResult {
  source: SourceId;
  /** Id on that source. */
  ref: string;
  title: string;
  artist: string;
  durationSec: number;
  artworkUrl?: string;
  /** Tempo and Camelot key when the source provides them (Audius does). */
  bpm?: number;
  key?: string | null;
  isrc?: string;
  genre?: string;
}

/**
 * Status of a source:
 *  ready        can search and play
 *  login        configured, the user must sign in
 *  unconfigured a key is missing (see `setup`)
 */
export type SourceStatus = 'ready' | 'login' | 'unconfigured';

export interface OnlineSource {
  id: SourceId;
  label: string;
  color: string;
  /** One line shown under the source in the "Sources" panel. */
  blurb: string;
  /** What to configure when the source is unconfigured. */
  setup: string;
  status(): SourceStatus;
  restore?(): Promise<void>;
  login?(): Promise<boolean>;
  logout?(): Promise<void>;
  search(q: string): Promise<OnlineResult[]>;
  /** Popular tracks, optionally for a genre (for an empty search box). */
  trending?(genre?: string): Promise<OnlineResult[]>;
  /** The user's own favourites on that service. */
  favourites?(): Promise<OnlineResult[]>;
  /** Something a Deck can decode right now (fresh URL / token). */
  toTrackInfo(r: OnlineResult): Promise<TrackInfo>;
}

/** Library id of an online track. SoundCloud keeps its URN for older caches. */
export const trackIdOf = (r: Pick<OnlineResult, 'source' | 'ref'>) => (r.source === 'soundcloud' ? r.ref : `${r.source}:${r.ref}`);
