import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TrackInfo } from '../audio/Deck';
import * as dz from '../sources/deezer';
import { findOnSoundCloud, type ImportedPlaylist, type MatchState, type PlaylistSummary } from '../sources/playlists';
import * as sc from '../sources/soundcloud';
import * as sp from '../sources/spotify';
import { colors } from '../ui/theme';

/** Matches are kept for the session so re-opening a playlist is instant. */
const matchCache = new Map<string, MatchState>();
const keyOf = (t: { artist: string; title: string }) => `${t.artist}|${t.title}`.toLowerCase();

export function PlaylistsTab({ onPick }: { onPick: (t: TrackInfo) => void }) {
  const [list, setList] = useState<PlaylistSummary[]>([]);
  const [open, setOpen] = useState<ImportedPlaylist | null>(null);
  const [spLogged, setSpLogged] = useState(sp.spotifyLoggedIn());
  const [deezerLink, setDeezerLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void sp.restoreSpotify().then(setSpLogged);
    void sc.restoreSession();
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

  const merge = (items: PlaylistSummary[]) =>
    setList((l) => [...l.filter((p) => !items.some((i) => i.service === p.service && i.id === p.id)), ...items]);

  if (open) return <PlaylistView playlist={open} onBack={() => setOpen(null)} onPick={onPick} />;

  return (
    <View style={{ flex: 1, gap: 8 }}>
      <Text style={styles.hint}>
        Spotify et Deezer ne donnent pas l'audio aux apps DJ. On importe tes playlists et on retrouve chaque morceau sur
        SoundCloud pour le mixer.
      </Text>
      {!sc.isLoggedIn() && <Text style={[styles.hint, { color: colors.cue }]}>Connecte d'abord SoundCloud (onglet SoundCloud) pour lire les morceaux.</Text>}

      {sp.spotifyConfigured() ? (
        spLogged ? (
          <Pressable style={styles.action} onPress={() => run(async () => merge(await sp.spotifyPlaylists()))}>
            <Text style={styles.actionText}>Charger mes playlists Spotify</Text>
          </Pressable>
        ) : (
          <Pressable style={[styles.action, { backgroundColor: '#1db95433' }]} onPress={() => run(async () => setSpLogged(await sp.loginSpotify()))}>
            <Text style={styles.actionText}>Se connecter à Spotify</Text>
          </Pressable>
        )
      ) : (
        <Text style={styles.hint}>Spotify : ajoute EXPO_PUBLIC_SPOTIFY_CLIENT_ID dans .env pour activer l'import.</Text>
      )}

      <View style={styles.searchRow}>
        <TextInput
          value={deezerLink}
          onChangeText={setDeezerLink}
          placeholder="Lien de playlist ou de profil Deezer"
          placeholderTextColor={colors.dim}
          autoCapitalize="none"
          style={styles.input}
        />
        <Pressable
          style={styles.smallBtn}
          onPress={() =>
            run(async () => {
              const link = await dz.parseDeezerLink(deezerLink);
              if (!link) throw new Error('Lien Deezer non reconnu');
              merge(link.kind === 'profile' ? await dz.deezerProfilePlaylists(link.id) : [await dz.deezerPlaylistSummary(link.id)]);
              setDeezerLink('');
            })
          }
        >
          <Text style={styles.actionText}>Importer</Text>
        </Pressable>
      </View>

      {busy && <ActivityIndicator color={colors.text} />}
      {error && <Text style={[styles.hint, { color: colors.danger }]}>{error}</Text>}

      <FlatList
        data={list}
        keyExtractor={(p) => `${p.service}:${p.id}`}
        renderItem={({ item }) => (
          <Pressable
            style={styles.row}
            onPress={() => run(async () => setOpen(item.service === 'spotify' ? await sp.spotifyPlaylist(item) : await dz.deezerPlaylist(item)))}
          >
            <Text style={styles.rowTitle} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.rowSub}>
              {item.service === 'spotify' ? 'Spotify' : 'Deezer'}
              {item.count !== undefined ? ` · ${item.count} titres` : ''}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

function PlaylistView({ playlist, onBack, onPick }: { playlist: ImportedPlaylist; onBack: () => void; onPick: (t: TrackInfo) => void }) {
  const [, rerender] = useState(0);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Match tracks one by one (SoundCloud rate limits), stop when the view closes.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const t of playlist.tracks) {
        if (cancelled) return;
        const k = keyOf(t);
        if (matchCache.has(k) && matchCache.get(k)!.status !== 'error') continue;
        matchCache.set(k, { status: 'searching' });
        rerender((x) => x + 1);
        matchCache.set(k, await findOnSoundCloud(t));
        rerender((x) => x + 1);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [playlist]);

  const found = playlist.tracks.filter((t) => matchCache.get(keyOf(t))?.status === 'found').length;

  return (
    <View style={{ flex: 1, gap: 8 }}>
      <Pressable onPress={onBack}>
        <Text style={styles.hint}>‹ Retour aux playlists</Text>
      </Pressable>
      <Text style={styles.rowTitle}>{playlist.name}</Text>
      <Text style={styles.rowSub}>
        {found} / {playlist.tracks.length} trouvés sur SoundCloud
      </Text>
      {error && <Text style={[styles.hint, { color: colors.danger }]}>{error}</Text>}
      <FlatList
        data={playlist.tracks}
        keyExtractor={(t, i) => `${i}:${keyOf(t)}`}
        renderItem={({ item }) => {
          const k = keyOf(item);
          const m = matchCache.get(k) ?? { status: 'pending' };
          const badge =
            m.status === 'found' ? '✓ SoundCloud' : m.status === 'missing' ? 'introuvable' : m.status === 'error' ? 'erreur' : '…';
          return (
            <Pressable
              style={[styles.row, m.status !== 'found' && { opacity: 0.5 }]}
              disabled={m.status !== 'found' || loadingKey !== null}
              onPress={async () => {
                if (m.status !== 'found') return;
                setLoadingKey(k);
                setError(null);
                try {
                  onPick(await sc.toTrackInfo(m.result));
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  setLoadingKey(null);
                }
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                <Text style={[styles.rowTitle, { flex: 1 }]} numberOfLines={1}>
                  {item.title}
                </Text>
                {loadingKey === k ? (
                  <ActivityIndicator size="small" color={colors.text} />
                ) : (
                  <Text style={[styles.rowSub, m.status === 'found' && { color: colors.play }]}>{badge}</Text>
                )}
              </View>
              <Text style={styles.rowSub} numberOfLines={1}>
                {item.artist}
                {m.status === 'found' ? `  →  ${m.result.artist} · ${m.result.title}` : ''}
              </Text>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hint: { color: colors.dim, fontSize: 12 },
  action: { padding: 14, borderRadius: 8, backgroundColor: colors.panelHi, alignItems: 'center' },
  actionText: { color: colors.text, fontWeight: '700' },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi },
  rowTitle: { color: colors.text, fontSize: 15 },
  rowSub: { color: colors.dim, fontSize: 12, marginTop: 2 },
  searchRow: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, backgroundColor: colors.panel, color: colors.text, borderRadius: 8, paddingHorizontal: 12, height: 44 },
  smallBtn: { paddingHorizontal: 12, borderRadius: 8, backgroundColor: colors.panelHi, justifyContent: 'center' },
});
