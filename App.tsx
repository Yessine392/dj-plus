import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { engine } from './src/audio/engine';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { MixerScreen } from './src/screens/MixerScreen';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { MidiScreen } from './src/screens/MidiScreen';
import { GuideScreen } from './src/screens/GuideScreen';
import { TutorialScreen } from './src/screens/TutorialScreen';
import { MixesScreen, stopPlayer } from './src/screens/MixesScreen';
import { CompanionScreen } from './src/screens/CompanionScreen';
import { useCompanion } from './src/ai/companion';
import { recordingSeconds, useMixes } from './src/recording/recorder';
import { MicBar } from './src/ui/MicBar';
import { useMidi } from './src/midi/midi';
import { useBackgroundAudio } from './src/native/backgroundAudio';
import './src/autodj';
import { useT } from './src/i18n';
import { LANGS } from './src/i18n/strings';
import { useSettings } from './src/settings';
import { useApp } from './src/store';
import { HelpBanner, TipPopover } from './src/ui/Help';
import { colors } from './src/ui/theme';
import { useFileDrop } from './src/ui/useFileDrop';
import { useFrame } from './src/ui/useFrame';
import { useKeyboard } from './src/ui/useKeyboard';

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const t = useT();
  const libraryOpen = useApp((s) => s.libraryOpenFor !== null);
  const historyOpen = useApp((s) => s.historyOpen);
  const played = useApp((s) => s.history.length);
  const midi = useMidi();
  const autoDj = useApp((s) => s.autoDj);
  const helpMode = useSettings((s) => s.helpMode);
  const guideOpen = useSettings((s) => s.guideOpen);
  const tutorialOpen = useSettings((s) => s.tutorialOpen);
  const { width } = useWindowDimensions();
  const roomy = width >= 700;
  useKeyboard();
  useBackgroundAudio();
  useFileDrop();
  const mixes = useMixes();
  const aiOpen = useCompanion((s) => s.open);
  useEffect(() => {
    void useSettings.getState().hydrate();
    void useApp.getState().hydrate().then(() => useMixes.getState().load());
    // Reconnect a controller that was already set up (no prompt once allowed).
    const m = useMidi.getState();
    if (m.supported && Object.keys(m.map).length) void m.enable();
  }, []);
  const settings = useSettings.getState();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <StatusBar style="light" />
      <View style={styles.bar}>
        <Text style={styles.logo} accessibilityRole="header">
          DJ <Text style={{ color: colors.deckB }}>+</Text>
        </Text>
        <View style={styles.actions}>
          <Pressable
            style={[styles.pill, styles.round, helpMode && { backgroundColor: colors.cue, borderColor: colors.cue }]}
            onPress={() => settings.set({ helpMode: !helpMode })}
            accessibilityRole="button"
            accessibilityState={{ selected: helpMode }}
            accessibilityLabel={helpMode ? t('a11y.helpOff') : t('a11y.helpOn')}
          >
            <Text style={[styles.pillText, { fontSize: 16 }, helpMode && { color: '#000' }]}>?</Text>
          </Pressable>
          <Pressable
            style={[styles.pill, autoDj && { borderColor: colors.play, backgroundColor: '#4ade8022' }]}
            onPress={() => {
              void engine.resume();
              useApp.getState().setAutoDj(!autoDj);
            }}
            accessibilityRole="switch"
            accessibilityState={{ checked: autoDj }}
            accessibilityLabel={t('a11y.autoDj')}
          >
            <Text style={[styles.pillText, autoDj && { color: colors.play }]}>AUTO DJ</Text>
          </Pressable>
          {roomy && midi.supported && (
            <Pressable
              style={[styles.pill, midi.inputs.length > 0 && { borderColor: colors.play }]}
              onPress={() => midi.setOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={t('menu.midi')}
            >
              <Text style={styles.pillText}>MIDI</Text>
            </Pressable>
          )}
          {roomy && (
            <Pressable style={styles.pill} onPress={() => useApp.getState().setHistoryOpen(true)} accessibilityRole="button" accessibilityLabel={t('menu.history')}>
              <Text style={styles.pillText}>
                {t('bar.set')}
                {played ? ` · ${played}` : ''}
              </Text>
            </Pressable>
          )}
          {roomy && mixes.micSupported && (
            <Pressable
              style={[styles.pill, mixes.micOn && { borderColor: colors.cue, backgroundColor: '#fbbf2422' }]}
              onPress={() => void mixes.toggleMic()}
              accessibilityRole="switch"
              accessibilityState={{ checked: mixes.micOn }}
              accessibilityLabel={t('menu.mic')}
            >
              <Text style={[styles.pillText, mixes.micOn && { color: colors.cue }]}>MIC</Text>
            </Pressable>
          )}
          {roomy && mixes.supported && (
            <Pressable style={styles.pill} onPress={() => mixes.setOpen(true)} accessibilityRole="button" accessibilityLabel={t('menu.mixes')}>
              <Text style={styles.pillText}>
                MIXES
                {mixes.mixes.length ? ` · ${mixes.mixes.length}` : ''}
              </Text>
            </Pressable>
          )}
          <RecordButton />
          <Pressable
            testID="ai-open"
            style={[styles.pill, roomy ? null : styles.round, { borderColor: colors.ai }]}
            onPress={() => useCompanion.getState().setOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={t('ai.open')}
          >
            <Text style={[styles.pillText, { color: colors.ai, fontSize: roomy ? 13 : 17 }]}>{roomy ? '✦ IA' : '✦'}</Text>
          </Pressable>
          <Pressable style={[styles.pill, styles.round]} onPress={() => settings.set({ menuOpen: true })} accessibilityRole="button" accessibilityLabel={t('a11y.menu')}>
            <Text style={[styles.pillText, { fontSize: 18, lineHeight: 20 }]}>☰</Text>
          </Pressable>
        </View>
      </View>
      <HelpBanner />
      {mixes.micOn && <MicBar />}
      {!!mixes.error && (
        <Pressable onPress={() => useMixes.setState({ error: null })} accessibilityRole="button">
          <Text style={styles.error}>{mixes.error}  ✕</Text>
        </Pressable>
      )}
      <MixerScreen />
      <Modal visible={libraryOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => useApp.getState().openLibrary(null)}>
        <SafeAreaView style={[styles.root, { paddingTop: 8 }]} edges={['top', 'bottom']}>{libraryOpen && <LibraryScreen />}</SafeAreaView>
      </Modal>
      <Modal visible={historyOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => useApp.getState().setHistoryOpen(false)}>
        <SafeAreaView style={[styles.root, { paddingTop: 8 }]} edges={['top', 'bottom']}>{historyOpen && <HistoryScreen />}</SafeAreaView>
      </Modal>
      <Modal
        visible={mixes.open}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          stopPlayer();
          mixes.setOpen(false);
        }}
      >
        <SafeAreaView style={[styles.root, { paddingTop: 8 }]} edges={['top', 'bottom']}>{mixes.open && <MixesScreen />}</SafeAreaView>
      </Modal>
      <Modal visible={aiOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => useCompanion.getState().setOpen(false)}>
        <SafeAreaView style={[styles.root, { paddingTop: 8 }]} edges={['top', 'bottom']}>{aiOpen && <CompanionScreen />}</SafeAreaView>
      </Modal>
      <Modal visible={midi.open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => midi.setOpen(false)}>
        <SafeAreaView style={[styles.root, { paddingTop: 8 }]} edges={['top', 'bottom']}>{midi.open && <MidiScreen />}</SafeAreaView>
      </Modal>
      <Modal visible={guideOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => settings.set({ guideOpen: false })}>
        <SafeAreaView style={styles.root} edges={['top', 'bottom']}>{guideOpen && <GuideScreen />}</SafeAreaView>
      </Modal>
      <Modal visible={tutorialOpen} animationType="fade" onRequestClose={() => useSettings.getState().finishTutorial()}>
        <SafeAreaView style={styles.root} edges={['top', 'bottom']}>{tutorialOpen && <TutorialScreen />}</SafeAreaView>
      </Modal>
      <AppMenu />
      <TipPopover />
    </SafeAreaView>
  );
}

