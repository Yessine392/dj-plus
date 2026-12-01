import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../store';
import { DeckPanel } from '../ui/DeckPanel';
import { Slider } from '../ui/Slider';
import { colors } from '../ui/theme';

export function MixerScreen() {
  const crossfader = useApp((s) => s.crossfader);
  const setCrossfader = useApp((s) => s.setCrossfader);
  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <DeckPanel id="A" />
      <View style={styles.xfade}>
        <Text style={[styles.label, { color: colors.deckA }]}>A</Text>
        <View style={{ flex: 1 }}>
          <Slider value={crossfader} min={-1} max={1} resetValue={0} onChange={setCrossfader} />
        </View>
        <Text style={[styles.label, { color: colors.deckB }]}>B</Text>
      </View>
      <DeckPanel id="B" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 10, gap: 10 },
  xfade: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  label: { fontWeight: '800', fontSize: 16 },
});
