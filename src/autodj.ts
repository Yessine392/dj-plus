import type { Deck, DeckId, TrackInfo } from './audio/Deck';
import { engine } from './audio/engine';
import { candidates, currentPlan, playedTracks, useCompanion } from './ai/companion';
import { suggestNext } from './ai/suggest';
import { useApp } from './store';

/**
 * Auto DJ: keeps the party going on its own.
 *  - loads the next track (queue first, otherwise the best harmonic/tempo match
 *    not played yet) on the idle deck,
 *  - 16 beats before the end of the playing track, syncs the next one, starts it
 *    on the beat and runs the AUTO crossfade.
 * Every manual control keeps working; touching the crossfader cancels the fade only.
 */
let timer: ReturnType<typeof setInterval> | null = null;
let loadingNext = false;
/** Track id we already started a transition into (so we don't start it twice). */
let transitionTo: string | null = null;
/** Tracks that failed to load (unreadable file, dead link): never picked again. */
const failed = new Set<string>();

const FADE_BEATS = 16;

/** Deck the crossfader currently favours. */
function liveDeck(): DeckId {
  return useApp.getState().crossfader <= 0 ? 'A' : 'B';
}

function nextTrackId(target: Deck | null, onDecks: Set<string>) {
  const s = useApp.getState();
  const queued = s.queue.find((id) => !onDecks.has(id) && !failed.has(id) && s.library.some((t) => t.id === id));
  if (queued) return queued;
  // The companion's brain: harmony, tempo, and the energy direction chosen for the set.
  const exclude = new Set([...Object.keys(s.played), ...onDecks, ...failed]);
  const ref = target?.track && target.bpm > 0 ? { bpm: target.currentBpm, key: target.currentKey, energy: target.energyInfo.energy, artist: target.track.artist } : null;
  const played = playedTracks();
  const [best] = suggestNext(candidates(), ref, {
    exclude,
    mode: useCompanion.getState().mode,
    recentEnergy: played.map((p) => p.energy).filter((e): e is number => e !== undefined),
    recentKeys: played.map((p) => p.key),
    setMinutes: played.length ? (Date.now() - played[0].at) / 60000 : 0,
    limit: 1,
  });
  return best?.id ?? null;
}

async function tick() {
  const s = useApp.getState();
  if (!s.autoDj || loadingNext) return;
  const liveId = liveDeck();
  const live = engine.deck(liveId);
  const otherId: DeckId = liveId === 'A' ? 'B' : 'A';
  const next = engine.deck(otherId);
  const onDecks = new Set([live.track?.id, next.track?.id].filter(Boolean) as string[]);

  // Nothing playing at all: start the live deck (loading something if needed).
  if (!live.isPlaying && !next.isPlaying) {
    if (!live.track || live.remaining < 1) {
      const id = nextTrackId(null, onDecks);
      const t = id && s.library.find((x) => x.id === id);
      if (!t) return;
      if (!(await loadInto(liveId, t))) return;
    }
    await engine.resume();
    live.play();
    s.touch(liveId);
    return;
  }

  // The fade has finished: the other deck is now the live one.
  if (!live.isPlaying && next.isPlaying) return;

  // Prepare the next track on the idle deck.
  // (a track that already ran on that deck counts as used)
  const used = next.track && (next.track.id === transitionTo || next.position > Math.max(next.cuePoint, next.firstBeat) + 1);
  const idleNeedsTrack = !next.isPlaying && (!next.track || used || next.remaining < 5);
  if (idleNeedsTrack) {
    const id = nextTrackId(live, onDecks);
    const t = id && s.library.find((x) => x.id === id);
    if (!t) return;
    await loadInto(otherId, t);
    return;
  }

  // Time to mix: at the outro of the live track, or the planned length before its end.
  const beat = live.currentBpm > 0 ? 60 / live.currentBpm : 0.5;
  const planned = currentPlan();
  const plan = planned && planned.from === liveId ? planned.plan : null;
  const beats = plan?.beats ?? FADE_BEATS;
  const due = live.remaining <= beats * beat + 0.5 || (plan?.startAt != null && live.position >= plan.startAt);
  if (next.track && !next.isPlaying && transitionTo !== next.track.id && due) {
    transitionTo = next.track.id;
    if (plan?.keyShift) next.setKeyShift(plan.keyShift);
    next.syncTo(live);
    next.seek(next.cuePoint);
    next.play();
    next.syncTo(live); // phase-align now that both run
    s.touch(otherId);
    if (!s.autoFade) s.startAutoFade(plan ? { beats: plan.beats, style: plan.style } : undefined);
  }
}

/** Replaces the prepared next track with another pick. */
export async function skipNext() {
  const liveId = liveDeck();
  const otherId: DeckId = liveId === 'A' ? 'B' : 'A';
  const next = engine.deck(otherId);
  if (next.isPlaying || loadingNext) return;
  const s = useApp.getState();
  const live = engine.deck(liveId);
  const onDecks = new Set([live.track?.id, next.track?.id].filter(Boolean) as string[]);
  const id = nextTrackId(live, onDecks);
  const t = id && s.library.find((x) => x.id === id);
  if (!t) return;
  await loadInto(otherId, t);
}

/** Loads a track for the Auto DJ; false (and the track is set aside) if it fails. */
async function loadInto(id: DeckId, t: TrackInfo): Promise<boolean> {
  const s = useApp.getState();
  loadingNext = true;
  try {
    s.dequeue(t.id);
    await s.loadTrack(id, t);
  } finally {
    loadingNext = false;
  }
  const ok = engine.deck(id).track?.id === t.id;
  if (!ok) failed.add(t.id);
  return ok;
}

export function startAutoDj() {
  if (timer) return;
  transitionTo = null;
  timer = setInterval(() => void tick().catch(() => (loadingNext = false)), 250);
}

export function stopAutoDj() {
  if (timer) clearInterval(timer);
  timer = null;
}

useApp.subscribe((s, prev) => {
  if (s.autoDj === prev.autoDj) return;
  if (s.autoDj) startAutoDj();
  else stopAutoDj();
});
