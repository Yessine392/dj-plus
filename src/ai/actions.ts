/**
 * What the companion can do in the app. The same list is used by the offline command
 * parser (intents.ts) and by Claude through the proxy (api/_ai-core.js): the app checks
 * every action (known track ids, ranges) before running it, so a reply can never do
 * more than these few, reversible things.
 */
import type { EnergyMode } from './suggest.ts';

export type DeckKey = 'A' | 'B';

export type AiAction =
  | { type: 'suggest' }
  | { type: 'load'; trackId: string; deck: DeckKey | null }
  | { type: 'queue'; trackId: string }
  | { type: 'autoDj'; on: boolean }
  | { type: 'energyMode'; mode: EnergyMode }
  | { type: 'transition' }
  | { type: 'sync'; deck: DeckKey | null }
  | { type: 'keyShift'; deck: DeckKey | null; semitones: number }
  | { type: 'review' };

const MODES: EnergyMode[] = ['auto', 'build', 'keep', 'cool'];
const deckOf = (v: unknown): DeckKey | null => (v === 'A' || v === 'B' ? v : null);

/**
 * Keeps only well-formed actions that refer to tracks we know.
 * Accepts the loose shape the model returns (every field present, unused ones null).
 */
export function sanitizeActions(raw: unknown, knownIds: Set<string>, max = 4): AiAction[] {
  if (!Array.isArray(raw)) return [];
  const out: AiAction[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const a = r as Record<string, unknown>;
    const id = typeof a.trackId === 'string' ? a.trackId : '';
    switch (a.type) {
      case 'suggest':
      case 'transition':
      case 'review':
        out.push({ type: a.type });
        break;
      case 'load':
        if (knownIds.has(id)) out.push({ type: 'load', trackId: id, deck: deckOf(a.deck) });
        break;
      case 'queue':
        if (knownIds.has(id)) out.push({ type: 'queue', trackId: id });
        break;
      case 'autoDj':
        if (typeof a.on === 'boolean') out.push({ type: 'autoDj', on: a.on });
        break;
      case 'energyMode':
        if (MODES.includes(a.mode as EnergyMode)) out.push({ type: 'energyMode', mode: a.mode as EnergyMode });
        break;
      case 'sync':
        out.push({ type: 'sync', deck: deckOf(a.deck) });
        break;
      case 'keyShift': {
        const n = typeof a.semitones === 'number' ? Math.round(a.semitones) : NaN;
        if (Number.isFinite(n) && Math.abs(n) <= 6) out.push({ type: 'keyShift', deck: deckOf(a.deck), semitones: n });
        break;
      }
    }
    if (out.length >= max) break;
  }
  return out;
}
