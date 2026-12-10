import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Deck } from '../audio/Deck';
import { engine } from '../audio/engine';
import { STEM_LABELS, STEM_NAMES, type StemName } from '../audio/stems';
import { useApp } from '../store';
import { colors } from './theme';

export const STEM_COLORS: Record<StemName, string> = {
  vocals: '#e879f9',
  drums: '#fbbf24',
  bass: '#60a5fa',
  inst: '#4ade80',
};

/**
 * Stems of one deck: separate the track, then tap a stem to mute it,
 * long-press to solo it (long-press again to leave solo).
 */
export function StemsRow({ deck, color }: { deck: Deck; color: string }) {
  // Re-render on every stem change of this deck (progress included).
  useApp((s) => s.decks[deck.id].version);
  const autoStems = useApp((s) => s.autoStems);
  const setAutoStems = useApp((s) => s.setAutoStems);
  const touch = useApp((s) => s.touch);
  if (!deck.track) return null;

  if (deck.stems === 'computing') {
    const pct = Math.round(deck.stemsProgress * 100);
    return (
      <View style={styles.row}>
        <Text style={styles.label}>STEMS</Text>
        <View style={styles.bar}>
          <View style={[styles.fill, { width: `${pct}%`, backgroundColor: color }]} />
          <Text style={styles.barText}>Séparation… {pct} %</Text>
        </View>
        <Pressable style={styles.chip} onPress={() => deck.cancelStems()}>
          <Text style={styles.chipText}>Annuler</Text>
        </Pressable>
      </View>
    );
  }

  if (deck.stems === 'off') {
    return (
      <View style={styles.row}>
        <Pressable
          style={[styles.chip, { borderColor: color }]}
          onPress={() => {
            void engine.resume();
            void deck.enableStems();
          }}
        >
          <Text style={[styles.chipText, { color }]}>✂ STEMS</Text>
        </Pressable>
        <Text style={styles.hint} numberOfLines={2}>
          {deck.stemsError ? `⚠ ${deck.stemsError}` : 'Isoler voix, batterie, basse, instruments'}
        </Text>
        <Pressable style={[styles.chip, autoStems && { borderColor: color }]} onPress={() => setAutoStems(!autoStems)}>
          <Text style={[styles.chipText, !autoStems && { color: colors.dim }]}>Toujours</Text>
        </Pressable>
      </View>
    );
  }

  const solo = deck.stemSolo;
  return (
    <View style={styles.row}>
      {STEM_NAMES.map((n) => {
        const c = STEM_COLORS[n];
        const audible = solo ? solo === n : !deck.stemMuted[n];
        return (
          <Pressable
            key={n}
            style={[styles.stem, { borderColor: c }, audible && { backgroundColor: c }, solo === n && styles.solo]}
            onPress={() => {
              deck.toggleStemMute(n);
              touch(deck.id);
            }}
            onLongPress={() => {
              deck.toggleStemSolo(n);
              touch(deck.id);
            }}
            delayLongPress={400}
          >
            <Text style={[styles.stemText, audible ? { color: '#000' } : { color: c }]}>
              {solo === n ? 'SOLO ' : ''}
              {STEM_LABELS[n]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const STEMS_HINT =
  'Stems : touche = couper / remettre, appui long = solo. Séparation faite sur l’appareil (approximative : des synthés centrés peuvent passer dans la voix).';

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { color: colors.dim, fontSize: 10, fontWeight: '800' },
  bar: { flex: 1, height: 26, borderRadius: 6, backgroundColor: colors.panelHi, overflow: 'hidden', justifyContent: 'center' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, opacity: 0.35 },
  barText: { color: colors.text, fontSize: 11, textAlign: 'center', fontVariant: ['tabular-nums'] },
  chip: { paddingHorizontal: 10, height: 28, borderRadius: 6, borderWidth: 1, borderColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  chipText: { color: colors.text, fontSize: 11, fontWeight: '800' },
  hint: { flex: 1, color: colors.dim, fontSize: 10 },
  stem: { flex: 1, height: 34, borderRadius: 6, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  solo: { borderWidth: 2, borderColor: colors.text },
  stemText: { fontSize: 11, fontWeight: '800' },
});