/** Secondary actions and preferences, so the top bar stays readable on phones. */
function AppMenu() {
  const t = useT();
  const open = useSettings((s) => s.menuOpen);
  const lang = useSettings((s) => s.lang);
  const compact = useSettings((s) => s.compact);
  const helpMode = useSettings((s) => s.helpMode);
  const played = useApp((s) => s.history.length);
  const midiSupported = useMidi((s) => s.supported);
  const mixes = useMixes();
  const s = useSettings.getState();
  const close = () => s.set({ menuOpen: false });
  const item = (label: string, onPress: () => void, extra?: string) => (
    <Pressable
      key={label}
      style={({ pressed }) => [styles.item, pressed && { backgroundColor: colors.panelHi }]}
      onPress={() => {
        close();
        onPress();
      }}
      accessibilityRole="menuitem"
    >
      <Text style={styles.itemText}>{label}</Text>
      {!!extra && <Text style={styles.itemExtra}>{extra}</Text>}
    </Pressable>
  );
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
      <Pressable style={styles.scrim} onPress={close} accessibilityRole="button" accessibilityLabel={t('common.close')}>
        <Pressable style={styles.menu} onPress={() => {}} accessibilityRole="menu" accessibilityViewIsModal>
          <Text style={styles.menuTitle}>{t('menu.title')}</Text>
          {item(t('menu.ai'), () => useCompanion.getState().setOpen(true))}
          {item(t('menu.history'), () => useApp.getState().setHistoryOpen(true), played ? String(played) : undefined)}
          {midiSupported && item(t('menu.midi'), () => useMidi.getState().setOpen(true))}
          {mixes.supported && item(t('menu.mixes'), () => mixes.setOpen(true), mixes.mixes.length ? String(mixes.mixes.length) : undefined)}
          {mixes.micSupported && item(mixes.micOn ? t('menu.micOff') : t('menu.micOn'), () => void mixes.toggleMic())}
          {item(compact ? t('menu.compactOff') : t('menu.compactOn'), () => s.setCompact(!compact))}
          {item(helpMode ? t('menu.helpOff') : t('menu.helpOn'), () => s.set({ helpMode: !helpMode }))}
          {item(t('menu.guide'), () => s.set({ guideOpen: true }))}
          {item(t('menu.tutorial'), () => s.set({ tutorialOpen: true }))}
          <View style={styles.langRow}>
            <Text style={styles.itemText}>{t('menu.language')}</Text>
            <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole="radiogroup">
              {LANGS.map((l) => (
                <Pressable
                  key={l}
                  onPress={() => s.setLang(l)}
                  style={[styles.lang, lang === l && styles.langOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: lang === l }}
                  accessibilityLabel={l === 'fr' ? 'Français' : 'English'}
                >
                  <Text style={[styles.pillText, lang === l && { color: '#000' }]}>{l.toUpperCase()}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** Records the master output (+ mic) losslessly into "Mes mixes" (web). */
function RecordButton() {
  const t = useT();
  const { supported, recording, saving, start, stop } = useMixes();
  useFrame(!!recording, 4);
  useEffect(() => {
    if (!recording || Platform.OS !== 'web') return;
    // Closing the tab mid-set: warn (the recording would still be recovered next time).
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [recording]);
  if (!supported) return null;
  const sec = Math.floor(recordingSeconds());
  const label = saving ? t('bar.saving') : recording ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : t('bar.rec');
  return (
    <Pressable
      disabled={saving}
      style={[styles.pill, !!recording && { borderColor: colors.danger, backgroundColor: '#f8717122' }]}
      onPress={() => void (recording ? stop() : start())}
      accessibilityRole="button"
      accessibilityLabel={recording ? t('a11y.recStop') : t('a11y.recStart')}
    >
      <View style={[styles.recDot, !recording && { opacity: 0.5 }]} />
      <Text style={styles.pillText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  bar: { paddingHorizontal: 12, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  actions: { flexDirection: 'row', gap: 6, flexShrink: 1, justifyContent: 'flex-end' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 40, borderRadius: 20, borderWidth: 1, borderColor: colors.panelHi },
  round: { width: 40, paddingHorizontal: 0, justifyContent: 'center' },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
  pillText: { color: colors.text, fontWeight: '700', fontSize: 13, fontVariant: ['tabular-nums'] },
  logo: { color: colors.text, fontSize: 22, fontWeight: '900', letterSpacing: 1 },
  error: { color: colors.danger, fontSize: 12, textAlign: 'center', paddingHorizontal: 16, paddingBottom: 4 },
  scrim: { flex: 1, backgroundColor: '#0008', alignItems: 'flex-end', padding: 10, paddingTop: 52 },
  menu: { width: 300, maxWidth: '100%', backgroundColor: colors.panel, borderRadius: 14, paddingVertical: 8, borderWidth: 1, borderColor: colors.panelHi },
  menuTitle: { color: colors.dim, fontSize: 12, fontWeight: '800', paddingHorizontal: 16, paddingVertical: 6, textTransform: 'uppercase' },
  item: { minHeight: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  itemText: { color: colors.text, fontSize: 15, flexShrink: 1 },
  itemExtra: { color: colors.dim, fontSize: 13, fontVariant: ['tabular-nums'] },
  langRow: { minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi, marginTop: 4 },
  lang: { minWidth: 44, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  langOn: { backgroundColor: colors.text, borderColor: colors.text },
});
