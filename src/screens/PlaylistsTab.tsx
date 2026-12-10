import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TrackInfo } from '../audio/Deck';
import * as dz from '../sources/deezer';
import type { ExternalTrack } from '../sources/matching';
import {
  isImported,
  loadSavedPlaylists,
  savePlaylists,
  SERVICE_COLOR,
  SERVICE_LABEL,
  type ImportedPlaylist,
  type PlaylistSummary,
} from '../sources/playlists';
import {
  candidatesFor,
  findMatch,
  getMatch,
  libraryTrackOf,
  loadMatches,
  matchKey,
  needsLookup,
  readySources,
  restoreSources,
  setMatch,
  sourceById,
} from '../sources/registry';
import * as sp from '../sources/spotify';
import { parseTrackList } from '../sources/textImport';
import { trackIdOf, type OnlineResult } from '../sources/types';
import { useApp } from '../store';
import { SourceBadge } from '../ui/SourceBadge';
import { colors } from '../ui/theme';

type Entry = PlaylistSummary | ImportedPlaylist;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const same = (a: PlaylistSummary, b: PlaylistSummary) => a.service === b.service && a.id === b.id;

async function fetchPlaylist(p: PlaylistSummary): Promise<ImportedPlaylist> {
  if (p.service === 'spotify') return sp.spotifyPlaylist(p);
  if (p.service === 'deezer') return dz.deezerPlaylist(p);
  throw new Error('Liste introuvable');
}

/**
 * Spotify / Deezer / pasted lists: imports the tracklist, then finds every track
 * on the sources that can actually be mixed (SoundCloud, Audius, Jamendo…).
 */
