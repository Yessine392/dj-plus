import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { EQ_MAX_DB, EQ_MIN_DB, type DeckId, type EqBand } from '../audio/Deck';
import { formatTime } from '../audio/analysis';
import { engine } from '../audio/engine';
import { useApp } from '../store';
import { Knob } from './Knob';
import { Slider } from './Slider';
import { Waveform } from './Waveform';
import { colors, deckColor } from './theme';
import { useFrame } from './useFrame';

const TEMPO_RANGES = [0.08, 0.16, 0.5];
const LOOP_SIZES = [1, 2, 4, 8];
const PAD_COLORS = ['#f87171', '#fbbf24', '#4ade80', '#a78bfa'];

export function DeckPanel({ id }: { id: DeckId }) {
  const deck = engine.deck(id);
  const ui = useApp((s) => s.decks[id]);
  const touch = useApp((s) => s.touch);
  const openLibrary = useApp((s) => s.openLibrary);
  const [eq, setEq] = useState<Record<EqBand, number>>({ low: 0, mid: 0, high: 0 });
  const [volume, setVolume] = useState(1);
  const [range, setRange] = useState(0);
  const [filter, setFilter] = useState(0);
  useFrame(deck.isPlaying);

  const color = deckColor(id);
  const dur = deck.duration || 1;
  const pos = deck.position;
  const pitchPct = (deck.rate - 1) * 100;
  const maxRange = TEMPO_RANGES[range];

  const act = (fn: () => void) => () => {
    void engine.resume();
    fn();
    touch(id);
  };
  const changeEq = (band: EqBand, v: number) => {
    deck.setEq(band, v);
    setEq((e) => ({ ...e, [band]: v }));
  };

  return (
    <View style={[styles.deck, { borderColor: color }]}>
      <Pressable style={styles.header} onPress={() => openLibrary(id)}>
        <Text style={[styles.deckId, { color }]}>{id}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {deck.track?.title ?? 'Touchez pour charger un morceau'}
          </Text>
          <Text style={styles.artist} numberOfLines={1}>
            {ui.error ? `⚠ ${ui.error}` : deck.track?.artist ?? (deck.track?.source === 'soundcloud' ? 'SoundCloud' : ' ')}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.bpm, { color }]}>{deck.bpm ? deck.currentBpm.toFixed(1) : '--.-'}</Text>
          <Text style={styles.small}>
            {formatTime(pos)} / -{formatTime(deck.duration - pos)}
          </Text>
        </View>
      </Pressable>

      {ui.loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={color} />
          <Text style={styles.small}>Analyse du morceau…</Text>
        </View>
      ) : (
        <Waveform
          peaks={deck.waveform}
          progress={pos / dur}
          cue={deck.cuePoint / dur}
          hotCues={deck.hotCues.map((c) => (c === null ? null : c / dur))}
          hotCueColors={PAD_COLORS}
          loop={deck.loop ? { start: deck.loop.start / dur, end: deck.loop.end / dur } : null}
          color={color}
          onSeek={(f) => {
            deck.seek(f * deck.duration);
            touch(id);
          }}
        />
      )}

      <View style={styles.row}>
        <View style={styles.transport}>
          <Pressable style={[styles.btn, styles.cueBtn]} onPress={act(() => deck.cue())}>
            <Text style={[styles.btnText, { color: colors.cue }]}>CUE</Text>
          </Pressable>
          <Pressable style={[styles.btn, deck.isPlaying && { backgroundColor: colors.play }]} onPress={act(() => deck.toggle())}>
            <Text style={[styles.btnText, deck.isPlaying && { color: '#000' }]}>{deck.isPlaying ? '❚❚' : '▶'}</Text>
          </Pressable>
          <Pressable style={styles.btn} onPress={act(() => deck.syncTo(engine.other(id)))}>
            <Text style={styles.btnText}>SYNC</Text>
          </Pressable>
          <Pressable style={[styles.btn, deck.keyLock && { borderColor: color }]} onPress={act(() => deck.setKeyLock(!deck.keyLock))}>
            <Text style={[styles.btnText, { fontSize: 11 }]}>KEY{'\n'}LOCK</Text>
          </Pressable>
        </View>

        <View style={styles.eq}>
          <Knob
            label="FILTER"
            value={filter}
            min={-1}
            max={1}
            onChange={(v) => {
              deck.setFilter(v);
              setFilter(v);
            }}
            color={colors.text}
            size={40}
          />
          <Knob label="HIGH" value={eq.high} min={EQ_MIN_DB} max={EQ_MAX_DB} onChange={(v) => changeEq('high', v)} color={color} />
          <Knob label="MID" value={eq.mid} min={EQ_MIN_DB} max={EQ_MAX_DB} onChange={(v) => changeEq('mid', v)} color={color} />
          <Knob label="LOW" value={eq.low} min={EQ_MIN_DB} max={EQ_MAX_DB} onChange={(v) => changeEq('low', v)} color={color} />
        </View>

        <View style={styles.faders}>
          <View style={{ alignItems: 'center' }}>
            <Slider
              vertical
              length={110}
              thickness={30}
              value={volume}
              min={0}
              max={1}
              resetValue={1}
              color={color}
              onChange={(v) => {
                deck.setVolume(v);
                setVolume(v);
              }}
            />
            <Text style={styles.small}>VOL</Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <Slider
              vertical
              invert={false}
              length={110}
              thickness={30}
              value={pitchPct}
              min={-maxRange * 100}
              max={maxRange * 100}
              resetValue={0}
              color={colors.text}
              onChange={(v) => {
                deck.setRate(1 + v / 100);
                touch(id);
              }}
            />
            <Pressable onPress={() => setRange((r) => (r + 1) % TEMPO_RANGES.length)}>
              <Text style={styles.small}>
                {pitchPct >= 0 ? '+' : ''}
                {pitchPct.toFixed(1)}% ±{maxRange * 100}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
      <View style={styles.pads}>
        {deck.hotCues.map((c, i) => (
          <Pressable
            key={`hc${i}`}
            style={[styles.pad, c !== null && { backgroundColor: PAD_COLORS[i] }]}
            onPress={act(() => deck.hotCue(i))}
            onLongPress={act(() => deck.clearHotCue(i))}
          >
            <Text style={[styles.padText, c !== null && { color: '#000' }]}>{i + 1}</Text>
          </Pressable>
        ))}
        <View style={{ width: 8 }} />
        {LOOP_SIZES.map((b) => (
          <Pressable
            key={`lp${b}`}
            style={[styles.pad, deck.loop?.beats === b && { backgroundColor: color }]}
            onPress={act(() => deck.toggleLoop(b))}
          >
            <Text style={[styles.padText, deck.loop?.beats === b && { color: '#000' }]}>⟳{b}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.hint}>Pads 1–4 : hot cues (appui long pour effacer) · 1/2/4/8 : boucle en temps</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  deck: { backgroundColor: colors.panel, borderRadius: 12, borderWidth: 1, padding: 10, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  deckId: { fontSize: 26, fontWeight: '800', width: 24 },
  title: { color: colors.text, fontSize: 15, fontWeight: '600' },
  artist: { color: colors.dim, fontSize: 12 },
  bpm: { fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  small: { color: colors.dim, fontSize: 10, fontVariant: ['tabular-nums'] },
  loading: { height: 64, alignItems: 'center', justifyContent: 'center', gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  transport: { width: 120, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  btn: {
    width: 56,
    height: 50,
    borderRadius: 8,
    backgroundColor: colors.panelHi,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cueBtn: { borderColor: colors.cue },
  btnText: { color: colors.text, fontWeight: '700', fontSize: 14, textAlign: 'center' },
  eq: { flexDirection: 'column', alignItems: 'center', gap: 2 },
  faders: { flexDirection: 'row', gap: 8 },
  pads: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  pad: { flex: 1, minWidth: 30, height: 38, borderRadius: 6, backgroundColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  padText: { color: colors.text, fontWeight: '700', fontSize: 13 },
  hint: { color: colors.dim, fontSize: 10 },
});
