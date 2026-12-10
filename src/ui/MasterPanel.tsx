import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { engine } from '../audio/engine';
import { pickLocalTracks } from '../sources/local';
import { useApp } from '../store';
import { Knob } from './Knob';
import { Slider } from './Slider';
import { colors, deckColor } from './theme';
import type { Deck } from '../audio/Deck';
import { skipNext } from '../autodj';
import { useFrame } from './useFrame';

/** Crossfader + automatic transition. */
export function CrossfaderBar() {
  const crossfader = useApp((s) => s.crossfader);
  const setCrossfader = useApp((s) => s.setCrossfader);
  const autoFade = useApp((s) => s.autoFade);
  const startAutoFade = useApp((s) => s.startAutoFade);
  const stemFade = useApp((s) => s.stemFade);
  const setStemFade = useApp((s) => s.setStemFade);
  return (
    <View style={styles.xfade}>
      <Text style={[styles.label, { color: colors.deckA }]}>A</Text>
      <View style={{ flex: 1 }}>
        <Slider
          value={crossfader}
          min={-1}
          max={1}
          resetValue={0}
          onChange={(x) => {
            if (useApp.getState().autoFade) startAutoFade(); // grabbing the fader cancels AUTO
            setCrossfader(x);
          }}
        />
      </View>
      <Text style={[styles.label, { color: colors.deckB }]}>B</Text>
      <Pressable style={[styles.auto, autoFade && { backgroundColor: colors.cue }]} onPress={startAutoFade}>
        <Text style={[styles.autoText, autoFade && { color: '#000' }]}>AUTO{'\n'}⇄</Text>
      </Pressable>
      {/* AUTO also swaps stems (bass swap, vocal hand-off) on decks whose stems are ready. */}
      <Pressable style={[styles.auto, { borderColor: stemFade ? colors.text : colors.panelHi }]} onPress={() => setStemFade(!stemFade)}>
        <Text style={[styles.autoText, { color: stemFade ? colors.text : colors.dim }]}>{stemFade ? 'STEMS\n✓' : 'STEMS\n—'}</Text>
      </Pressable>
    </View>
  );
}

/**
 * Beat-matching helper: the beat of the bar each deck is on (4 lights), and how far
 * apart their beats are (needle left = B late, right = B early). Centre = in phase.
 */
export function PhaseMeter() {
  const a = engine.deck('A');
  const b = engine.deck('B');
  useFrame(a.isPlaying || b.isPlaying);
  useApp((s) => s.decks.A.version + s.decks.B.version);
  if (!a.track || !b.track || a.bpm <= 0 || b.bpm <= 0) return null;
  const both = a.isPlaying && b.isPlaying;
  let diff = b.beatPhase() - a.beatPhase();
  if (diff > 0.5) diff -= 1;
  if (diff < -0.5) diff += 1;
  const ms = Math.round(diff * (60000 / a.currentBpm));
  const inPhase = Math.abs(diff) < 0.04;
  const tempoOk = Math.abs(a.currentBpm - b.currentBpm) < 0.05 || Math.abs(a.currentBpm / 2 - b.currentBpm) < 0.05 || Math.abs(a.currentBpm * 2 - b.currentBpm) < 0.05;
  return (
    <View style={styles.phase}>
      <BeatLights deck={a} />
      <View style={styles.phaseTrack}>
        <View style={styles.phaseCentre} />
        {both && (
          <View
            style={[
              styles.needle,
              { left: `${50 + diff * 100}%`, backgroundColor: inPhase ? colors.play : Math.abs(diff) < 0.12 ? colors.cue : colors.danger },
            ]}
          />
        )}
        <Text style={styles.phaseText}>
          {both ? (inPhase ? 'calés ✓' : `${ms > 0 ? '+' : ''}${ms} ms`) : 'phase'}
          {tempoOk ? '' : ' · tempo ≠'}
        </Text>
      </View>
      <BeatLights deck={b} />
    </View>
  );
}

function BeatLights({ deck }: { deck: Deck }) {
  const beat = 60 / deck.bpm;
  const n = Math.floor((deck.position - deck.firstBeat) / beat + 0.0001);
  const inBar = ((n % 4) + 4) % 4;
  const c = deckColor(deck.id);
  return (
    <View style={styles.lights}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={[styles.light, { borderColor: c }, deck.isPlaying && i === inBar && { backgroundColor: c }]} />
      ))}
    </View>
  );
}

