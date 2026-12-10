import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useT, type StringKey } from '../i18n';
import { LANGS, ONBOARDING_STEPS } from '../i18n/strings';
import { useSettings } from '../settings';
import { colors } from '../ui/theme';

/** First-launch tour: a few slides with a small drawing of the control they explain. */
export function TutorialScreen() {
  const t = useT();
  const lang = useSettings((s) => s.lang);
  const [step, setStep] = useState(1);
  const done = () => useSettings.getState().finishTutorial();
  const last = step === ONBOARDING_STEPS;
  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <View style={styles.langs} accessibilityRole="radiogroup" accessibilityLabel={t('menu.language')}>
          {LANGS.map((l) => (
            <Pressable
              key={l}
              onPress={() => useSettings.getState().setLang(l)}
              style={[styles.lang, lang === l && styles.langOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: lang === l }}
              accessibilityLabel={l === 'fr' ? 'Français' : 'English'}
            >
              <Text style={[styles.langText, lang === l && { color: '#000' }]}>{l.toUpperCase()}</Text>
            </Pressable>
          ))}
        </View>
        {!last && (
          <Pressable onPress={done} hitSlop={10} style={styles.skip} accessibilityRole="button">
            <Text style={styles.skipText}>{t('ob.skip')}</Text>
          </Pressable>
        )}
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        <Illustration step={step} />
        <Text style={styles.title} accessibilityRole="header">
          {t(`ob.${step}.title` as StringKey)}
        </Text>
        <Text style={styles.text}>{t(`ob.${step}.text` as StringKey)}</Text>
      </ScrollView>
      <View style={styles.dots} accessibilityLabel={t('ob.step', { n: step, total: ONBOARDING_STEPS })}>
        {Array.from({ length: ONBOARDING_STEPS }, (_, i) => (
          <View key={i} style={[styles.dot, i + 1 === step && styles.dotOn]} />
        ))}
      </View>
      <View style={styles.nav}>
        {step > 1 ? (
          <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => setStep(step - 1)} accessibilityRole="button">
            <Text style={styles.btnGhostText}>{t('ob.back')}</Text>
          </Pressable>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        <Pressable style={styles.btn} onPress={() => (last ? done() : setStep(step + 1))} accessibilityRole="button">
          <Text style={styles.btnText}>{last ? t('ob.start') : t('ob.next')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Tiny drawings of the real controls, in the app's colours. */
function Illustration({ step }: { step: number }) {
  if (step === 1)
    return (
      <View style={styles.ill}>
        <View style={[styles.platter, { borderColor: colors.deckA }]}>
          <Text style={[styles.platterText, { color: colors.deckA }]}>A</Text>
        </View>
        <View style={styles.miniFader}>
          <View style={styles.miniKnob} />
        </View>
        <View style={[styles.platter, { borderColor: colors.deckB }]}>
          <Text style={[styles.platterText, { color: colors.deckB }]}>B</Text>
        </View>
      </View>
    );
  if (step === 2)
    return (
      <View style={[styles.ill, { flexDirection: 'column', gap: 8 }]}>
        {(['A', 'B'] as const).map((d) => (
          <View key={d} style={[styles.mockDeck, { borderColor: d === 'A' ? colors.deckA : colors.deckB }]}>
            <Text style={[styles.platterText, { fontSize: 20, color: d === 'A' ? colors.deckA : colors.deckB }]}>{d}</Text>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={[styles.line, { width: '80%' }]} />
              <View style={[styles.line, { width: '50%', opacity: 0.5 }]} />
            </View>
            <Text style={{ color: d === 'A' ? colors.deckA : colors.deckB, fontWeight: '800' }}>124.0</Text>
          </View>
        ))}
        <Text style={styles.pointer}>☝︎</Text>
      </View>
    );
  if (step === 3)
    return (
      <View style={styles.ill}>
        <View style={[styles.mockBtn, { borderColor: colors.cue }]}>
          <Text style={[styles.mockBtnText, { color: colors.cue }]}>CUE</Text>
        </View>
        <View style={[styles.mockBtn, { backgroundColor: colors.play }]}>
          <Text style={[styles.mockBtnText, { color: '#000' }]}>▶</Text>
        </View>
        <View style={styles.mockBtn}>
          <Text style={styles.mockBtnText}>SYNC</Text>
        </View>
      </View>
    );
  if (step === 4)
    return (
      <View style={[styles.ill, { gap: 12 }]}>
        <Text style={[styles.platterText, { fontSize: 22, color: colors.deckA }]}>A</Text>
        <View style={[styles.miniFader, { width: 150 }]}>
          <View style={[styles.miniKnob, { left: '70%' }]} />
        </View>
        <Text style={[styles.platterText, { fontSize: 22, color: colors.deckB }]}>B</Text>
        <View style={[styles.mockBtn, { width: 52, borderColor: colors.cue }]}>
          <Text style={[styles.mockBtnText, { color: colors.cue, fontSize: 11 }]}>AUTO{'\n'}⇄</Text>
        </View>
      </View>
    );
  const pads = ['#f87171', '#fbbf24', '#4ade80', '#a78bfa', '#22d3ee', '#fb923c', '#f472b6', '#a3e635'];
  return (
    <View style={[styles.ill, { flexWrap: 'wrap', width: 220, alignSelf: 'center' }]}>
      {pads.map((c, i) => (
        <View key={c} style={[styles.pad, { backgroundColor: i % 3 === 0 ? c : colors.panelHi, borderColor: c }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg, padding: 20, paddingTop: 16 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  langs: { flexDirection: 'row', gap: 6 },
  lang: { minWidth: 44, minHeight: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  langOn: { backgroundColor: colors.text, borderColor: colors.text },
  langText: { color: colors.text, fontWeight: '800', fontSize: 13 },
  skip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  skipText: { color: colors.dim, fontSize: 15, fontWeight: '600' },
  body: { flexGrow: 1, justifyContent: 'center', gap: 16, paddingVertical: 16, maxWidth: 520, width: '100%', alignSelf: 'center' },
  title: { color: colors.text, fontSize: 26, fontWeight: '900', textAlign: 'center' },
  text: { color: colors.text, fontSize: 17, lineHeight: 25, textAlign: 'center', opacity: 0.9 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginVertical: 12 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.panelHi },
  dotOn: { width: 22, backgroundColor: colors.deckA },
  nav: { flexDirection: 'row', gap: 12, maxWidth: 520, width: '100%', alignSelf: 'center' },
  btn: { flex: 1, minHeight: 52, borderRadius: 12, backgroundColor: colors.deckA, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#000', fontWeight: '900', fontSize: 16 },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.panelHi },
  btnGhostText: { color: colors.text, fontWeight: '700', fontSize: 16 },
  ill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 140 },
  platter: { width: 96, height: 96, borderRadius: 48, borderWidth: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.panel },
  platterText: { fontWeight: '900', fontSize: 30 },
  miniFader: { width: 70, height: 8, borderRadius: 4, backgroundColor: colors.panelHi, justifyContent: 'center' },
  miniKnob: { position: 'absolute', left: '40%', width: 14, height: 26, borderRadius: 3, backgroundColor: colors.text },
  mockDeck: { flexDirection: 'row', alignItems: 'center', gap: 10, width: 260, padding: 10, borderRadius: 10, borderWidth: 1, backgroundColor: colors.panel },
  line: { height: 8, borderRadius: 4, backgroundColor: colors.text },
  pointer: { color: colors.text, fontSize: 30, position: 'absolute', right: 40, bottom: -6 },
  mockBtn: { width: 68, height: 60, borderRadius: 10, backgroundColor: colors.panelHi, borderWidth: 1, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  mockBtnText: { color: colors.text, fontWeight: '800', fontSize: 16, textAlign: 'center' },
  pad: { width: 46, height: 40, borderRadius: 6, borderWidth: 1, margin: 3 },
});
