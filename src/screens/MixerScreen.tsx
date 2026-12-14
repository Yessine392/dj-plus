import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { DeckPanel } from '../ui/DeckPanel';
import { AutoDjBar, CrossfaderBar, PhaseMeter, SamplerPanel } from '../ui/MasterPanel';
import { useSettings } from '../settings';
import { HeadphonePanel } from '../ui/HeadphonePanel';
import { CompanionBar } from '../ui/ai/CompanionBar';

/** Width of the mixer column between the decks on phones held sideways. */
const CENTER = 190;

export type MixerLayout = 'portrait' | 'landscape' | 'wide';

/** Phones upright stack the decks, phones sideways put them side by side, big screens show everything. */
export function mixerLayout(width: number, height: number): MixerLayout {
  if (width > height && height < 600 && width >= 560) return 'landscape';
  if (width >= 900) return 'wide';
  return 'portrait';
}

export function MixerScreen() {
  const { width, height } = useWindowDimensions();
  const compact = useSettings((s) => s.compact);
  const layout = mixerLayout(width, height);

  if (layout === 'wide') {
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
          <CompanionBar />
          <AutoDjBar />
          <HeadphonePanel />
          {!compact && <SamplerPanel />}
        </View>
      </ScrollView>
    );
  }

  if (layout === 'landscape') {
    // Decks left and right, the mixer in the middle, like a real controller.
    const deckWidth = (width - CENTER - 40) / 2;
    const narrow = deckWidth < 330;
    return (
      <ScrollView contentContainerStyle={[styles.wrap, { paddingHorizontal: 12 }]}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <DeckPanel id="A" layout="tabs" narrow={narrow} />
          </View>
          <View style={{ width: CENTER, gap: 10, paddingTop: 4 }}>
            <PhaseMeter />
            <CrossfaderBar stacked />
            <CompanionBar />
            <AutoDjBar />
            <HeadphonePanel />
            {!compact && <SamplerPanel />}
          </View>
          <View style={{ flex: 1 }}>
            <DeckPanel id="B" layout="tabs" narrow={narrow} />
          </View>
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <DeckPanel id="A" layout="tabs" narrow={width < 350} />
      <PhaseMeter />
      <CrossfaderBar />
      <CompanionBar />
      <AutoDjBar />
      <DeckPanel id="B" layout="tabs" narrow={width < 350} />
      <HeadphonePanel />
      {!compact && <SamplerPanel />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 10, gap: 10 },
});
