import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useMixes } from '../recording/recorder';
import { Slider } from './Slider';
import { colors } from './theme';
import { useFrame } from './useFrame';

/** Microphone strip, shown while the mic is on: level, input meter, talkover, speakers. */
export function MicBar() {
  const { micLevel, micMonitor, talkover, recording, setMicLevel, setMicMonitor, setTalkover, micPeak } = useMixes();
  useFrame(true, 20);
  const peak = micPeak();
  return (
    <View style={styles.bar}>
      <Text style={styles.label}>🎙 MIC</Text>
      <View style={styles.meter}>
        <View style={[styles.fill, { width: `${Math.round(peak * 100)}%`, backgroundColor: peak > 0.9 ? colors.danger : peak > 0.6 ? colors.cue : colors.play }]} />
      </View>
      <View style={{ width: 110 }}>
        <Slider value={micLevel} min={0} max={1} resetValue={0.8} onChange={setMicLevel} color={colors.cue} length={110} thickness={26} />
      </View>
      <Toggle on={talkover} label="Talkover" onPress={() => setTalkover(!talkover)} />
      <Toggle on={micMonitor} label="HP" onPress={() => setMicMonitor(!micMonitor)} />
      <Text style={styles.hint} numberOfLines={1}>
        {recording ? 'ta voix est enregistrée' : 'REC pour enregistrer ta voix'}
      </Text>
    </View>
  );
}

function Toggle({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.toggle, on && { borderColor: colors.cue, backgroundColor: '#fbbf2422' }]}>
      <Text style={[styles.toggleText, on && { color: colors.cue }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 4, flexWrap: 'wrap' },
  label: { color: colors.cue, fontWeight: '800', fontSize: 12 },
  meter: { width: 70, height: 8, borderRadius: 4, backgroundColor: colors.panelHi, overflow: 'hidden' },
  fill: { height: 8 },
  toggle: { paddingHorizontal: 10, height: 28, borderRadius: 14, borderWidth: 1, borderColor: colors.panelHi, justifyContent: 'center' },
  toggleText: { color: colors.dim, fontWeight: '700', fontSize: 12 },
  hint: { color: colors.dim, fontSize: 11, flexShrink: 1 },
});
