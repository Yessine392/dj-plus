import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useT } from '../i18n';
import { TIP_IDS } from '../i18n/strings';
import { useSettings } from '../settings';
import { colors } from '../ui/theme';

/** Every help text in one scrollable page, plus keyboard shortcuts on computers. */
export function GuideScreen() {
  const t = useT();
  const close = () => useSettings.getState().set({ guideOpen: false });
  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.h1} accessibilityRole="header">
          {t('guide.title')}
        </Text>
        <Pressable onPress={close} hitSlop={12} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel={t('common.close')}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 24 }}>
        <Text style={styles.intro}>{t('guide.intro')}</Text>
        {TIP_IDS.map((id) => (
          <View key={id} style={styles.section}>
            <Text style={styles.h2} accessibilityRole="header">
              {t(`tip.${id}.title`)}
            </Text>
            <Text style={styles.text}>{t(`tip.${id}.text`)}</Text>
          </View>
        ))}
        {Platform.OS === 'web' && (
          <View style={styles.section}>
            <Text style={styles.h2} accessibilityRole="header">
              {t('guide.keys.title')}
            </Text>
            <Text style={styles.text}>{t('guide.keys.text')}</Text>
          </View>
        )}
        <Pressable
          style={styles.action}
          accessibilityRole="button"
          onPress={() => useSettings.getState().set({ guideOpen: false, tutorialOpen: true })}
        >
          <Text style={styles.actionText}>{t('menu.tutorial')}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 14, gap: 10, backgroundColor: colors.bg },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h1: { color: colors.text, fontSize: 22, fontWeight: '800' },
  closeBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  close: { color: colors.dim, fontSize: 22 },
  intro: { color: colors.dim, fontSize: 14, lineHeight: 20 },
  section: { backgroundColor: colors.panel, borderRadius: 12, padding: 14, gap: 6 },
  h2: { color: colors.text, fontSize: 16, fontWeight: '800' },
  text: { color: colors.text, fontSize: 14, lineHeight: 21, opacity: 0.92 },
  action: { padding: 14, borderRadius: 10, backgroundColor: colors.panelHi, alignItems: 'center', minHeight: 48 },
  actionText: { color: colors.text, fontWeight: '700' },
});
