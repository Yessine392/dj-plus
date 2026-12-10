import * as AuthSession from 'expo-auth-session';
import * as SecureStore from './storage';
import type { ExternalTrack } from './matching';
import type { ImportedPlaylist, PlaylistSummary } from './playlists';

/**
 * Spotify: playlist IMPORT only (metadata). Spotify audio cannot be mixed outside of
 * Spotify's DJ partner programme, so tracks are matched to SoundCloud for playback.
 *
 * Uses Authorization Code + PKCE (no client secret needed).
 *   EXPO_PUBLIC_SPOTIFY_CLIENT_ID=...
 * Redirect URI to register in the Spotify dashboard: djplus://spotify
 *
 * Development-mode apps are limited to 5 allow-listed Premium users; a public release
 * needs Spotify's extended quota (company + review).
 */
const CLIENT_ID = process.env.EXPO_PUBLIC_SPOTIFY_CLIENT_ID ?? '';
const API = 'https://api.spotify.com/v1';
const discovery: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: 'https://accounts.spotify.com/authorize',
  tokenEndpoint: 'https://accounts.spotify.com/api/token',
};
const STORE_KEY = 'spotify.tokens';
const SCOPES = ['playlist-read-private', 'playlist-read-collaborative', 'user-library-read'];

interface Tokens {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
}
let tokens: Tokens | null = null;

export const spotifyConfigured = () => CLIENT_ID.length > 0;
export const spotifyLoggedIn = () => tokens !== null;

export async function restoreSpotify(): Promise<boolean> {
  const raw = await SecureStore.getItem(STORE_KEY);
  tokens = raw ? (JSON.parse(raw) as Tokens) : null;
  return tokens !== null;
}

export async function logoutSpotify() {
  tokens = null;
  await SecureStore.deleteItem(STORE_KEY);
}

async function save(res: AuthSession.TokenResponse) {
  tokens = {
    access_token: res.accessToken,
    refresh_token: res.refreshToken ?? tokens?.refresh_token,
    expires_at: Date.now() + (res.expiresIn ?? 3600) * 1000 - 60_000,
  };
  await SecureStore.setItem(STORE_KEY, JSON.stringify(tokens));
}

export async function loginSpotify(): Promise<boolean> {
  if (!CLIENT_ID) throw new Error('EXPO_PUBLIC_SPOTIFY_CLIENT_ID manquant');
  const redirectUri = AuthSession.makeRedirectUri({ scheme: 'djplus', path: 'spotify' });
  const request = new AuthSession.AuthRequest({
    clientId: CLIENT_ID,
    redirectUri,
    scopes: SCOPES,
    usePKCE: true,
    responseType: AuthSession.ResponseType.Code,
  });
  const result = await request.promptAsync(discovery);
  if (result.type !== 'success') return false;
  const res = await AuthSession.exchangeCodeAsync(
    { clientId: CLIENT_ID, code: result.params.code, redirectUri, extraParams: { code_verifier: request.codeVerifier! } },
    discovery,
  );
  await save(res);
  return true;
}

async function token(): Promise<string> {
  if (!tokens) throw new Error('Non connecté à Spotify');
  if (Date.now() > tokens.expires_at && tokens.refresh_token) {
    const res = await AuthSession.refreshAsync({ clientId: CLIENT_ID, refreshToken: tokens.refresh_token }, discovery);
    await save(res);
  }
  return tokens.access_token;
}

/**
 * Since February 2026, development-mode apps only get the content of playlists the
 * user owns or collaborates on. Others return metadata only (or 403).
 */
export const NOT_OWNED =
  "Spotify ne donne le contenu que de tes propres playlists. Astuce : dans Spotify, sélectionne tous les titres (Ctrl/Cmd+A) → Ajouter à une playlist → Nouvelle playlist, puis recharge. Ou exporte-la en CSV (exportify.app) et colle-la dans « Coller une liste ».";

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url.startsWith('http') ? url : `${API}${url}`, {
    headers: { Authorization: `Bearer ${await token()}` },
  });
  if (res.status === 403) throw new Error(NOT_OWNED);
  if (!res.ok) throw new Error(`Spotify ${res.status}`);
  return res.json() as Promise<T>;
}

interface Page<T> {
  items: T[];
  next: string | null;
}
interface SpTrack {
  type?: string;
  name: string;
  duration_ms: number;
  artists: { name: string }[];
  external_ids?: { isrc?: string };
}
/** Since Feb 2026 playlist entries use `item`; `track` kept as a fallback. */
interface SpEntry {
  item?: SpTrack | null;
  track?: SpTrack | null;
}

async function all<T>(first: string, max = 1000): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = first;
  while (url && out.length < max) {
    const page: Page<T> = await get<Page<T>>(url);
    out.push(...page.items);
    url = page.next;
  }
  return out;
}

const toExternal = (t: SpTrack): ExternalTrack => ({
  title: t.name,
  artist: t.artists.map((a) => a.name).join(', '),
  durationSec: t.duration_ms / 1000,
  isrc: t.external_ids?.isrc,
});

interface SpPlaylist {
  id: string;
  name: string;
  owner?: { id: string };
  collaborative?: boolean;
  items?: { total: number };
  tracks?: { total: number };
}

let meId: string | null = null;
async function myId(): Promise<string | null> {
  if (!meId) meId = (await get<{ id: string }>('/me').catch(() => null))?.id ?? null;
  return meId;
}

const toSummary = (p: SpPlaylist, me: string | null): PlaylistSummary => ({
  service: 'spotify',
  id: p.id,
  name: p.name,
  count: p.items?.total ?? p.tracks?.total,
  owned: !me || p.owner?.id === me || !!p.collaborative,
});

export async function spotifyPlaylists(): Promise<PlaylistSummary[]> {
  const [items, me] = await Promise.all([all<SpPlaylist>('/me/playlists?limit=50', 500), myId()]);
  return [{ service: 'spotify', id: 'liked', name: 'Titres likés', owned: true }, ...items.map((p) => toSummary(p, me))];
}

/** open.spotify.com/playlist/ID (with or without /intl-fr/), spotify:playlist:ID, or a bare id. */
export function parseSpotifyLink(input: string): string | null {
  const s = input.trim();
  const m = s.match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/|spotify:playlist:)([A-Za-z0-9]{22})/);
  if (m) return m[1];
  return /^[A-Za-z0-9]{22}$/.test(s) ? s : null;
}

export async function spotifyPlaylistSummary(id: string): Promise<PlaylistSummary> {
  const [p, me] = await Promise.all([get<SpPlaylist>(`/playlists/${id}?fields=id,name,owner(id),collaborative,items(total),tracks(total)`), myId()]);
  return toSummary(p, me);
}

export async function spotifyPlaylist(summary: PlaylistSummary): Promise<ImportedPlaylist> {
  let entries: SpEntry[];
  if (summary.id === 'liked') {
    entries = await all<{ track: SpTrack }>('/me/tracks?limit=50', 500);
  } else {
    entries = await all<SpEntry>(`/playlists/${summary.id}/items?limit=50&additional_types=track`);
  }
  if (summary.id !== 'liked' && !entries.length && summary.owned === false) throw new Error(NOT_OWNED);
  const tracks = entries
    .map((e) => e.item ?? e.track)
    .filter((t): t is SpTrack => !!t && (t.type === undefined || t.type === 'track'))
    .map(toExternal);
  return { ...summary, tracks, count: tracks.length };
}
