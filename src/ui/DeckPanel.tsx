import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { DETAIL_RATE, EQ_MAX_DB, EQ_MIN_DB, type Deck, type DeckId, type EqBand } from '../audio/Deck';
import { formatTime } from '../audio/analysis';
import { engine } from '../audio/engine';
import { useApp } from '../store';
import { Knob } from './Knob';
import { Slider } from './Slider';
import { Meter } from './Meter';
import { Waveform } from './Waveform';
import { ZoomWaveform } from './ZoomWaveform';
import { colors, deckColor, harmonyColors } from './theme';
import { KeyBadge } from './KeyBadge';
import { harmony, HARMONY_LABEL } from '../audio/key';
import { useFrame } from './useFrame';

const TEMPO_RANGES = [0.08, 0.16, 0.5];
const LOOP_SIZES = [1, 2, 4, 8];
const ECHO_BEATS = [0.25, 0.5, 0.75, 1];
const ECHO_LABEL: Record<number, string> = { 0.25: '1/4', 0.5: '1/2', 0.75: '3/4', 1: '1' };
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
  const [echo, setEcho] = useState(0);
  const [reverb, setReverb] = useState(0);
  const saveAnalysis = useApp((s) => s.saveDeckAnalysis);
  const [tapped, setTapped] = useState(0);
  const [trim, setTrim] = useState(0);
  // Re-render when the other deck changes too (its key/tempo drive the harmony pill).
  useApp((s) => s.decks[id === 'A' ? 'B' : 'A'].version);
  const other = engine.other(id);
  const myKey = deck.currentKey;
  const otherKey = other.track ? other.currentKey : null;
  const h = myKey && otherKey ? harmony(otherKey, myKey) : null;

  const color = deckColor(id);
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
    <LiveFrame deck={deck} color={color} onStopped={() => touch(id)}>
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
          <LiveTime deck={deck} />
        </View>
      </Pressable>

      {deck.track && !ui.loading && (
        <View style={styles.tools}>
          <KeyBadge code={myKey} against={otherKey} />
          {h && <Text style={[styles.small, { color: harmonyColors[h] }]}>{HARMONY_LABEL[h]}</Text>}
          <View style={{ flex: 1 }} />
          <Pressable style={styles.tool} onPress={act(() => { deck.setBpm(deck.bpm / 2); saveAnalysis(id); })}>
            <Text style={styles.toolText}>÷2</Text>
          </Pressable>
          <Pressable style={styles.tool} onPress={act(() => { deck.setBpm(deck.bpm * 2); saveAnalysis(id); })}>
            <Text style={styles.toolText}>×2</Text>
          </Pressable>
          <Pressable
            style={[styles.tool, tapped > 0 && { borderColor: color }]}
            onPress={act(() => {
              if (deck.tap()) saveAnalysis(id);
              setTapped((n) => n + 1);
            })}
          >
            <Text style={styles.toolText}>TAP</Text>
          </Pressable>
          <Pressable style={styles.tool} onPressIn={() => deck.nudge(-1)} onPressOut={() => deck.nudge(0)}>
            <Text style={styles.toolText}>◀︎</Text>
          </Pressable>
          <Pressable style={styles.tool} onPressIn={() => deck.nudge(1)} onPressOut={() => deck.nudge(0)}>
            <Text style={styles.toolText}>▶︎</Text>
          </Pressable>
        </View>
      )}

      {ui.loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={color} />
          <Text style={styles.small}>Analyse du morceau…</Text>
        </View>
      ) : (
        <LiveWaves deck={deck} color={color} onSeek={() => touch(id)} />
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
            showKill={false}
          />
          <Knob label="HIGH" value={eq.high} min={EQ_MIN_DB} max={EQ_MAX_DB} onChange={(v) => changeEq('high', v)} color={color} />
          <Knob label="MID" value={eq.mid} min={EQ_MIN_DB} max={EQ_MAX_DB} onChange={(v) => changeEq('mid', v)} color={color} />
          <Knob label="LOW" value={eq.low} min={EQ_MIN_DB} max={EQ_MAX_DB} onChange={(v) => changeEq('low', v)} color={color} />
        </View>

        <View style={styles.faders}>
          <LiveMeter deck={deck} />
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
      <View style={styles.pads}>
        {JUMPS.map((j) => (
          <Pressable key={`j${j}`} style={styles.pad} onPress={act(() => deck.beatJump(j))}>
            <Text style={styles.padText}>{j < 0 ? `◀${-j}` : `${j}▶`}</Text>
          </Pressable>
        ))}
        <View style={{ width: 8 }} />
        <Pressable style={[styles.pad, !deck.loop && styles.off]} onPress={act(() => deck.resizeLoop(0.5))}>
          <Text style={styles.padText}>⟳½</Text>
        </Pressable>
        <Pressable style={[styles.pad, !deck.loop && styles.off]} onPress={act(() => deck.resizeLoop(2))}>
          <Text style={styles.padText}>⟳×2</Text>
        </Pressable>
        <View style={{ width: 8 }} />
        <Pressable style={[styles.pad, deck.quantize && { borderWidth: 1, borderColor: color }]} onPress={act(() => (deck.quantize = !deck.quantize))}>
          <Text style={[styles.padText, !deck.quantize && { color: colors.dim }]}>Q</Text>
        </Pressable>
        <Pressable style={[styles.pad, { flexGrow: 1.6 }, deck.braking && { backgroundColor: colors.danger }]} onPress={act(() => deck.brake())}>
          <Text style={styles.padText}>BRAKE</Text>
        </Pressable>
      </View>
      <View style={styles.fx}>
        <Knob
          label={deck.autoGain ? `TRIM·A` : 'TRIM'}
          value={trim}
          min={-12}
          max={12}
          onChange={(v) => {
            deck.setTrimDb(v);
            setTrim(v);
          }}
          color={colors.text}
          size={38}
          showKill={false}
        />
        <Knob label="ECHO" value={echo} min={0} max={1} onChange={(v) => { deck.setEcho(v); setEcho(v); }} color={color} size={38} showKill={false} />
        <View style={styles.echoBeats}>
          {ECHO_BEATS.map((b) => (
            <Pressable key={b} onPress={act(() => deck.setEchoBeats(b))} style={[styles.chip, deck.echoBeats === b && { borderColor: color }]}>
              <Text style={styles.chipText}>{ECHO_LABEL[b]}</Text>
            </Pressable>
          ))}
        </View>
        <Knob label="REVERB" value={reverb} min={0} max={1} onChange={(v) => { deck.setReverb(v); setReverb(v); }} color={color} size={38} showKill={false} />
      </View>
      <Text style={styles.hint}>
        Pads 1–4 : hot cues (appui long pour effacer) · ⟳ : boucle en temps · ◀4 1▶ : saut en temps · Q : quantize · ÷2 ×2 TAP : corriger le
        BPM · ◀︎ ▶︎ (maintenir) : caler à l'oreille · TRIM·A : volume déjà égalisé automatiquement entre les morceaux
      </Text>
    </LiveFrame>
  );
}

