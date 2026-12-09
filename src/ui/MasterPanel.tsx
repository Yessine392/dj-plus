import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { engine } from '../audio/engine';
import { pickLocalTracks } from '../sources/local';
import { useApp } from '../store';
import { Knob } from './Knob';
import { Slider } from './Slider';
import { colors } from './theme';
import { useFrame } from './useFrame';

/** Crossfader + automatic transition. */
export function CrossfaderBar() {
  const crossfader = useApp((s) => s.crossfader);
  const setCrossfader = useApp((s) => s.setCrossfader);
  const autoFade = useApp((s) => s.autoFade);
  const startAutoFade = useApp((s) => s.startAutoFade);
  return (
    <View style={styles.xfade}>
      <Text style={[styles.label, { color: colors.deckA }]}>A</Text>
      <View style={{ flex: 1 }}>
        <Slider
          value={crossfader}
          min={-1}
          max={1}
          resetValue={0}
          onChange={(x) => {
            if (useApp.getState().autoFade) startAutoFade(); // grabbing the fader cancels AUTO
            setCrossfader(x);
          }}
        />
      </View>
      <Text style={[styles.label, { color: colors.deckB }]}>B</Text>
      <Pressable style={[styles.auto, autoFade && { backgroundColor: colors.cue }]} onPress={startAutoFade}>
        <Text style={[styles.autoText, autoFade && { color: '#000' }]}>AUTO{'\n'}⇄</Text>
      </Pressable>
    </View>
  );
}

/** Sampler pads + sampler and master volume. */
export function SamplerPanel() {
  const sampler = engine.sampler;
  const [, setV] = useState(0);
  const refresh = () => setV((x) => x + 1);
  const [vol, setVol] = useState(sampler.volume);
  const [master, setMaster] = useState(engine.masterVolume);
  // Light refresh so pads light up while their sound rings.
  useFrame(true, 8);

  const replace = async (i: number) => {
    if (sampler.pads[i].custom) {
      sampler.reset(i);
      refresh();
      return;
    }
    const [t] = await pickLocalTracks();
    if (!t) return;
    try {
      await sampler.load(i, t.uri, t.title);
    } catch {
      // unreadable file: keep the default sound
    }
    refresh();
  };

  return (
    <View style={styles.panel}>
      <View style={styles.pads}>
        {sampler.pads.map((p, i) => {
          const on = sampler.isPlaying(i);
          return (
            <Pressable
              key={i}
              style={[styles.pad, { borderColor: p.color }, on && { backgroundColor: p.color }]}
              onPressIn={() => {
                void engine.resume();
                sampler.trigger(i);
                refresh();
              }}
              onLongPress={() => void replace(i)}
              delayLongPress={600}
            >
              <Text style={[styles.padText, on && { color: '#000' }]} numberOfLines={1}>
                {p.name}
              </Text>
              {Platform.OS === 'web' && <Text style={[styles.key, on && { color: '#000' }]}>{'ZXCVBN'[i]}</Text>}
            </Pressable>
          );
        })}
      </View>
      <View style={styles.knobs}>
        <Knob label="SAMPLER" value={vol} min={0} max={1} center={0.8} onChange={(v) => { sampler.setVolume(v); setVol(v); }} size={38} showKill={false} />
        <Knob label="MASTER" value={master} min={0} max={1} center={1} onChange={(v) => { engine.setMasterVolume(v); setMaster(v); }} size={38} showKill={false} />
      </View>
    </View>
  );
}

export const SAMPLER_HINT = 'Sampler : appui long sur un pad pour le remplacer par ton propre son (encore un appui long pour revenir au son d’origine)';

const styles = StyleSheet.create({
  xfade: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  label: { fontWeight: '800', fontSize: 16 },
  auto: { width: 52, height: 40, borderRadius: 8, borderWidth: 1, borderColor: colors.cue, alignItems: 'center', justifyContent: 'center' },
  autoText: { color: colors.cue, fontSize: 10, fontWeight: '800', textAlign: 'center' },
  panel: { backgroundColor: colors.panel, borderRadius: 12, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  pads: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pad: { flexBasis: '30%', flexGrow: 1, height: 40, borderRadius: 6, borderWidth: 1, backgroundColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  padText: { color: colors.text, fontWeight: '800', fontSize: 11 },
  key: { color: colors.dim, fontSize: 9 },
  knobs: { flexDirection: 'column', gap: 2 },
});