/** Auto DJ status: what comes next, with a skip button. */
export function AutoDjBar() {
  const on = useApp((s) => s.autoDj);
  const queue = useApp((s) => s.queue.length);
  const crossfader = useApp((s) => s.crossfader);
  useApp((s) => s.decks.A.version + s.decks.B.version);
  useFrame(on, 2);
  if (!on) return null;
  const nextId = crossfader <= 0 ? 'B' : 'A';
  const next = engine.deck(nextId);
  const live = engine.deck(nextId === 'A' ? 'B' : 'A');
  const beat = live.currentBpm > 0 ? 60 / live.currentBpm : 0.5;
  const mixIn = Math.max(0, live.remaining - 16 * beat);
  return (
    <View style={styles.autodj}>
      <Text style={[styles.autodjText, { color: colors.play, fontWeight: '800' }]}>AUTO DJ</Text>
      <Text style={styles.autodjText} numberOfLines={1}>
        {next.track && !next.isPlaying
          ? `Suivant sur ${nextId} : ${next.track.title}${next.currentKey ? ` · ${next.currentKey}` : ''}${next.bpm ? ` · ${next.bpm.toFixed(0)} BPM` : ''}${live.isPlaying ? ` · mix dans ${Math.ceil(mixIn)} s` : ''}`
          : next.isPlaying && live.isPlaying
            ? 'Transition en cours…'
            : 'Choix du prochain morceau…'}
        {queue ? ` · ${queue} en file` : ''}
      </Text>
      <Pressable style={styles.skip} onPress={() => void skipNext()}>
        <Text style={styles.autodjText}>Autre ⏭</Text>
      </Pressable>
    </View>
  );
}

/** Sampler pads + sampler and master volume. */
export function SamplerPanel() {
  const sampler = engine.sampler;
  const [, setV] = useState(0);
  const refresh = () => setV((x) => x + 1);
  // Light refresh so pads light up while their sound rings.
  useFrame(true, 8);

  const replace = async (i: number) => {
    if (sampler.pads[i].custom) {
      sampler.reset(i);
      refresh();
      return;
    }
    const [t] = await pickLocalTracks();
    if (!t) return;
    try {
      await sampler.load(i, t.uri, t.title);
    } catch {
      // unreadable file: keep the default sound
    }
    refresh();
  };

  return (
    <View style={styles.panel}>
      <View style={styles.pads}>
        {sampler.pads.map((p, i) => {
          const on = sampler.isPlaying(i);
          return (
            <Pressable
              key={i}
              style={[styles.pad, { borderColor: p.color }, on && { backgroundColor: p.color }]}
              onPressIn={() => {
                void engine.resume();
                sampler.trigger(i);
                refresh();
              }}
              onLongPress={() => void replace(i)}
              delayLongPress={600}
            >
              <Text style={[styles.padText, on && { color: '#000' }]} numberOfLines={1}>
                {p.name}
              </Text>
              {Platform.OS === 'web' && <Text style={[styles.key, on && { color: '#000' }]}>{'ZXCVBN'[i]}</Text>}
            </Pressable>
          );
        })}
      </View>
      <View style={styles.knobs}>
        <Knob label="SAMPLER" value={sampler.volume} min={0} max={1} center={0.8} onChange={(v) => { sampler.setVolume(v); refresh(); }} size={38} showKill={false} />
        <Knob label="MASTER" value={engine.masterVolume} min={0} max={1} center={1} onChange={(v) => { engine.setMasterVolume(v); refresh(); }} size={38} showKill={false} />
      </View>
    </View>
  );
}

export const SAMPLER_HINT = 'Sampler : appui long sur un pad pour le remplacer par ton propre son (encore un appui long pour revenir au son d’origine)';

const styles = StyleSheet.create({
  xfade: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  label: { fontWeight: '800', fontSize: 16 },
  auto: { width: 52, height: 40, borderRadius: 8, borderWidth: 1, borderColor: colors.cue, alignItems: 'center', justifyContent: 'center' },
  autoText: { color: colors.cue, fontSize: 10, fontWeight: '800', textAlign: 'center' },
  panel: { backgroundColor: colors.panel, borderRadius: 12, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  pads: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pad: { flexBasis: '30%', flexGrow: 1, height: 40, borderRadius: 6, borderWidth: 1, backgroundColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  padText: { color: colors.text, fontWeight: '800', fontSize: 11 },
  key: { color: colors.dim, fontSize: 9 },
  knobs: { flexDirection: 'column', gap: 2 },
  autodj: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#4ade8055' },
  autodjText: { color: colors.text, fontSize: 12, flexShrink: 1 },
  skip: { marginLeft: 'auto', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: colors.panelHi },
  phase: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  lights: { flexDirection: 'row', gap: 3 },
  light: { width: 10, height: 10, borderRadius: 2, borderWidth: 1 },
  phaseTrack: { flex: 1, height: 18, borderRadius: 4, backgroundColor: colors.panel, justifyContent: 'center', overflow: 'hidden' },
  phaseCentre: { position: 'absolute', left: '50%', width: 1, top: 0, bottom: 0, backgroundColor: colors.dim },
  needle: { position: 'absolute', width: 4, marginLeft: -2, top: 2, bottom: 2, borderRadius: 2 },
  phaseText: { color: colors.dim, fontSize: 10, textAlign: 'center', fontVariant: ['tabular-nums'] },
});