export function PlaylistsTab({ onPick }: { onPick: (t: TrackInfo) => void }) {
  const [list, setList] = useState<Entry[]>([]);
  const [open, setOpen] = useState<ImportedPlaylist | null>(null);
  const [spLogged, setSpLogged] = useState(sp.spotifyLoggedIn());
  const [link, setLink] = useState('');
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [pasteName, setPasteName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    void sp.restoreSpotify().then(setSpLogged);
    void restoreSources();
    void loadMatches();
    void loadSavedPlaylists().then((saved) => {
      loaded.current = true;
      setList((l) => [...saved.filter((s) => !l.some((x) => same(x, s))), ...l]);
    });
  }, []);

  const update = (fn: (l: Entry[]) => Entry[]) =>
    setList((l) => {
      const next = fn(l);
      if (loaded.current) savePlaylists(next);
      return next;
    });

  const merge = (items: Entry[]) =>
    update((l) => [...l.map((p) => items.find((i) => same(i, p) && !isImported(p)) ?? p), ...items.filter((i) => !l.some((p) => same(p, i)))]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const openEntry = (p: Entry, refresh = false) =>
    run(async () => {
      if (isImported(p) && !refresh) return setOpen(p);
      if (p.service === 'text') return setOpen(p as ImportedPlaylist);
      const full = await fetchPlaylist(p);
      update((l) => l.map((x) => (same(x, full) ? full : x)));
      setOpen(full);
    });

  /** One box for both services: Spotify or Deezer link, Deezer profile. */
  const importLink = () =>
    run(async () => {
      const s = link.trim();
      if (!s) return;
      const spId = sp.parseSpotifyLink(s);
      if (spId) {
        if (!spLogged) throw new Error('Connecte-toi à Spotify pour importer ce lien');
        merge([await sp.spotifyPlaylistSummary(spId)]);
      } else {
        const dzLink = await dz.parseDeezerLink(s);
        if (!dzLink) throw new Error('Lien non reconnu (playlist Spotify, playlist ou profil Deezer)');
        merge(dzLink.kind === 'profile' ? await dz.deezerProfilePlaylists(dzLink.id) : [await dz.deezerPlaylistSummary(dzLink.id)]);
      }
      setLink('');
    });

  const importText = () =>
    run(async () => {
      const tracks = parseTrackList(pasted);
      if (!tracks.length) throw new Error('Aucun morceau reconnu. Une ligne par titre, « Artiste - Titre », ou un CSV avec en-têtes.');
      const p: ImportedPlaylist = { service: 'text', id: String(Date.now()), name: pasteName.trim() || `Liste du ${new Date().toLocaleDateString('fr-FR')}`, tracks, count: tracks.length };
      merge([p]);
      setPasted('');
      setPasteName('');
      setPasting(false);
      setOpen(p);
    });

  if (open)
    return (
      <PlaylistView
        playlist={open}
        onBack={() => setOpen(null)}
        onPick={onPick}
        onRefresh={open.service === 'text' ? undefined : () => openEntry(open, true)}
      />
    );

  const ready = readySources();

  return (
    <View style={{ flex: 1, gap: 8 }}>
      <Text style={styles.hint}>
        Spotify et Deezer ne donnent pas l’audio aux apps DJ : on importe la liste des titres et on retrouve chaque morceau sur{' '}
        <Text style={{ color: colors.text }}>{ready.map((s) => s.label).join(', ') || 'aucune source'}</Text>.
      </Text>

      {sp.spotifyConfigured() ? (
        spLogged ? (
          <View style={styles.searchRow}>
            <Pressable style={[styles.action, { flex: 1, backgroundColor: '#1db95433' }]} onPress={() => run(async () => merge(await sp.spotifyPlaylists()))}>
              <Text style={styles.actionText}>Mes playlists Spotify</Text>
            </Pressable>
            <Pressable style={styles.smallBtn} onPress={() => sp.logoutSpotify().then(() => setSpLogged(false))}>
              <Text style={styles.hint}>Déconnexion</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable style={[styles.action, { backgroundColor: '#1db95433' }]} onPress={() => run(async () => setSpLogged(await sp.loginSpotify()))}>
            <Text style={styles.actionText}>Se connecter à Spotify</Text>
          </Pressable>
        )
      ) : (
        <Text style={styles.hint}>Spotify n’est pas encore activé (EXPO_PUBLIC_SPOTIFY_CLIENT_ID). En attendant : « Coller une liste » avec un export CSV.</Text>
      )}

      <View style={styles.searchRow}>
        <TextInput
          value={link}
          onChangeText={setLink}
          placeholder="Lien de playlist Spotify ou Deezer, profil Deezer"
          placeholderTextColor={colors.dim}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          onSubmitEditing={importLink}
        />
        <Pressable style={styles.smallBtn} onPress={importLink}>
          <Text style={styles.actionText}>Importer</Text>
        </Pressable>
      </View>

      {pasting ? (
        <View style={styles.pasteBox}>
          <TextInput value={pasteName} onChangeText={setPasteName} placeholder="Nom de la liste (facultatif)" placeholderTextColor={colors.dim} style={[styles.input, { height: 38 }]} />
          <TextInput
            value={pasted}
            onChangeText={setPasted}
            multiline
            placeholder={'Une ligne par titre :\nDaft Punk - One More Time\nAya Nakamura – Djadja (2:51)\n…ou colle un CSV (Exportify, TuneMyMusic, Soundiiz)'}
            placeholderTextColor={colors.dim}
            style={[styles.input, { height: 140, paddingTop: 10, textAlignVertical: 'top' }]}
          />
          <View style={styles.searchRow}>
            <Pressable style={[styles.action, { flex: 1 }]} onPress={importText}>
              <Text style={styles.actionText}>Importer {pasted.trim() ? `(${parseTrackList(pasted).length} titres)` : ''}</Text>
            </Pressable>
            <Pressable style={styles.smallBtn} onPress={() => setPasting(false)}>
              <Text style={styles.hint}>Annuler</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable style={styles.action} onPress={() => setPasting(true)}>
          <Text style={styles.actionText}>📋 Coller une liste de titres (toute appli, CSV)</Text>
        </Pressable>
      )}

      {busy && <ActivityIndicator color={colors.text} />}
      {error && <Text style={[styles.hint, { color: colors.danger }]}>{error}</Text>}

      <FlatList
        data={list}
        keyExtractor={(p) => `${p.service}:${p.id}`}
        renderItem={({ item }) => {
          const imported = isImported(item) ? item : null;
          const found = imported ? imported.tracks.filter((t) => getMatch(t).status === 'found').length : 0;
          return (
            <Pressable style={[styles.row, item.owned === false && { opacity: 0.6 }]} onPress={() => openEntry(item)} onLongPress={() => update((l) => l.filter((x) => !same(x, item)))} delayLongPress={700}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={styles.rowSub}>
                <Text style={{ color: SERVICE_COLOR[item.service] }}>{SERVICE_LABEL[item.service]}</Text>
                {item.count !== undefined ? ` · ${item.count} titres` : ''}
                {imported && found ? ` · ${found} prêts à mixer` : ''}
                {item.owned === false ? ' · pas à toi (Spotify ne partage pas son contenu)' : ''}
              </Text>
            </Pressable>
          );
        }}
        ListFooterComponent={list.length ? <Text style={[styles.hint, { textAlign: 'center', marginTop: 8 }]}>Appui long sur une playlist pour la retirer</Text> : undefined}
      />
    </View>
  );
}

