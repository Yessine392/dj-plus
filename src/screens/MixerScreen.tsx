import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DeckPanel } from '../ui/DeckPanel';
import { AutoDjBar, CrossfaderBar, PhaseMeter, SAMPLER_HINT, SamplerPanel } from '../ui/MasterPanel';
import { useApp } from '../store';
import { HeadphonePanel } from '../ui/HeadphonePanel';
import { colors } from '../ui/theme';

export function MixerScreen() {
  const { width } = useWindowDimensions();
  const compact = useApp((s) => s.compact);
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
          <AutoDjBar />
          <HeadphonePanel />
          {!compact && <SamplerPanel />}
          {!compact && <Text style={styles.hint}>{SAMPLER_HINT}</Text>}
        </View>
      </ScrollView>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <DeckPanel id="A" />
      <PhaseMeter />
      <CrossfaderBar />
      <AutoDjBar />
      <DeckPanel id="B" />
      <HeadphonePanel />
      {!compact && <SamplerPanel />}
      {!compact && <Text style={styles.hint}>{SAMPLER_HINT}</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 10, gap: 10 },
  hint: { color: colors.dim, fontSize: 10, textAlign: 'center' },
});
