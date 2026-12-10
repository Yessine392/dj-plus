import { StyleSheet, Text, View } from 'react-native';
import type { TrackInfo } from '../audio/Deck';
import { colors } from './theme';

const LABELS: Record<TrackInfo['source'], { label: string; color: string }> = {
  local: { label: 'Fichier', color: colors.dim },
  soundcloud: { label: 'SoundCloud', color: '#ff5500' },
  audius: { label: 'Audius', color: '#cc0fe0' },
  jamendo: { label: 'Jamendo', color: '#f59e0b' },
};

export const sourceColor = (s: TrackInfo['source']) => LABELS[s].color;
export const sourceLabel = (s: TrackInfo['source']) => LABELS[s].label;

/** Small coloured tag telling where a track comes from. */
export function SourceBadge({ source, label }: { source: TrackInfo['source']; label?: string }) {
  const { color } = LABELS[source];
  return (
    <View style={[styles.pill, { borderColor: color }]}>
      <Text style={[styles.text, { color }]}>{label ?? LABELS[source].label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 4, paddingVertical: 0, alignSelf: 'center' },
  text: { fontSize: 10, fontWeight: '700' },
});