function PlaylistView({ playlist, onBack, onPick, onRefresh }: { playlist: ImportedPlaylist; onBack: () => void; onPick: (t: TrackInfo) => void; onRefresh?: () => void }) {
  const [, rerender] = useState(0);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const addToLibrary = useApp((s) => s.addToLibrary);
  const enqueue = useApp((s) => s.enqueue);

  // Match tracks two at a time (APIs rate-limit), stop when the view closes.
  useEffect(() => {
    let cancelled = false;
    void loadMatches().then(async () => {
      rerender((x) => x + 1);
      const todo = playlist.tracks.filter(needsLookup);
      const worker = async () => {
        for (;;) {
          const t = todo.shift();
          if (!t || cancelled) return;
          setMatch(t, { status: 'searching' });
          rerender((x) => x + 1);
          setMatch(t, await findMatch(t));
          rerender((x) => x + 1);
        }
      };
      await Promise.all([worker(), worker()]);
    });
    return () => {
      cancelled = true;
    };
  }, [playlist]);

  const matched = playlist.tracks.map((t) => getMatch(t)).filter((m) => m.status === 'found') as Extract<ReturnType<typeof getMatch>, { status: 'found' }>[];
  const searching = playlist.tracks.some((t) => {
    const s = getMatch(t).status;
    return s === 'searching' || s === 'pending';
  });

  const keepAll = (queue: boolean) => {
    const tracks = matched.map((m) => libraryTrackOf(m.result));
    addToLibrary(tracks);
    if (queue) tracks.forEach((t) => enqueue(t.id));
    setNote(`${tracks.length} morceaux ajoutés à ta bibliothèque${queue ? ' et à la file de l’AUTO DJ' : ''}.`);
  };

  const play = async (r: OnlineResult, k: string) => {
    setLoadingKey(k);
    setError(null);
    try {
      onPick(await sourceById(r.source).toTrackInfo(r));
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoadingKey(null);
    }
  };

  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={[styles.searchRow, { justifyContent: 'space-between' }]}>
        <Pressable onPress={onBack}>
          <Text style={styles.hint}>‹ Retour aux playlists</Text>
        </Pressable>
        {onRefresh && (
          <Pressable onPress={onRefresh}>
            <Text style={styles.hint}>↻ Recharger</Text>
          </Pressable>
        )}
      </View>
      <Text style={styles.rowTitle}>{playlist.name}</Text>
      <Text style={styles.rowSub}>
        {matched.length} / {playlist.tracks.length} trouvés{searching ? ' · recherche en cours…' : ''}
      </Text>
      {matched.length > 0 && (
        <View style={styles.searchRow}>
          <Pressable style={[styles.action, { flex: 1, padding: 10 }]} onPress={() => keepAll(false)}>
            <Text style={styles.actionText}>+ Bibliothèque</Text>
          </Pressable>
          <Pressable style={[styles.action, { flex: 1, padding: 10 }]} onPress={() => keepAll(true)}>
            <Text style={styles.actionText}>→ File AUTO DJ</Text>
          </Pressable>
        </View>
      )}
      {note && <Text style={[styles.hint, { color: colors.play }]}>{note}</Text>}
      {error && <Text style={[styles.hint, { color: colors.danger }]}>{error}</Text>}
      <FlatList
        data={playlist.tracks}
        keyExtractor={(t, i) => `${i}:${matchKey(t)}`}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const k = matchKey(item);
          const m = getMatch(item);
          return (
            <View>
              <Pressable
                style={[styles.row, m.status !== 'found' && { opacity: 0.6 }]}
                disabled={loadingKey !== null}
                onPress={() => (m.status === 'found' ? play(m.result, k) : setFixing(fixing === k ? null : k))}
                onLongPress={() => setFixing(fixing === k ? null : k)}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <Text style={[styles.rowTitle, { flex: 1 }]} numberOfLines={1}>
                    {item.title}
                  </Text>
                  {loadingKey === k || m.status === 'searching' ? (
                    <ActivityIndicator size="small" color={colors.text} />
                  ) : m.status === 'found' ? (
                    <SourceBadge source={m.result.source} label={`${m.manual ? '✎ ' : m.score >= 0.85 ? '✓ ' : '≈ '}${sourceById(m.result.source).label}`} />
                  ) : (
                    <Text style={styles.rowSub}>{m.status === 'missing' ? 'introuvable · toucher pour chercher' : m.status === 'error' ? 'erreur' : '…'}</Text>
                  )}
                </View>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {item.artist}
                  {m.status === 'found' ? `  →  ${m.result.artist} · ${m.result.title}` : ''}
                </Text>
              </Pressable>
              {fixing === k && (
                <FixMatch
                  track={item}
                  onChoose={(r) => {
                    setMatch(item, r ? { status: 'found', result: r, score: 1, manual: true } : { status: 'missing', tried: readySources().map((s) => s.id) });
                    setFixing(null);
                    rerender((x) => x + 1);
                  }}
                />
              )}
            </View>
          );
        }}
        ListFooterComponent={<Text style={[styles.hint, { textAlign: 'center', marginTop: 8 }]}>✓ sûr · ≈ probable · ✎ choisi à la main · appui long pour corriger</Text>}
      />
    </View>
  );
}

