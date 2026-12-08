import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TrackInfo } from '../audio/Deck';
import { pickLocalTracks } from '../sources/local';
import * as sc from '../sources/soundcloud';
import { useApp } from '../store';
import { PlaylistsTab } from './PlaylistsTab';
import { colors, deckColor } from '../ui/theme';

type Tab = 'local' | 'soundcloud' | 'playlists';

const TAB_LABELS: Record<Tab, string> = { local: 'Mes fichiers', soundcloud: 'SoundCloud', playlists: 'Spotify / Deezer' };

export function LibraryScreen() {
  const target = useApp((s) => s.libraryOpenFor)!;
  const library = useApp((s) => s.library);
  const addToLibrary = useApp((s) => s.addToLibrary);
  const loadTrack = useApp((s) => s.loadTrack);
  const close = () => useApp.getState().openLibrary(null);
  const [tab, setTab] = useState<Tab>('local');

  const load = (t: TrackInfo) => {
    close();
    void loadTrack(target, t);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.h1}>
          Charger sur le deck <Text style={{ color: deckColor(target) }}>{target}</Text>
        </Text>
        <Pressable onPress={close} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      <View style={styles.tabs}>
        {(['local', 'soundcloud', 'playlists'] as Tab[]).map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabOn]}>
            <Text style={styles.tabText} numberOfLines={1}>{TAB_LABELS[t]}</Text>
          </Pressable>
        ))}
      </View>
      {tab === 'local' ? (
        <>
          <Pressable style={styles.action} onPress={async () => addToLibrary(await pickLocalTracks())}>
            <Text style={styles.actionText}>+ Importer des fichiers audio</Text>
          </Pressable>
          <FlatList
            data={library.filter((t) => t.source === 'local')}
            keyExtractor={(t) => t.id}
            ListEmptyComponent={<Text style={styles.empty}>Aucun morceau importé pour l'instant.</Text>}
            renderItem={({ item }) => <Row title={item.title} subtitle={item.artist} onPress={() => load(item)} />}
          />
        </>
      ) : tab === 'soundcloud' ? (
        <SoundCloudTab onPick={load} />
      ) : (
        <PlaylistsTab onPick={load} />
      )}
    </View>
  );
}

function SoundCloudTab({ onPick }: { onPick: (t: TrackInfo) => void }) {
  const [logged, setLogged] = useState(sc.isLoggedIn());
  const [q, setQ] = useState('');
  const [results, setResults] = useState<sc.SoundCloudResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void sc.restoreSession().then(setLogged);
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!sc.soundcloudConfigured()) {
    return (
      <Text style={styles.empty}>
        SoundCloud n'est pas configuré. Ajoutez EXPO_PUBLIC_SOUNDCLOUD_CLIENT_ID dans le fichier .env (voir README).
      </Text>
    );
  }
  if (!logged) {
    return (
      <Pressable style={styles.action} onPress={() => run(async () => setLogged(await sc.login()))}>
        <Text style={styles.actionText}>Se connecter à SoundCloud</Text>
      </Pressable>
    );
  }
  return (
    <>
      <View style={styles.searchRow}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Rechercher un morceau…"
          placeholderTextColor={colors.dim}
          style={styles.input}
          returnKeyType="search"
          onSubmitEditing={() => run(async () => setResults(await sc.searchTracks(q)))}
        />
        <Pressable style={styles.smallBtn} onPress={() => run(async () => setResults(await sc.likedTracks()))}>
          <Text style={styles.tabText}>♥ Likes</Text>
        </Pressable>
      </View>
      {busy && <ActivityIndicator color={colors.text} style={{ margin: 12 }} />}
      {error && <Text style={[styles.empty, { color: colors.danger }]}>{error}</Text>}
      <FlatList
        data={results}
        keyExtractor={(r) => r.urn}
        renderItem={({ item }) => (
          <Row
            title={item.title}
            subtitle={`${item.artist} · ${Math.floor(item.durationSec / 60)}:${String(Math.floor(item.durationSec % 60)).padStart(2, '0')}`}
            onPress={() => run(async () => onPick(await sc.toTrackInfo(item)))}
          />
        )}
      />
      <Pressable onPress={() => sc.logout().then(() => setLogged(false))}>
        <Text style={[styles.empty, { textDecorationLine: 'underline' }]}>Se déconnecter</Text>
      </Pressable>
    </>
  );
}

function Row({ title, subtitle, onPress }: { title: string; subtitle?: string; onPress: () => void }) {
  return (
    <Pressable style={styles.row} onPress={onPress}>
      <Text style={styles.rowTitle} numberOfLines={1}>
        {title}
      </Text>
      {!!subtitle && (
        <Text style={styles.rowSub} numberOfLines={1}>
          {subtitle}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 12, gap: 10 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h1: { color: colors.text, fontSize: 20, fontWeight: '700' },
  close: { color: colors.dim, fontSize: 22 },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { flex: 1, padding: 10, borderRadius: 8, backgroundColor: colors.panel, alignItems: 'center' },
  tabOn: { backgroundColor: colors.panelHi, borderWidth: 1, borderColor: colors.dim },
  tabText: { color: colors.text, fontWeight: '600' },
  action: { padding: 14, borderRadius: 8, backgroundColor: colors.panelHi, alignItems: 'center' },
  actionText: { color: colors.text, fontWeight: '700' },
  empty: { color: colors.dim, textAlign: 'center', margin: 16 },
  row: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi },
  rowTitle: { color: colors.text, fontSize: 15 },
  rowSub: { color: colors.dim, fontSize: 12, marginTop: 2 },
  searchRow: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, backgroundColor: colors.panel, color: colors.text, borderRadius: 8, paddingHorizontal: 12, height: 44 },
  smallBtn: { paddingHorizontal: 12, borderRadius: 8, backgroundColor: colors.panelHi, justifyContent: 'center' },
});
