/**
 * Offline understanding of short commands, typed or spoken, in French or English
 * ("monte l'énergie", "next", "joue Daft Punk", "lance l'auto dj"...).
 * Used when the Claude proxy isn't reachable, and as an instant path for voice commands.
 * Pure, tested in Node.
 */
import type { AiAction } from './actions.ts';

export type IntentId = 'suggest' | 'build' | 'keep' | 'cool' | 'autoOn' | 'autoOff' | 'transition' | 'sync' | 'review' | 'play' | 'help' | 'notFound' | 'unknown';

export interface Intent {
  id: IntentId;
  actions: AiAction[];
  /** For `play`: the track found, or the query that found nothing. */
  title?: string;
  query?: string;
}

export interface LibraryEntry {
  id: string;
  title: string;
  artist?: string;
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Library track best matching free text (every word in title + artist), or null. */
export function findTrack(lib: LibraryEntry[], query: string): LibraryEntry | null {
  const words = fold(query).split(' ').filter((w) => w.length > 1);
  if (!words.length) return null;
  let best: LibraryEntry | null = null;
  let bestHits = 0;
  for (const t of lib) {
    const hay = fold(`${t.title} ${t.artist ?? ''}`);
    const hits = words.filter((w) => hay.includes(w)).length;
    if (hits > bestHits) {
      best = t;
      bestHits = hits;
    }
  }
  return best && bestHits >= Math.ceil(words.length / 2) ? best : null;
}

const RULES: [IntentId, RegExp][] = [
  ['help', /^(aide|help|\?|que sais tu faire|tu sais faire quoi|what can you do)/],
  ['autoOff', /\b(auto ?dj)\b.*\b(off|stop|coupe|arrete|desactive|eteins)\b|\b(off|stop|coupe|arrete|desactive|eteins)\b.*\bauto ?dj\b/],
  ['autoOn', /\bauto ?dj\b|\b(mixe|mix) (tout )?seul\b|\btake over\b/],
  ['build', /\b(monte|plus d energie|chauffe|fais monter|pousse|build|pump|energy up|harder|plus fort|peak)\b/],
  ['cool', /\b(calme|redescend|baisse l energie|cool|chill|slow|doux|plus doux|wind down|calm)\b/],
  ['keep', /\b(garde|maintiens?|meme energie|keep|hold|stay)\b/],
  ['review', /\b(analyse|bilan|review|comment (est|etait) (mon|le) (set|mix)|how (is|was) my (set|mix)|feedback|note mon)\b/],
  ['sync', /\b(sync|synchronise|cale le tempo|cale)\b/],
  ['transition', /\b(transition|enchaine|mixe maintenant|lance la suite|go|drop it|mix now|blend)\b/],
  ['suggest', /\b(suivant|prochain|propose|suggere|suggestion|(quoi|que|qu est ce que je) (jouer|passer|mettre|joue)|ensuite|la suite|next|suggest|what should i play|apres)\b/],
];

const PLAY = /^(?:joue|jouer|charge|charger|mets|mettre|passe|play|load|queue|ajoute)\s+(.+)$/;

export function parseIntent(text: string, lib: LibraryEntry[]): Intent {
  const t = fold(text);
  if (!t) return { id: 'unknown', actions: [] };
  const play = PLAY.exec(t);
  if (play) {
    const query = play[1].replace(/\b(sur|on) (le )?(deck )?[ab]$/, '').trim();
    const deckM = /\b(?:sur|on) (?:le )?(?:deck )?([ab])$/.exec(t);
    const found = findTrack(lib, query);
    if (!found) return { id: 'notFound', actions: [], query };
    const deck = deckM ? (deckM[1].toUpperCase() as 'A' | 'B') : null;
    const queue = /^(queue|ajoute)/.test(t);
    return {
      id: 'play',
      title: found.title,
      actions: [queue ? { type: 'queue', trackId: found.id } : { type: 'load', trackId: found.id, deck }],
    };
  }
  for (const [id, re] of RULES) {
    if (!re.test(t)) continue;
    switch (id) {
      case 'build':
      case 'keep':
      case 'cool':
        return { id, actions: [{ type: 'energyMode', mode: id }, { type: 'suggest' }] };
      case 'autoOn':
        return { id, actions: [{ type: 'autoDj', on: true }] };
      case 'autoOff':
        return { id, actions: [{ type: 'autoDj', on: false }] };
      case 'transition':
        return { id, actions: [{ type: 'transition' }] };
      case 'sync':
        return { id, actions: [{ type: 'sync', deck: null }] };
      case 'review':
        return { id, actions: [{ type: 'review' }] };
      case 'suggest':
        return { id, actions: [{ type: 'suggest' }] };
      default:
        return { id, actions: [] };
    }
  }
  return { id: 'unknown', actions: [] };
}
