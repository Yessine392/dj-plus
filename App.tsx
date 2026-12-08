import { StatusBar } from 'expo-status-bar';
import { Modal, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { MixerScreen } from './src/screens/MixerScreen';
import { useApp } from './src/store';
import { colors } from './src/ui/theme';
import { useKeyboard } from './src/ui/useKeyboard';

export default function App() {
  const libraryOpen = useApp((s) => s.libraryOpenFor !== null);
  useKeyboard();
  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.bar}>
        <Text style={styles.logo}>
          DJ <Text style={{ color: colors.deckB }}>+</Text>
        </Text>
      </View>
      <MixerScreen />
      <Modal visible={libraryOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => useApp.getState().openLibrary(null)}>
        <View style={[styles.root, { paddingTop: 8 }]}>{libraryOpen && <LibraryScreen />}</View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  bar: { paddingHorizontal: 16, paddingVertical: 6 },
  logo: { color: colors.text, fontSize: 22, fontWeight: '900', letterSpacing: 1 },
});
