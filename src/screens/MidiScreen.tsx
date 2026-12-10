import { useEffect } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { controlFor, describeKey, MIDI_ACTIONS } from '../midi/mapping';
import { useMidi } from '../midi/midi';
import { colors } from '../ui/theme';

const SECTIONS = ['Mixer', 'Deck A', 'Deck B'].map((g) => ({ title: g, data: MIDI_ACTIONS.filter((a) => a.group === g) }));

/** Connect a MIDI controller and map its buttons/knobs by touching them ("learn"). */
export function MidiScreen() {
  const { supported, enabled, error, inputs, map, learning, enable, learn, clear, setOpen } = useMidi();
  useEffect(() => {
    void enable();
  }, [enable]);

  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.h1}>Contrôleur MIDI</Text>
        <Pressable onPress={() => setOpen(false)} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      {!supported ? (
        <Text style={styles.note}>Ce navigateur ne gère pas le MIDI. Utilise Chrome, Edge ou Opera sur ordinateur.</Text>
      ) : error ? (
        <Text style={[styles.note, { color: colors.danger }]}>{error}</Text>
      ) : (
        <Text style={styles.note}>
          {enabled
            ? inputs.length
              ? `Connecté : ${inputs.join(', ')}`
              : 'Aucun contrôleur détecté. Branche-le en USB, il apparaîtra ici.'
            : 'Autorise l’accès MIDI dans la fenêtre du navigateur…'}
        </Text>
      )}
      <Text style={styles.help}>Appuie sur « Apprendre » puis touche le bouton, le fader ou le potard de ton contrôleur. La configuration est gardée.</Text>
      <SectionList
        sections={SECTIONS}
        keyExtractor={(a) => a.id}
        renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
        renderItem={({ item }) => {
          const ctl = controlFor(map, item.id);
          const isLearning = learning === item.id;
          return (
            <View style={[styles.row, isLearning && { backgroundColor: '#fbbf2422' }]}>
              <Text style={styles.label}>{item.label}</Text>
              <Text style={styles.ctl}>{isLearning ? 'Touche un contrôle…' : ctl ? describeKey(ctl) : '—'}</Text>
              <Pressable style={[styles.btn, isLearning && { borderColor: colors.cue }]} onPress={() => learn(isLearning ? null : item.id)}>
                <Text style={styles.btnText}>{isLearning ? 'Annuler' : 'Apprendre'}</Text>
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
          <Text style={[styles.btnText, { color: colors.danger }]}>Tout effacer</Text>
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
  btn: { paddingHorizontal: 10, height: 30, borderRadius: 6, borderWidth: 1, borderColor: colors.panelHi, justifyContent: 'center' },
  btnText: { color: colors.text, fontWeight: '700', fontSize: 12 },
  action: { padding: 12, borderRadius: 8, backgroundColor: colors.panelHi, alignItems: 'center' },
});