/** Manual correction: shows candidates from every source for one track. */
function FixMatch({ track, onChoose }: { track: ExternalTrack; onChoose: (r: OnlineResult | null) => void }) {
  const [items, setItems] = useState<OnlineResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    candidatesFor(track)
      .then((r) => setItems(r.slice(0, 8)))
      .catch((e) => setError(errText(e)));
  }, [track]);
  return (
    <View style={styles.fixBox}>
      {!items && !error && <ActivityIndicator size="small" color={colors.text} />}
      {error && <Text style={[styles.hint, { color: colors.danger }]}>{error}</Text>}
      {items?.length === 0 && <Text style={styles.hint}>Rien trouvé sur les sources actives.</Text>}
      {items?.map((r) => (
        <Pressable key={trackIdOf(r)} style={styles.fixRow} onPress={() => onChoose(r)}>
          <SourceBadge source={r.source} />
          <Text style={[styles.rowSub, { flex: 1, color: colors.text }]} numberOfLines={1}>
            {r.artist} · {r.title}
          </Text>
          <Text style={styles.rowSub}>
            {Math.floor(r.durationSec / 60)}:{String(Math.floor(r.durationSec % 60)).padStart(2, '0')}
          </Text>
        </Pressable>
      ))}
      <Pressable onPress={() => onChoose(null)}>
        <Text style={[styles.hint, { textDecorationLine: 'underline' }]}>Aucun ne correspond</Text>
      </Pressable>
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
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: { flex: 1, backgroundColor: colors.panel, color: colors.text, borderRadius: 8, paddingHorizontal: 12, height: 44 },
  smallBtn: { paddingHorizontal: 12, minHeight: 44, borderRadius: 8, backgroundColor: colors.panelHi, justifyContent: 'center' },
  pasteBox: { gap: 8, backgroundColor: colors.panel, borderRadius: 8, padding: 8 },
  fixBox: { backgroundColor: colors.panel, borderRadius: 8, padding: 8, gap: 6, marginVertical: 4 },
  fixRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
});
