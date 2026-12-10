import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Modal, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { engine } from './src/audio/engine';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { MixerScreen } from './src/screens/MixerScreen';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { MidiScreen } from './src/screens/MidiScreen';
import { MixesScreen, stopPlayer } from './src/screens/MixesScreen';
import { recordingSeconds, useMixes } from './src/recording/recorder';
import { MicBar } from './src/ui/MicBar';
import { useMidi } from './src/midi/midi';
import './src/autodj';
import { useApp } from './src/store';
import { colors } from './src/ui/theme';
import { useFileDrop } from './src/ui/useFileDrop';
import { useFrame } from './src/ui/useFrame';
import { useKeyboard } from './src/ui/useKeyboard';

export default function App() {
  const libraryOpen = useApp((s) => s.libraryOpenFor !== null);
  const historyOpen = useApp((s) => s.historyOpen);
  const played = useApp((s) => s.history.length);
  const midi = useMidi();
  const autoDj = useApp((s) => s.autoDj);
  const compact = useApp((s) => s.compact);
  useKeyboard();
  useFileDrop();
  const mixes = useMixes();
  useEffect(() => {
    void useApp.getState().hydrate().then(() => useMixes.getState().load());
    // Reconnect a controller that was already set up (no prompt once allowed).
    const m = useMidi.getState();
    if (m.supported && Object.keys(m.map).length) void m.enable();
  }, []);
  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.bar}>
        <Text style={styles.logo} numberOfLines={1}>
          DJ <Text style={{ color: colors.deckB }}>+</Text>
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1, marginLeft: 12 }} contentContainerStyle={{ gap: 8 }}>
          <RecordButton />
          {mixes.micSupported && (
            <Pressable style={[styles.rec, mixes.micOn && { borderColor: colors.cue, backgroundColor: '#fbbf2422' }]} onPress={() => void mixes.toggleMic()}>
              <Text style={[styles.recText, mixes.micOn && { color: colors.cue }]}>MIC</Text>
            </Pressable>
          )}
          {mixes.supported && (
            <Pressable style={styles.rec} onPress={() => mixes.setOpen(true)}>
              <Text style={styles.recText}>MIXES{mixes.mixes.length ? ` · ${mixes.mixes.length}` : ''}</Text>
            </Pressable>
          )}
          <Pressable style={styles.rec} onPress={() => useApp.getState().setCompact(!compact)}>
            <Text style={styles.recText}>{compact ? '⊞' : '⊟'}</Text>
          </Pressable>
          <Pressable
            style={[styles.rec, autoDj && { borderColor: colors.play, backgroundColor: '#4ade8022' }]}
            onPress={() => {
              void engine.resume();
              useApp.getState().setAutoDj(!autoDj);
            }}
          >
            <Text style={[styles.recText, autoDj && { color: colors.play }]}>AUTO DJ</Text>
          </Pressable>
          {midi.supported && (
            <Pressable style={[styles.rec, midi.inputs.length > 0 && { borderColor: colors.play }]} onPress={() => midi.setOpen(true)}>
              <Text style={styles.recText}>MIDI</Text>
            </Pressable>
          )}
          <Pressable style={styles.rec} onPress={() => useApp.getState().setHistoryOpen(true)}>
            <Text style={styles.recText}>SET{played ? ` · ${played}` : ''}</Text>
          </Pressable>
        </ScrollView>
      </View>
      {mixes.micOn && <MicBar />}
      {!!mixes.error && (
        <Pressable onPress={() => useMixes.setState({ error: null })}>
          <Text style={styles.error}>{mixes.error}  ✕</Text>
        </Pressable>
      )}
      <MixerScreen />
      <Modal visible={libraryOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => useApp.getState().openLibrary(null)}>
        <View style={[styles.root, { paddingTop: 8 }]}>{libraryOpen && <LibraryScreen />}</View>
      </Modal>
      <Modal visible={historyOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => useApp.getState().setHistoryOpen(false)}>
        <View style={[styles.root, { paddingTop: 8 }]}>{historyOpen && <HistoryScreen />}</View>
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
        <View style={[styles.root, { paddingTop: 8 }]}>{mixes.open && <MixesScreen />}</View>
      </Modal>
      <Modal visible={midi.open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => midi.setOpen(false)}>
        <View style={[styles.root, { paddingTop: 8 }]}>{midi.open && <MidiScreen />}</View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  bar: { paddingHorizontal: 16, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rec: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 34, borderRadius: 17, borderWidth: 1, borderColor: colors.panelHi },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
  recText: { color: colors.text, fontWeight: '700', fontSize: 13, fontVariant: ['tabular-nums'] },
  error: { color: colors.danger, fontSize: 12, textAlign: 'center', paddingHorizontal: 16, paddingBottom: 4 },
  logo: { flexShrink: 0, color: colors.text, fontSize: 22, fontWeight: '900', letterSpacing: 1 },
});

/** Records the master output (+ mic) losslessly into "Mes mixes" (web). */
function RecordButton() {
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
  const label = saving ? 'Sauvegarde…' : recording ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : 'REC';
  return (
    <Pressable
      disabled={saving}
      style={[styles.rec, !!recording && { borderColor: colors.danger, backgroundColor: '#f8717122' }]}
      onPress={() => void (recording ? stop() : start())}
      accessibilityLabel={recording ? "Arrêter l'enregistrement" : 'Enregistrer le mix'}
    >
      <View style={[styles.recDot, !recording && { opacity: 0.5 }]} />
      <Text style={styles.recText}>{label}</Text>
    </Pressable>
  );
}
