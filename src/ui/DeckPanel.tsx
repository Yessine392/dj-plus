import { sourceLabel } from './SourceBadge';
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
const ECHO_BEATS = [0.125, 0.25, 0.5, 0.75, 1];
const ECHO_LABEL: Record<number, string> = { 0.125: '1/8', 0.25: '1/4', 0.5: '1/2', 0.75: '3/4', 1: '1' };
const PAD_COLORS = ['#f87171', '#fbbf24', '#4ade80', '#a78bfa', '#22d3ee', '#fb923c', '#f472b6', '#a3e635'];

export function DeckPanel({ id }: { id: DeckId }) {
  const deck = engine.deck(id);
  const ui = useApp((s) => s.decks[id]);
  const touch = useApp((s) => s.touch);
  const openLibrary = useApp((s) => s.openLibrary);
  const eq = deck.eqDb;
  const compact = useApp((s) => s.compact);
  const saveAnalysis = useApp((s) => s.saveDeckAnalysis);
  const [tapped, setTapped] = useState(0);
  // Re-render when the other deck changes too (its key/tempo drive the harmony pill).
  useApp((s) => s.decks[id === 'A' ? 'B' : 'A'].version);
  const other = engine.other(id);
  const myKey = deck.currentKey;
  const otherKey = other.track ? other.currentKey : null;
  const h = myKey && otherKey ? harmony(otherKey, myKey) : null;

  const color = deckColor(id);
  const pitchPct = (deck.rate - 1) * 100;
  const maxRange = deck.tempoRange;
  // Knobs and faders write to the deck, then refresh the panel (MIDI does the same).
  const live = (fn: (v: number) => void) => (v: number) => {
    fn(v);
    touch(id);
  };

  const act = (fn: () => void) => () => {
    void engine.resume();
    fn();
    touch(id);
  };
  const changeEq = (band: EqBand, v: number) => {
    deck.setEq(band, v);
    touch(id);
  };

  return (
    <LiveFrame deck={deck} color={color} onStopped={() => touch(id)}>
      <Pressable testID={`deck-${id}-load`} style={styles.header} onPress={() => openLibrary(id)}>
        <Text style={[styles.deckId, { color }]}>{id}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {deck.track?.title ?? 'Touchez pour charger un morceau'}
          </Text>
          <Text style={styles.artist} numberOfLines={1}>
            {ui.error ? `⚠ ${ui.error}` : deck.track?.artist ?? (deck.track && deck.track.source !== 'local' ? sourceLabel(deck.track.source) : ' ')}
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
          <Pressable
            style={[styles.tool, deck.pfl && { backgroundColor: colors.cue, borderColor: colors.cue }]}
            onPress={act(() => engine.setPfl(id, !deck.pfl))}
            accessibilityLabel="Pré-écoute au casque"
          >
            <Text style={[styles.toolText, deck.pfl && { color: '#000' }]}>🎧</Text>
          </Pressable>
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
          <Pressable testID={`deck-${id}-play`} style={[styles.btn, deck.isPlaying && { backgroundColor: colors.play }]} onPress={act(() => deck.toggle())}>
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
            value={deck.filterAmount}
            min={-1}
            max={1}
            onChange={(v) => {
              deck.setFilter(v);
              touch(id);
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
              value={deck.volume}
              min={0}
              max={1}
              resetValue={1}
              color={color}
              onChange={(v) => {
                deck.setVolume(v);
                touch(id);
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
            <Pressable onPress={act(() => (deck.tempoRange = TEMPO_RANGES[(TEMPO_RANGES.indexOf(deck.tempoRange) + 1) % TEMPO_RANGES.length]))}>
              <Text style={styles.small}>
                {pitchPct >= 0 ? '+' : ''}
                {pitchPct.toFixed(1)}% ±{maxRange * 100}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
      {!compact && <PadSection deck={deck} color={color} act={act} />}
      {!compact && (<>
      <View style={styles.fx}>
        <Knob
          label={deck.autoGain ? `TRIM·A` : 'TRIM'}
          value={deck.trimDb}
          min={-12}
          max={12}
          onChange={(v) => {
            deck.setTrimDb(v);
            touch(id);
          }}
          color={colors.text}
          size={36}
          showKill={false}
        />
        <Knob label="ECHO" value={deck.echoAmount} min={0} max={1} onChange={live((v) => deck.setEcho(v))} color={color} size={36} showKill={false} />
        <Knob label="REVERB" value={deck.reverbAmount} min={0} max={1} onChange={live((v) => deck.setReverb(v))} color={color} size={36} showKill={false} />
        <Knob label="FLANGER" value={deck.flangerAmount} min={0} max={1} onChange={live((v) => deck.setFlanger(v))} color={color} size={36} showKill={false} />
        <Knob label="TRANS" value={deck.transAmount} min={0} max={1} onChange={live((v) => deck.setTrans(v))} color={color} size={36} showKill={false} />
        <Knob label="PHASER" value={deck.phaserAmount} min={0} max={1} onChange={live((v) => deck.setPhaser(v))} color={color} size={36} showKill={false} />
      </View>
      <View style={styles.echoBeats}>
        <Text style={[styles.small, { alignSelf: 'center' }]}>TEMPS FX</Text>
        {ECHO_BEATS.map((b) => (
          <Pressable key={b} onPress={act(() => deck.setEchoBeats(b))} style={[styles.chip, deck.echoBeats === b && { borderColor: color }]}>
            <Text style={styles.chipText}>{ECHO_LABEL[b]}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.echoBeats}>
        <Text style={[styles.small, { alignSelf: 'center' }]}>TON</Text>
        <Pressable onPress={act(() => deck.setKeyShift(deck.keyShift - 1))} style={styles.chip}>
          <Text style={styles.chipText}>♭ −1</Text>
        </Pressable>
        <Pressable onPress={act(() => deck.setKeyShift(0))} style={[styles.chip, deck.keyShift !== 0 && { borderColor: color }]}>
          <Text style={styles.chipText}>{deck.keyShift > 0 ? `+${deck.keyShift}` : deck.keyShift}</Text>
        </Pressable>
        <Pressable onPress={act(() => deck.setKeyShift(deck.keyShift + 1))} style={styles.chip}>
          <Text style={styles.chipText}>♯ +1</Text>
        </Pressable>
        <Pressable onPress={act(() => deck.killTails())} style={styles.chip}>
          <Text style={styles.chipText}>COUPER FX</Text>
        </Pressable>
      </View>
      <Text style={styles.hint}>
        Pads : HOT CUE (appui long pour effacer) · BOUCLE · ROLL (maintenir : boucle puis retour là où le morceau en serait) · SAUT en temps ·
        Q : quantize · ÷2 ×2 TAP : corriger le BPM · ◀︎ ▶︎ (maintenir) : caler à l’oreille · TEMPS FX : durée de l’écho, du TRANS et du PHASER · l’écho et la reverb s’éteignent en douceur (COUPER FX pour les arrêter net) · TON : transposer sans changer le tempo · 🎧 : écouter ce deck au casque
      </Text>
      </>)}
    </LiveFrame>
  );
}

type PadMode = 'cue' | 'loop' | 'roll' | 'jump';
const PAD_MODES: { id: PadMode; label: string }[] = [
  { id: 'cue', label: 'HOT CUE' },
  { id: 'loop', label: 'BOUCLE' },
  { id: 'roll', label: 'ROLL' },
  { id: 'jump', label: 'SAUT' },
];
const LOOPS = [0.5, 1, 2, 4, 8, 16];
const ROLLS = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8];
const JUMPS = [-16, -4, -1, -0.5, 0.5, 1, 4, 16];
const beatsLabel = (b: number) => (b >= 1 ? String(b) : `1/${Math.round(1 / b)}`);

/** 8 performance pads with modes, plus Q / BRAKE / SPIN. */
function PadSection({ deck, color, act }: { deck: Deck; color: string; act: (fn: () => void) => () => void }) {
  const [mode, setMode] = useState<PadMode>('cue');
  const [, setV] = useState(0);
  const press = (fn: () => void) => () => {
    act(fn)();
    setV((x) => x + 1);
  };
  let pads: ReactNode[];
  if (mode === 'cue') {
    pads = deck.hotCues.map((c, i) => (
      <Pressable
        key={`hc${i}`}
        style={[styles.pad8, c !== null && { backgroundColor: PAD_COLORS[i] }]}
        onPress={press(() => deck.hotCue(i))}
        onLongPress={press(() => deck.clearHotCue(i))}
      >
        <Text style={[styles.padText, c !== null && { color: '#000' }]}>{i + 1}</Text>
      </Pressable>
    ));
  } else if (mode === 'loop') {
    pads = [
      ...LOOPS.map((b) => {
        const on = deck.loop?.beats === b && !deck.rolling;
        return (
          <Pressable key={`lp${b}`} style={[styles.pad8, on && { backgroundColor: color }]} onPress={press(() => deck.toggleLoop(b))}>
            <Text style={[styles.padText, on && { color: '#000' }]}>⟳{beatsLabel(b)}</Text>
          </Pressable>
        );
      }),
      <Pressable key="half" style={[styles.pad8, !deck.loop && styles.off]} onPress={press(() => deck.resizeLoop(0.5))}>
        <Text style={styles.padText}>⟳½</Text>
      </Pressable>,
      <Pressable key="dbl" style={[styles.pad8, !deck.loop && styles.off]} onPress={press(() => deck.resizeLoop(2))}>
        <Text style={styles.padText}>⟳×2</Text>
      </Pressable>,
    ];
  } else if (mode === 'roll') {
    pads = ROLLS.map((b) => {
      const on = deck.rolling === b;
      return (
        <Pressable
          key={`r${b}`}
          style={[styles.pad8, on && { backgroundColor: color }]}
          onPressIn={press(() => deck.rollStart(b))}
          onPressOut={press(() => deck.rollEnd())}
        >
          <Text style={[styles.padText, on && { color: '#000' }]}>{beatsLabel(b)}</Text>
        </Pressable>
      );
    });
  } else {
    pads = JUMPS.map((j) => (
      <Pressable key={`j${j}`} style={styles.pad8} onPress={press(() => deck.beatJump(j))}>
        <Text style={styles.padText}>{j < 0 ? `◀${beatsLabel(-j)}` : `${beatsLabel(j)}▶`}</Text>
      </Pressable>
    ));
  }
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.modes}>
        {PAD_MODES.map((m) => (
          <Pressable key={m.id} onPress={() => setMode(m.id)} style={[styles.mode, mode === m.id && { borderColor: color, backgroundColor: colors.panelHi }]}>
            <Text style={[styles.modeText, mode === m.id && { color: colors.text }]}>{m.label}</Text>
          </Pressable>
        ))}
        <View style={{ flex: 1 }} />
        <Pressable style={[styles.mode, deck.quantize && { borderColor: color }]} onPress={press(() => (deck.quantize = !deck.quantize))}>
          <Text style={[styles.modeText, deck.quantize && { color: colors.text }]}>Q</Text>
        </Pressable>
        <Pressable style={[styles.mode, deck.braking && { backgroundColor: colors.danger }]} onPress={press(() => deck.brake())}>
          <Text style={[styles.modeText, { color: colors.text }]}>BRAKE</Text>
        </Pressable>
        <Pressable style={[styles.mode, deck.braking && { backgroundColor: colors.danger }]} onPress={press(() => deck.spinback())}>
          <Text style={[styles.modeText, { color: colors.text }]}>SPIN</Text>
        </Pressable>
      </View>
      <View style={styles.grid}>{pads}</View>
    </View>
  );
}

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
  return (
    <View testID={`deck-${deck.id}`} style={[styles.deck, { borderColor: blink ? colors.danger : color }]}>
      {children}
    </View>
  );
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
  modes: { flexDirection: 'row', gap: 4, flexWrap: 'wrap', alignItems: 'center' },
  mode: { paddingHorizontal: 8, height: 26, borderRadius: 13, borderWidth: 1, borderColor: colors.panelHi, justifyContent: 'center' },
  modeText: { color: colors.dim, fontSize: 10, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pad8: { flexBasis: '22%', flexGrow: 1, height: 38, borderRadius: 6, backgroundColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tool: { minWidth: 34, height: 28, paddingHorizontal: 6, borderRadius: 6, backgroundColor: colors.panelHi, borderWidth: 1, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  toolText: { color: colors.text, fontSize: 12, fontWeight: '700' },
  fx: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  echoBeats: { flexDirection: 'row', gap: 4 },
  chip: { flex: 1, height: 30, borderRadius: 6, borderWidth: 1, borderColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  chipText: { color: colors.text, fontSize: 12, fontWeight: '600' },
});
