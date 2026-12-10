import type { ExternalTrack } from './matching';

/**
 * Turns a pasted tracklist into tracks to match. Works without any API key, which
 * makes it the universal fallback for Spotify playlists Spotify won't share
 * (playlists you don't own), Apple Music, YouTube Music, Tidal, Beatport charts…
 *
 * Understood formats:
 *  - CSV exports with a header row: Exportify (Spotify), TuneMyMusic, Soundiiz,
 *    Deezer exports… Columns are found by name (title/track name, artist, duration, ISRC).
 *  - Plain lines: "Artist - Title", "1. Artist – Title (3:45)", "Title by Artist",
 *    "Artist\tTitle".
 */

/** RFC 4180-ish CSV line splitter (quotes, doubled quotes, `,` or `;` or tab). */
export function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === '') {
      quoted = true;
      cur = '';
    } else if (ch === sep) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Splits text into logical CSV records (a quoted field may contain a newline). */
function records(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quotes = 0;
  for (const line of text.split(/\r?\n/)) {
    cur = cur ? `${cur}\n${line}` : line;
    quotes += (line.match(/"/g) ?? []).length;
    if (quotes % 2 === 0) {
      out.push(cur);
      cur = '';
      quotes = 0;
    }
  }
  if (cur) out.push(cur);
  return out.filter((l) => l.trim() !== '');
}

const HEADER = {
  title: /^(track ?name|title|titre|name|song|nom du titre|track)$/i,
  artist: /^(artist ?name\(?s?\)?|artists?|artiste\(?s?\)?|nom de l'artiste)$/i,
  duration: /^(duration|durée|duration ?\(ms\)|track duration ?\(ms\)|length|time)$/i,
  isrc: /^isrc$/i,
};

function findCol(head: string[], re: RegExp): number {
  return head.findIndex((h) => re.test(h.replace(/^﻿/, '').trim()));
}

/** "3:45", "1:02:03", "225000" (ms, from a "(ms)" column) or "225" (seconds). */
export function parseDuration(s: string | undefined, header = ''): number {
  if (!s) return 0;
  const v = s.trim();
  if (/^\d+(:\d{1,2}){1,2}$/.test(v)) return v.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return /ms/i.test(header) || n > 10_000 ? n / 1000 : n;
}

const DASH = /\s+[-–—]\s+/;

/** One plain-text line → track, or null when it doesn't look like a track. */
export function parseLine(raw: string): ExternalTrack | null {
  let s = raw.trim();
  if (!s || s.startsWith('#')) return null;
  s = s.replace(/^\s*(?:\d{1,3}[.)]|[-*•])\s*/, ''); // "1." "2)" "- " "• "
  let durationSec = 0;
  const dur = s.match(/[\s([]+(\d{1,2}:\d{2}(?::\d{2})?)[)\]]?\s*$/);
  if (dur) {
    durationSec = parseDuration(dur[1]);
    s = s.slice(0, dur.index).trim();
  }
  let artist = '';
  let title = '';
  if (s.includes('\t')) {
    [artist, title] = s.split('\t').map((x) => x.trim());
  } else if (DASH.test(s)) {
    const i = s.search(DASH);
    artist = s.slice(0, i).trim();
    title = s.slice(i).replace(DASH, '').trim();
  } else {
    const by = s.match(/^(.+?)\s+(?:by|par)\s+(.+)$/i);
    if (!by) return null;
    title = by[1].trim();
    artist = by[2].trim();
  }
  if (!artist || !title) return null;
  return { title, artist, durationSec };
}

export function parseTrackList(text: string): ExternalTrack[] {
  const rows = records(text.replace(/^﻿/, ''));
  if (!rows.length) return [];
  const first = rows[0];
  const sep = [',', ';', '\t'].map((c) => ({ c, n: splitCsvLine(first, c).length })).sort((a, b) => b.n - a.n)[0];
  if (sep.n > 1) {
    const head = splitCsvLine(first, sep.c);
    const ti = findCol(head, HEADER.title);
    const ai = findCol(head, HEADER.artist);
    if (ti >= 0 && ai >= 0) {
      const di = findCol(head, HEADER.duration);
      const ii = findCol(head, HEADER.isrc);
      return rows
        .slice(1)
        .map((r) => splitCsvLine(r, sep.c))
        .map((c) => ({
          title: c[ti] ?? '',
          // Exportify joins several artists with "," inside one field, others with ";".
          artist: (c[ai] ?? '').split(/\s*;\s*/).join(', '),
          durationSec: di >= 0 ? parseDuration(c[di], head[di]) : 0,
          isrc: ii >= 0 && c[ii] ? c[ii] : undefined,
        }))
        .filter((t) => t.title && t.artist);
    }
  }
  return rows.map(parseLine).filter((t): t is ExternalTrack => t !== null);
}
