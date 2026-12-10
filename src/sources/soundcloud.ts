import * as AuthSession from 'expo-auth-session';
import { Platform } from 'react-native';
import * as SecureStore from './storage';
import * as WebBrowser from 'expo-web-browser';
import type { TrackInfo } from '../audio/Deck';
import type { OnlineResult, OnlineSource } from './types';

WebBrowser.maybeCompleteAuthSession();

/**
 * SoundCloud integration (OAuth 2.1 + PKCE).
 *
 * Configure in `.env`:
 *   EXPO_PUBLIC_SOUNDCLOUD_CLIENT_ID=...
 *   EXPO_PUBLIC_SOUNDCLOUD_TOKEN_PROXY=https://your-backend/soundcloud/token   (recommended)
 *
 * SoundCloud's token endpoint needs the client secret, which must never ship inside
 * the app. The proxy receives {code, code_verifier, redirect_uri} or {refresh_token}
 * and forwards it to https://secure.soundcloud.com/oauth/token with the secret.
 * For local development only, EXPO_PUBLIC_SOUNDCLOUD_CLIENT_SECRET is accepted.
 */
const CLIENT_ID = process.env.EXPO_PUBLIC_SOUNDCLOUD_CLIENT_ID ?? '';
// On the web build hosted on Vercel, the proxy is the bundled /api/soundcloud/token function.
const TOKEN_PROXY =
  process.env.EXPO_PUBLIC_SOUNDCLOUD_TOKEN_PROXY || (Platform.OS === 'web' ? '/api/soundcloud/token' : '');
const DEV_SECRET = process.env.EXPO_PUBLIC_SOUNDCLOUD_CLIENT_SECRET ?? '';

const API = 'https://api.soundcloud.com';
const discovery: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: 'https://secure.soundcloud.com/authorize',
  tokenEndpoint: 'https://secure.soundcloud.com/oauth/token',
};
const STORE_KEY = 'soundcloud.tokens';

interface Tokens {
  access_token: string;
  refresh_token?: string;
  /** epoch ms */
  expires_at: number;
}

let tokens: Tokens | null = null;

export const soundcloudConfigured = () => CLIENT_ID.length > 0;

export async function restoreSession(): Promise<boolean> {
  const raw = await SecureStore.getItem(STORE_KEY);
  tokens = raw ? (JSON.parse(raw) as Tokens) : null;
  return tokens !== null;
}

export async function logout() {
  tokens = null;
  await SecureStore.deleteItem(STORE_KEY);
}

export const isLoggedIn = () => tokens !== null;

async function exchange(params: Record<string, string>): Promise<void> {
  const body = new URLSearchParams({ client_id: CLIENT_ID, ...params });
  let res: Response;
  if (TOKEN_PROXY) {
    res = await fetch(TOKEN_PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(body)),
    });
  } else {
    if (DEV_SECRET) body.set('client_secret', DEV_SECRET);
    res = await fetch(discovery.tokenEndpoint!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json; charset=utf-8' },
      body: body.toString(),
    });
  }
  if (!res.ok) throw new Error(`SoundCloud token error ${res.status}`);
  const json = await res.json();
  tokens = {
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? tokens?.refresh_token,
    expires_at: Date.now() + (json.expires_in ?? 3600) * 1000 - 60_000,
  };
  await SecureStore.setItem(STORE_KEY, JSON.stringify(tokens));
}

export async function login(): Promise<boolean> {
  if (!CLIENT_ID) throw new Error('EXPO_PUBLIC_SOUNDCLOUD_CLIENT_ID manquant');
  const redirectUri = AuthSession.makeRedirectUri({ scheme: 'djplus', path: 'soundcloud' });
  const request = new AuthSession.AuthRequest({
    clientId: CLIENT_ID,
    redirectUri,
    responseType: AuthSession.ResponseType.Code,
    usePKCE: true,
    codeChallengeMethod: AuthSession.CodeChallengeMethod.S256,
    scopes: [],
  });
  const result = await request.promptAsync(discovery);
  if (result.type !== 'success') return false;
  await exchange({
    grant_type: 'authorization_code',
    code: result.params.code,
    redirect_uri: redirectUri,
    code_verifier: request.codeVerifier!,
  });
  return true;
}

