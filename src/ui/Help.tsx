import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useT, type TipId } from '../i18n';
import { useSettings } from '../settings';
import { colors } from './theme';

/**
 * Wraps an area of the mixer. In help mode the area gets a dashed outline and a "?"
 * badge that opens its explanation; otherwise it renders its children untouched.
 */
export function HelpZone({ id, children, style }: { id: TipId; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const on = useSettings((s) => s.helpMode);
  const t = useT();
  return (
    <View style={[style, styles.zone, on && styles.zoneOn]}>
      {children}
      {on && (
        <Pressable
          style={styles.badge}
          hitSlop={10}
          onPress={() => useSettings.getState().set({ tip: id })}
          accessibilityRole="button"
          accessibilityLabel={t(`tip.${id}.title`)}
        >
          <Text style={styles.badgeText}>?</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Banner under the top bar while help mode is on. */
export function HelpBanner() {
  const on = useSettings((s) => s.helpMode);
  const t = useT();
  if (!on) return null;
  return (
    <View style={styles.banner} accessibilityLiveRegion="polite">
      <Text style={styles.bannerText}>{t('help.banner')}</Text>
      <Pressable onPress={() => useSettings.getState().set({ helpMode: false })} style={styles.bannerBtn} accessibilityRole="button">
        <Text style={styles.bannerBtnText}>{t('help.exit')}</Text>
      </Pressable>
    </View>
  );
}

/** The explanation bubble of the zone whose "?" was tapped. */
export function TipPopover() {
  const tip = useSettings((s) => s.tip);
  const t = useT();
  const close = () => useSettings.getState().set({ tip: null });
  return (
    <Modal visible={tip !== null} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.scrim} onPress={close} accessibilityRole="button" accessibilityLabel={t('common.close')}>
        {tip && (
          <Pressable style={styles.card} onPress={() => {}} accessibilityViewIsModal>
            <Text style={styles.cardTitle} accessibilityRole="header">
              {t(`tip.${tip}.title`)}
            </Text>
            <Text style={styles.cardText}>{t(`tip.${tip}.text`)}</Text>
            <Pressable style={styles.ok} onPress={close} accessibilityRole="button">
              <Text style={styles.okText}>{t('help.gotIt')}</Text>
            </Pressable>
          </Pressable>
        )}
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  zone: { borderWidth: 1, borderColor: 'transparent', borderRadius: 10 },
  zoneOn: { borderColor: colors.cue, borderStyle: 'dashed' },
  badge: {
    position: 'absolute',
    top: -9,
    right: -9,
    zIndex: 10,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.cue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#000', fontWeight: '900', fontSize: 14 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 10, marginBottom: 4, padding: 8, borderRadius: 8, backgroundColor: '#fbbf2422', borderWidth: 1, borderColor: colors.cue },
  bannerText: { color: colors.text, fontSize: 13, flex: 1 },
  bannerBtn: { paddingHorizontal: 10, minHeight: 32, borderRadius: 6, backgroundColor: colors.cue, justifyContent: 'center' },
  bannerBtnText: { color: '#000', fontWeight: '800', fontSize: 12 },
  scrim: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { maxWidth: 440, width: '100%', backgroundColor: colors.panel, borderRadius: 14, padding: 18, gap: 10, borderWidth: 1, borderColor: colors.panelHi },
  cardTitle: { color: colors.text, fontSize: 18, fontWeight: '800' },
  cardText: { color: colors.text, fontSize: 15, lineHeight: 22 },
  ok: { alignSelf: 'flex-end', paddingHorizontal: 16, minHeight: 44, borderRadius: 8, backgroundColor: colors.cue, justifyContent: 'center' },
  okText: { color: '#000', fontWeight: '800' },
});
