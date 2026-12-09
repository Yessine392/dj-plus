import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DeckPanel } from '../ui/DeckPanel';
import { CrossfaderBar, PhaseMeter, SAMPLER_HINT, SamplerPanel } from '../ui/MasterPanel';
import { colors } from '../ui/theme';

export function MixerScreen() {
  const { width } = useWindowDimensions();
  // Tablets and desktop browsers: decks side by side, crossfader and sampler underneath.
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
        <View style={{ alignSelf: 'center', width: 560, gap: 10 }}>
          <PhaseMeter />
          <CrossfaderBar />
          <SamplerPanel />
          <Text style={styles.hint}>{SAMPLER_HINT}</Text>
        </View>
      </ScrollView>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <DeckPanel id="A" />
      <PhaseMeter />
      <CrossfaderBar />
      <DeckPanel id="B" />
      <SamplerPanel />
      <Text style={styles.hint}>{SAMPLER_HINT}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 10, gap: 10 },
  hint: { color: colors.dim, fontSize: 10, textAlign: 'center' },
});