const JUMPS = [-4, -1, 1, 4];

/** Deck frame; blinks red during the last 30 s of a playing track. */
function LiveFrame({ deck, color, children, onStopped }: { deck: Deck; color: string; children: ReactNode; onStopped: () => void }) {
  useFrame(deck.isPlaying, 5);
  // The track can end (or a brake finish) on its own: refresh the controls then.
  const was = useRef(deck.isPlaying);
  useEffect(() => {
    if (was.current && !deck.isPlaying) onStopped();
    was.current = deck.isPlaying;
  });
  const ending = deck.isPlaying && deck.duration > 0 && deck.remaining < 30;
  const blink = ending && Math.floor(Date.now() / 400) % 2 === 0;
  return <View style={[styles.deck, { borderColor: blink ? colors.danger : color }]}>{children}</View>;
}

function LiveTime({ deck }: { deck: Deck }) {
  useFrame(deck.isPlaying, 10);
  const pos = deck.position;
  const ending = deck.isPlaying && deck.duration > 0 && deck.remaining < 30;
  return (
    <Text style={[styles.small, ending && { color: colors.danger, fontWeight: '800' }]}>
      {formatTime(pos)} / -{formatTime(deck.duration - pos)}
    </Text>
  );
}

function LiveMeter({ deck }: { deck: Deck }) {
  useFrame(deck.isPlaying, 30);
  return <Meter level={deck.isPlaying ? deck.level() : 0} />;
}

/** Only the waveforms redraw at full frame rate while playing. */
function LiveWaves({ deck, color, onSeek }: { deck: Deck; color: string; onSeek: () => void }) {
  useFrame(deck.isPlaying);
  const dur = deck.duration || 1;
  const pos = deck.position;
  return (
    <View style={{ gap: 6 }}>
      <ZoomWaveform
        detail={deck.detail}
        bands={deck.bands}
        rate={DETAIL_RATE}
        position={pos}
        bpm={deck.bpm}
        firstBeat={deck.firstBeat}
        loop={deck.loop}
        cue={deck.cuePoint}
        color={color}
      />
      <Waveform
        peaks={deck.waveform}
        bands={deck.overviewBands}
        progress={pos / dur}
        cue={deck.cuePoint / dur}
        hotCues={deck.hotCues.map((c) => (c === null ? null : c / dur))}
        hotCueColors={PAD_COLORS}
        loop={deck.loop ? { start: deck.loop.start / dur, end: deck.loop.end / dur } : null}
        color={color}
        onSeek={(f) => {
          deck.seek(f * deck.duration);
          onSeek();
        }}
        height={36}
      />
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
  off: { opacity: 0.4 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tool: { minWidth: 34, height: 28, paddingHorizontal: 6, borderRadius: 6, backgroundColor: colors.panelHi, borderWidth: 1, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  toolText: { color: colors.text, fontSize: 12, fontWeight: '700' },
  fx: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  echoBeats: { flex: 1, flexDirection: 'row', gap: 4 },
  chip: { flex: 1, height: 30, borderRadius: 6, borderWidth: 1, borderColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  chipText: { color: colors.text, fontSize: 12, fontWeight: '600' },
});
