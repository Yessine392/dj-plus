import { View } from 'react-native';
import { colors } from './theme';

/** Vertical peak meter, 12 segments; the top two light red. */
export function Meter({ level, height = 110 }: { level: number; height?: number }) {
  const segs = 12;
  // Map peak to a dB-ish scale so quiet signals still show: -36 dB .. 0 dB.
  const db = level > 0 ? 20 * Math.log10(level) : -100;
  const lit = Math.max(0, Math.min(segs, Math.round(((db + 36) / 36) * segs)));
  return (
    <View style={{ height, width: 6, justifyContent: 'flex-end', gap: 2 }}>
      {Array.from({ length: segs }, (_, i) => segs - 1 - i).map((i) => (
        <View
          key={i}
          style={{
            flex: 1,
            borderRadius: 1,
            backgroundColor: i < lit ? (i >= segs - 2 ? colors.danger : i >= segs - 4 ? colors.cue : colors.play) : colors.panelHi,
          }}
        />
      ))}
    </View>
  );
}
