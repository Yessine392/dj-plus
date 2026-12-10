import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { formatTime } from './src/audio/analysis';
import { engine } from './src/audio/engine';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { MixerScreen } from './src/screens/MixerScreen';
import { HistoryScreen } from './src/screens/HistoryScreen';
import { MidiScreen } from './src/screens/MidiScreen';
import { useMidi } from './src/midi/midi';
import { useBackgroundAudio } from './src/native/backgroundAudio';
import './src/autodj';
import { useApp } from './src/store';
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
  const libraryOpen = useApp((s) => s.libraryOpenFor !== null);
  const historyOpen = useApp((s) => s.historyOpen);
  const played = useApp((s) => s.history.length);
  const midi = useMidi();
  const autoDj = useApp((s) => s.autoDj);
  const compact = useApp((s) => s.compact);
  useKeyboard();
  useBackgroundAudio();
  useFileDrop();
  useEffect(() => {
    void useApp.getState().hydrate();
    // Reconnect a controller that was already set up (no prompt once allowed).
    const m = useMidi.getState();
    if (m.supported && Object.keys(m.map).length) void m.enable();
  }, []);
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <StatusBar style="light" />
      <View style={styles.bar}>
        <Text style={styles.logo}>
          DJ <Text style={{ color: colors.deckB }}>+</Text>
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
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
          <RecordButton />
        </View>
      </View>
      <MixerScreen />
      <Modal visible={libraryOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => useApp.getState().openLibrary(null)}>
        <SafeAreaView style={[styles.root, { paddingTop: 8 }]} edges={['top', 'bottom']}>{libraryOpen && <LibraryScreen />}</SafeAreaView>
      </Modal>
      <Modal visible={historyOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => useApp.getState().setHistoryOpen(false)}>
        <SafeAreaView style={[styles.root, { paddingTop: 8 }]} edges={['top', 'bottom']}>{historyOpen && <HistoryScreen />}</SafeAreaView>
      </Modal>
      <Modal visible={midi.open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => midi.setOpen(false)}>
        <SafeAreaView style={[styles.root, { paddingTop: 8 }]} edges={['top', 'bottom']}>{midi.open && <MidiScreen />}</SafeAreaView>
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
  logo: { color: colors.text, fontSize: 22, fontWeight: '900', letterSpacing: 1 },
});

/** Records the master output and downloads it when stopped (web). */
function RecordButton() {
  const [rec, setRec] = useState(engine.isRecording);
  useFrame(rec, 4);
  if (!engine.canRecord) return null;
  return (
    <Pressable
      style={[styles.rec, rec && { borderColor: colors.danger }]}
      onPress={() => {
        if (rec) engine.stopRecording();
        else {
          void engine.resume();
          engine.startRecording();
        }
        setRec(engine.isRecording);
      }}
    >
      <View style={[styles.recDot, !rec && { opacity: 0.5 }]} />
      <Text style={styles.recText}>{rec ? formatTime(engine.recordingSeconds).replace(/\.\d$/, '') : 'REC'}</Text>
    </Pressable>
  );
}
