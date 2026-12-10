import { readJson, writeJson } from './kv';
import type { ExternalTrack } from './matching';

export type PlaylistService = 'spotify' | 'deezer' | 'text';

export interface PlaylistSummary {
  service: PlaylistService;
  id: string;
  name: string;
  count?: number;
  /** Spotify only gives the content of playlists the user owns (dev mode, Feb 2026). */
  owned?: boolean;
}

export interface ImportedPlaylist extends PlaylistSummary {
  tracks: ExternalTrack[];
}

export const SERVICE_LABEL: Record<PlaylistService, string> = { spotify: 'Spotify', deezer: 'Deezer', text: 'Liste collée' };
export const SERVICE_COLOR: Record<PlaylistService, string> = { spotify: '#1db954', deezer: '#a238ff', text: '#8a93a6' };

/** Playlists the user imported, kept across restarts (with their tracks once opened). */
const KEY = 'playlists.v1';
export const loadSavedPlaylists = () => readJson<(PlaylistSummary | ImportedPlaylist)[]>(KEY, []);
export const savePlaylists = (list: (PlaylistSummary | ImportedPlaylist)[]) => writeJson(KEY, list);
export const isImported = (p: PlaylistSummary | ImportedPlaylist): p is ImportedPlaylist => 'tracks' in p;
