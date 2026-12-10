import { StyleSheet, Text, View } from 'react-native';
import { harmony, keyName, type Harmony } from '../audio/key';
import { colors, harmonyColors } from './theme';

/**
 * Camelot key pill. When `against` (the other deck's key) is given, the pill is
 * coloured by how well the two mix: green = compatible, amber = energy move, red = clash.
 */
export function KeyBadge({ code, against, showName = true, size = 'md' }: { code: string | null; against?: string | null; showName?: boolean; size?: 'sm' | 'md' }) {
  const h: Harmony | null = code && against ? harmony(against, code) : null;
  const tint = h ? harmonyColors[h] : colors.dim;
  return (
    <View style={[styles.pill, { borderColor: tint }, size === 'sm' && styles.sm]}>
      <Text style={[styles.code, { color: code ? (h ? tint : colors.text) : colors.dim }, size === 'sm' && { fontSize: 11 }]}>
        {code ?? '—'}
      </Text>
      {showName && code && <Text style={styles.name}>{keyName(code)}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'baseline', gap: 4, borderWidth: 1, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2, minWidth: 34, justifyContent: 'center' },
  sm: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: 8, minWidth: 30 },
  code: { fontWeight: '800', fontSize: 13, fontVariant: ['tabular-nums'] },
  name: { color: colors.dim, fontSize: 11 },
});
