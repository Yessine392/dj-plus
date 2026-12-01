/**
 * Matching a track from a playlist service (Spotify, Deezer…) to a mixable
 * source (SoundCloud today). Pure functions, covered by matching.test.ts.
 */

export interface ExternalTrack {
  title: string;
  artist: string;
  durationSec: number;
  isrc?: string;
}

export interface Candidate {
  title: string;
  artist: string;
  durationSec: number;
}

const NOISE = /\b(official|audio|video|clip|lyrics?|hd|hq|free download|out now|premiere)\b/g;

/** Lowercase, strip accents, punctuation, "feat." and noise words. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[([](?:feat|ft|with)\.?[^)\]]*[)\]]/g, ' ')
    .replace(/\b(?:feat|ft)\.?\s.*$/g, ' ')
    .replace(/[([](?:[^)\]]*)(?:official|audio|video|lyrics?)[^)\]]*[)\]]/g, ' ')
    .replace(NOISE, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Keeps the remix/edit tag, which matters for DJs: "Song (Extended Mix)" ≠ "Song". */
export function versionTag(title: string): string {
  const m = title.toLowerCase().match(/[([]([^)\]]*(?:remix|mix|edit|version|bootleg|rework|vip|dub)[^)\]]*)[)\]]/);
  return m ? normalize(m[1]) : '';
}

function tokens(s: string): Set<string> {
  return new Set(normalize(s).split(' ').filter(Boolean));
}

/** Dice coefficient on word sets, 0..1. */
export function similarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return (2 * inter) / (ta.size + tb.size);
}

/**
 * Score in 0..1. SoundCloud uploads often put "Artist - Title" in the title and
 * the label/uploader as user, so the artist is also searched inside the title.
 */
export function matchScore(want: ExternalTrack, c: Candidate): number {
  const titleSim = Math.max(similarity(want.title, c.title), similarity(`${want.artist} ${want.title}`, c.title));
  const artistInTitle = similarity(want.artist, c.title) > 0 && normalize(c.title).includes(normalize(want.artist));
  const artistSim = Math.max(similarity(want.artist, c.artist), artistInTitle ? 1 : 0);

  const wantTag = versionTag(want.title);
  const candTag = versionTag(c.title);
  const tagPenalty = wantTag === candTag ? 0 : wantTag && candTag ? 0.25 : 0.15;

  let durScore = 0.5;
  if (want.durationSec > 0 && c.durationSec > 0) {
    const diff = Math.abs(want.durationSec - c.durationSec);
    durScore = diff <= 3 ? 1 : diff <= 15 ? 0.8 : diff <= 45 ? 0.4 : 0;
  }

  const score = 0.5 * titleSim + 0.3 * artistSim + 0.2 * durScore - tagPenalty;
  return Math.max(0, Math.min(1, score));
}

export const MATCH_THRESHOLD = 0.6;

export function bestMatch<T extends Candidate>(want: ExternalTrack, candidates: T[]): { item: T; score: number } | null {
  let best: { item: T; score: number } | null = null;
  for (const c of candidates) {
    const score = matchScore(want, c);
    if (!best || score > best.score) best = { item: c, score };
  }
  return best && best.score >= MATCH_THRESHOLD ? best : null;
}

/** Query sent to the mixable source's search. */
export function searchQuery(t: ExternalTrack): string {
  const artist = t.artist.split(/,|&| x | feat/i)[0].trim();
  return `${artist} ${t.title.replace(/[([](?:feat|ft)[^)\]]*[)\]]/gi, '')}`.replace(/\s+/g, ' ').trim();
}
