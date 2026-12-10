/**
 * Library search / sort / "what mixes next" filter (pure, tested in Node).
 */
import { bpmCompatible, harmony, type Harmony } from '../audio/key.ts';

export interface LibItem {
  id: string;
  title: string;
  artist?: string;
  addedAt?: number;
  bpm?: number;
  key?: string | null;
}

export type SortBy = 'added' | 'title' | 'bpm' | 'key';

/** Reference to mix into: the tempo and key currently heard on the other deck. */
export interface MixTarget {
  bpm: number;
  key: string | null;
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** Every word of the query must appear in title or artist (accents ignored). */
export function matchesQuery(item: LibItem, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(`${item.title} ${item.artist ?? ''}`);
  return words.every((w) => hay.includes(w));
}

const camelotNum = (k?: string | null) => {
  const m = k ? /^(\d+)([AB])$/.exec(k) : null;
  return m ? Number(m[1]) * 2 + (m[2] === 'B' ? 1 : 0) : 999;
};

const HARMONY_RANK: Record<Harmony, number> = { perfect: 0, compatible: 1, energy: 2, clash: 3 };

/**
 * Score of how well `item` follows `target`: lower is better.
 * Harmony counts most, then tempo distance (half/double time allowed).
 */
export function mixScore(item: LibItem, target: MixTarget): number {
  const h = item.key && target.key ? HARMONY_RANK[harmony(target.key, item.key)] : 2.5;
  let tempo = 1;
  if (item.bpm && target.bpm) {
    tempo = Math.min(...[0.5, 1, 2].map((f) => Math.abs((item.bpm! * f) / target.bpm - 1)));
  }
  return h + tempo * 10;
}

export function queryLibrary<T extends LibItem>(
  items: T[],
  opts: { q?: string; sort?: SortBy; compatibleWith?: MixTarget | null },
): T[] {
  let out = items.filter((t) => matchesQuery(t, opts.q ?? ''));
  const target = opts.compatibleWith;
  if (target) {
    out = out.filter((t) => {
      const okKey = !t.key || !target.key || harmony(target.key, t.key) !== 'clash';
      const okBpm = !t.bpm || !target.bpm || bpmCompatible(target.bpm, t.bpm, 0.08);
      return okKey && okBpm;
    });
    return out.sort((a, b) => mixScore(a, target) - mixScore(b, target));
  }
  const sort = opts.sort ?? 'added';
  const cmp: Record<SortBy, (a: T, b: T) => number> = {
    added: (a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0),
    title: (a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }),
    bpm: (a, b) => (a.bpm || 999) - (b.bpm || 999),
    key: (a, b) => camelotNum(a.key) - camelotNum(b.key),
  };
  return [...out].sort(cmp[sort]);
}

/**
 * Auto DJ choice: the next track to play after `target`, skipping `exclude`
 * (already played / on a deck). Prefers harmonic + tempo-compatible tracks,
 * falls back to the closest one by mix score.
 */
export function pickNext<T extends LibItem>(items: T[], target: MixTarget | null, exclude: Set<string>): T | null {
  const pool = items.filter((t) => !exclude.has(t.id));
  if (!pool.length) return null;
  if (!target) return pool[0];
  const compatible = queryLibrary(pool, { compatibleWith: target });
  if (compatible.length) return compatible[0];
  return [...pool].sort((a, b) => mixScore(a, target) - mixScore(b, target))[0];
}
