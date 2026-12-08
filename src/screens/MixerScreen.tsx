import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useApp } from '../store';
import { DeckPanel } from '../ui/DeckPanel';
import { Slider } from '../ui/Slider';
import { colors } from '../ui/theme';

export function MixerScreen() {
  const crossfader = useApp((s) => s.crossfader);
  const setCrossfader = useApp((s) => s.setCrossfader);
  const { width } = useWindowDimensions();
  const xfade = (
      <View style={styles.xfade}>
        <Text style={[styles.label, { color: colors.deckA }]}>A</Text>
        <View style={{ flex: 1 }}>
          <Slider value={crossfader} min={-1} max={1} resetValue={0} onChange={setCrossfader} />
        </View>
        <Text style={[styles.label, { color: colors.deckB }]}>B</Text>
      </View>
  );
  // Tablets and desktop browsers: decks side by side, crossfader underneath.
  if (width >= 900) {
    return (
      <ScrollView contentContainerStyle={styles.wrap}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <DeckPanel id="A" />
          </View>
          <View style={{ flex: 1 }}>
            <DeckPanel id="B" />
          </View>
        </View>
        <View style={{ alignSelf: 'center', width: 480 }}>{xfade}</View>
      </ScrollView>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <DeckPanel id="A" />
      {xfade}
      <DeckPanel id="B" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 10, gap: 10 },
  xfade: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  label: { fontWeight: '800', fontSize: 16 },
});
