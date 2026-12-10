import { useEffect } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { controlFor, describeKey, MIDI_ACTIONS } from '../midi/mapping';
import { useMidi } from '../midi/midi';
import { colors } from '../ui/theme';
import { useT, type T } from '../i18n';
import type { MidiAction } from '../midi/mapping';
import type { StringKey } from '../i18n/strings';

const SECTIONS = ['Mixer', 'Deck A', 'Deck B'].map((g) => ({ title: g, data: MIDI_ACTIONS.filter((a) => a.group === g) }));

/** Connect a MIDI controller and map its buttons/knobs by touching them ("learn"). */
/** "A.hotcue3" → "Hot cue 3", "sampler2" → "Sampler 2"… in the current language. */
function actionLabel(t: T, a: MidiAction): string {
  const base = a.id.includes('.') ? a.id.split('.')[1] : a.id;
  const m = /^(\D+?)(\d+)$/.exec(base);
  const name = m && (m[1] === 'hotcue' || m[1] === 'sampler') ? m[1] : base;
  const key = `midi.a.${name}` as StringKey;
  const out = t(key, m ? { n: m[2] } : undefined);
  return out === key ? a.label : out;
}

export function MidiScreen() {
  const t = useT();
  const { supported, enabled, error, inputs, map, learning, enable, learn, clear, setOpen } = useMidi();
  useEffect(() => {
    void enable();
  }, [enable]);

  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.h1} accessibilityRole="header">{t('midi.title')}</Text>
        <Pressable onPress={() => setOpen(false)} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.close')}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      {!supported ? (
        <Text style={styles.note}>{t('midi.unsupported')}</Text>
      ) : error ? (
        <Text style={[styles.note, { color: colors.danger }]}>{error}</Text>
      ) : (
        <Text style={styles.note}>
          {enabled
            ? inputs.length
              ? t('midi.connected', { names: inputs.join(', ') })
              : t('midi.none')
            : t('midi.allow')}
        </Text>
      )}
      <Text style={styles.help}>{t('midi.help')}</Text>
      <SectionList
        sections={SECTIONS}
        keyExtractor={(a) => a.id}
        renderSectionHeader={({ section }) => (
          <Text style={styles.section} accessibilityRole="header">
            {section.title === 'Mixer' ? t('midi.group.Mixer') : section.title}
          </Text>
        )}
        renderItem={({ item }) => {
          const ctl = controlFor(map, item.id);
          const isLearning = learning === item.id;
          return (
            <View style={[styles.row, isLearning && { backgroundColor: '#fbbf2422' }]}>
              <Text style={styles.label}>{actionLabel(t, item)}</Text>
              <Text style={styles.ctl}>{isLearning ? t('midi.touch') : ctl ? describeKey(ctl) : '—'}</Text>
              <Pressable style={[styles.btn, isLearning && { borderColor: colors.cue }]} onPress={() => learn(isLearning ? null : item.id)}>
                <Text style={styles.btnText}>{isLearning ? t('midi.cancel') : t('midi.learn')}</Text>
              </Pressable>
              {ctl && !isLearning && (
                <Pressable onPress={() => clear(item.id)} hitSlop={8}>
                  <Text style={{ color: colors.dim }}>✕</Text>
                </Pressable>
              )}
            </View>
          );
        }}
      />
      {Object.keys(map).length > 0 && (
        <Pressable style={styles.action} onPress={() => clear()}>
          <Text style={[styles.btnText, { color: colors.danger }]}>{t('midi.clearAll')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 12, gap: 8 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h1: { color: colors.text, fontSize: 20, fontWeight: '700' },
  close: { color: colors.dim, fontSize: 22 },
  note: { color: colors.text },
  help: { color: colors.dim, fontSize: 12 },
  section: { color: colors.dim, fontWeight: '800', fontSize: 12, marginTop: 12, marginBottom: 4, backgroundColor: colors.bg },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi },
  label: { color: colors.text, flex: 1 },
  ctl: { color: colors.dim, fontSize: 12, width: 130, fontVariant: ['tabular-nums'] },
  btn: { paddingHorizontal: 12, height: 36, borderRadius: 6, borderWidth: 1, borderColor: colors.panelHi, justifyContent: 'center' },
  btnText: { color: colors.text, fontWeight: '700', fontSize: 12 },
  action: { padding: 12, borderRadius: 8, backgroundColor: colors.panelHi, alignItems: 'center' },
});
