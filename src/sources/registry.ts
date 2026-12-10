import type { TrackInfo } from '../audio/Deck';
import { audius, streamUrl as audiusStream } from './audius';
import { jamendo, streamUrl as jamendoStream } from './jamendo';
import { readJson, writeJson } from './kv';
import { bestMatch, interleave, searchQuery, type ExternalTrack } from './matching';
import { soundcloud } from './soundcloud';
import { trackIdOf, type OnlineResult, type OnlineSource, type SourceId } from './types';

/**
 * All online sources, in the order they are tried. Adding Beatport, Tidal or a
 * real Spotify/Deezer stream later = one more object implementing OnlineSource.
 */
export const SOURCES: OnlineSource[] = [soundcloud, audius, jamendo];

export const sourceById = (id: SourceId) => SOURCES.find((s) => s.id === id)!;
export const readySources = () => SOURCES.filter((s) => s.status() === 'ready');

let restored: Promise<void> | null = null;
/** Restores saved sign-ins once (SoundCloud tokens…). */
export function restoreSources(): Promise<void> {
  restored ??= Promise.all(SOURCES.map((s) => s.restore?.().catch(() => undefined))).then(() => undefined);
  return restored;
}

export interface SearchOutcome {
  results: OnlineResult[];
  /** Sources that failed, with the reason. */
  errors: Partial<Record<SourceId, string>>;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Searches every ready source in parallel and interleaves the results. */
export async function searchAll(q: string, only?: SourceId | null): Promise<SearchOutcome> {
  const sources = readySources().filter((s) => !only || s.id === only);
  const errors: SearchOutcome['errors'] = {};
  const lists = await Promise.all(
    sources.map((s) =>
      s.search(q).catch((e) => {
        errors[s.id] = msg(e);
        return [] as OnlineResult[];
      }),
    ),
  );
  return { results: interleave(lists), errors };
}

/** Fresh playable track for a deck (SoundCloud needs a new signed URL + token). */
export async function resolvePlayable(t: TrackInfo): Promise<TrackInfo> {
  if (t.source === 'local' || !t.ref) return t;
  if (t.source === 'audius' || t.source === 'jamendo') return t; // stable URLs
  const src = sourceById(t.source);
  if (src.status() !== 'ready') throw new Error(`Connecte ${src.label} pour lire ce morceau`);
  const fresh = await src.toTrackInfo({ source: t.source, ref: t.ref, title: t.title, artist: t.artist ?? '', durationSec: 0, artworkUrl: t.artworkUrl });
  return { ...t, uri: fresh.uri, headers: fresh.headers };
}

/**
 * Library entry for an online result, without any network call. SoundCloud gets
 * its (short-lived) stream URL only when the track is loaded on a deck.
 */
export function libraryTrackOf(r: OnlineResult): TrackInfo {
  const uri = r.source === 'audius' ? audiusStream(r.ref) : r.source === 'jamendo' ? jamendoStream(r.ref) : '';
  return { id: trackIdOf(r), ref: r.ref, title: r.title, artist: r.artist, uri, source: r.source, artworkUrl: r.artworkUrl };
}

// ---------- playlist matching ----------

export type MatchState =
  | { status: 'pending' }
  | { status: 'searching' }
  | { status: 'found'; result: OnlineResult; score: number; manual?: boolean }
  | { status: 'missing'; tried: SourceId[] }
  | { status: 'error'; message: string };

type Saved = Extract<MatchState, { status: 'found' | 'missing' }>;

/** Matches survive restarts: re-opening a 300-track playlist is instant. */
const cache = new Map<string, MatchState>();
let loaded: Promise<void> | null = null;
const CACHE_KEY = 'matches.v1';

export const matchKey = (t: { artist: string; title: string }) => `${t.artist}|${t.title}`.toLowerCase();

export function loadMatches(): Promise<void> {
  loaded ??= readJson<Record<string, Saved>>(CACHE_KEY, {}).then((obj) => {
    for (const [k, v] of Object.entries(obj)) if (!cache.has(k)) cache.set(k, v);
  });
  return loaded;
}

function saveMatches() {
  const out: Record<string, Saved> = {};
  for (const [k, v] of cache) if (v.status === 'found' || v.status === 'missing') out[k] = v;
  writeJson(CACHE_KEY, out, 1500);
}

export const getMatch = (t: ExternalTrack): MatchState => cache.get(matchKey(t)) ?? { status: 'pending' };

export function setMatch(t: ExternalTrack, m: MatchState) {
  cache.set(matchKey(t), m);
  if (m.status === 'found' || m.status === 'missing') saveMatches();
}

/** True when the track still needs a lookup (never searched, or a new source got connected since). */
export function needsLookup(t: ExternalTrack): boolean {
  const m = getMatch(t);
  if (m.status === 'pending' || m.status === 'error') return true;
  if (m.status === 'missing') return readySources().some((s) => !m.tried.includes(s.id));
  return false;
}

/** Candidates on every ready source, best first (used for manual correction too). */
export async function candidatesFor(t: ExternalTrack): Promise<OnlineResult[]> {
  const { results } = await searchAll(searchQuery(t));
  return results;
}

/** Looks a playlist track up on every ready source and keeps the best confident match. */
export async function findMatch(t: ExternalTrack): Promise<MatchState> {
  const sources = readySources();
  if (!sources.length) return { status: 'error', message: 'Aucune source en ligne disponible' };
  const { results, errors } = await searchAll(searchQuery(t));
  const m = bestMatch(t, results);
  if (m) return { status: 'found', result: m.item, score: m.score };
  const failed = Object.keys(errors) as SourceId[];
  if (failed.length === sources.length) return { status: 'error', message: errors[failed[0]] ?? 'erreur' };
  return { status: 'missing', tried: sources.map((s) => s.id).filter((id) => !failed.includes(id)) };
}