async function accessToken(): Promise<string> {
  if (!tokens) throw new Error('Non connecté à SoundCloud');
  if (Date.now() > tokens.expires_at && tokens.refresh_token) {
    await exchange({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
  }
  return tokens.access_token;
}

async function api<T>(path: string): Promise<T> {
  const token = await accessToken();
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `OAuth ${token}`, Accept: 'application/json; charset=utf-8' },
  });
  if (res.status === 401 && tokens?.refresh_token) {
    tokens.expires_at = 0;
    return api(path);
  }
  if (!res.ok) throw new Error(`SoundCloud ${res.status} sur ${path}`);
  return res.json() as Promise<T>;
}

interface ScTrack {
  urn: string;
  id: number;
  title: string;
  user?: { username: string };
  artwork_url?: string | null;
  access?: 'playable' | 'preview' | 'blocked';
  streamable?: boolean;
  duration: number;
  isrc?: string | null;
  bpm?: number | null;
  key_signature?: string | null;
  genre?: string | null;
}

export interface SoundCloudResult {
  urn: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  durationSec: number;
  isrc?: string;
  genre?: string;
}

const toResult = (t: ScTrack): SoundCloudResult => ({
  urn: t.urn ?? `soundcloud:tracks:${t.id}`,
  title: t.title,
  artist: t.user?.username ?? '',
  artworkUrl: t.artwork_url ?? undefined,
  durationSec: t.duration / 1000,
  isrc: t.isrc ?? undefined,
  genre: t.genre ?? undefined,
});

/** Full-length playable tracks only: previews and blocked tracks can't be mixed. */
export async function searchTracks(q: string): Promise<SoundCloudResult[]> {
  const list = await api<ScTrack[] | { collection: ScTrack[] }>(
    `/tracks?q=${encodeURIComponent(q)}&access=playable&limit=40&linked_partitioning=false`,
  );
  const items = Array.isArray(list) ? list : list.collection;
  return items.filter((t) => t.access === undefined || t.access === 'playable').map(toResult);
}

export async function likedTracks(): Promise<SoundCloudResult[]> {
  const res = await api<{ collection: ScTrack[] }>(`/me/likes/tracks?limit=50&access=playable&linked_partitioning=true`);
  return res.collection.map(toResult);
}

/** Resolves a search result to something a Deck can decode. */
export async function toTrackInfo(r: SoundCloudResult): Promise<TrackInfo> {
  const streams = await api<{ http_mp3_128_url?: string; hls_aac_160_url?: string }>(
    `/tracks/${encodeURIComponent(r.urn)}/streams`,
  );
  const uri = streams.http_mp3_128_url;
  if (!uri) throw new Error("Ce morceau n'a pas de flux MP3 progressif disponible");
  return {
    id: r.urn,
    title: r.title,
    artist: r.artist,
    uri,
    source: 'soundcloud',
    ref: r.urn,
    headers: { Authorization: `OAuth ${await accessToken()}` },
    artworkUrl: r.artworkUrl,
  };
}

const asOnline = (r: SoundCloudResult): OnlineResult => ({
  source: 'soundcloud',
  ref: r.urn,
  title: r.title,
  artist: r.artist,
  durationSec: r.durationSec,
  artworkUrl: r.artworkUrl,
  isrc: r.isrc,
  genre: r.genre,
});

/** SoundCloud as a pluggable online source (see registry.ts). */
export const soundcloud: OnlineSource = {
  id: 'soundcloud',
  label: 'SoundCloud',
  color: '#ff5500',
  blurb: 'Le plus grand catalogue de remixes et sets. Compte SoundCloud requis.',
  setup: 'EXPO_PUBLIC_SOUNDCLOUD_CLIENT_ID + SOUNDCLOUD_CLIENT_ID / SOUNDCLOUD_CLIENT_SECRET (Vercel)',
  status: () => (!soundcloudConfigured() ? 'unconfigured' : isLoggedIn() ? 'ready' : 'login'),
  restore: async () => {
    await restoreSession();
  },
  login,
  logout,
  search: async (q) => (await searchTracks(q)).map(asOnline),
  favourites: async () => (await likedTracks()).map(asOnline),
  toTrackInfo: (r) => toTrackInfo({ urn: r.ref, title: r.title, artist: r.artist, artworkUrl: r.artworkUrl, durationSec: r.durationSec }),
};
