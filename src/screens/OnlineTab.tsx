import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { DeckId, TrackInfo } from '../audio/Deck';
import { engine } from '../audio/engine';
import { AUDIUS_GENRES } from '../sources/audius';
import { interleave } from '../sources/matching';
import { libraryTrackOf, readySources, restoreSources, searchAll, sourceById, SOURCES } from '../sources/registry';
import { trackIdOf, type OnlineResult, type SourceId } from '../sources/types';
import { useApp } from '../store';
import { KeyBadge } from '../ui/KeyBadge';
import { SourceBadge } from '../ui/SourceBadge';
import { colors } from '../ui/theme';

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One search box for every online source (Audius, SoundCloud, Jamendo…).
 * Empty box = this week's trending tracks, by genre.
 */
export function OnlineTab({ target, onPick }: { target: DeckId; onPick: (t: TrackInfo) => void }) {
  const library = useApp((s) => s.library);
  const addToLibrary = useApp((s) => s.addToLibrary);
  const [, bump] = useState(0);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<SourceId | null>(null);
  const [genre, setGenre] = useState<string | undefined>(undefined);
  const [title, setTitle] = useState('Tendances de la semaine');
  const [results, setResults] = useState<OnlineResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [showSources, setShowSources] = useState(false);

  const other = engine.other(target);
  const refKey = other.track ? other.currentKey : null;
  const inLib = new Set(library.map((t) => t.id));
  const ready = readySources();

  const run = async (label: string, fn: () => Promise<{ results: OnlineResult[]; errors?: Partial<Record<SourceId, string>> }>) => {
    setBusy(true);
    setNotes([]);
    try {
      const out = await fn();
      setResults(out.results);
      setTitle(label);
      setNotes(Object.entries(out.errors ?? {}).map(([id, e]) => `${sourceById(id as SourceId).label} : ${e}`));
    } catch (e) {
      setNotes([errText(e)]);
    } finally {
      setBusy(false);
    }
  };

  const loadTrending = useCallback(
    (g?: string) =>
      run(g ? `Tendances ${g}` : 'Tendances de la semaine', async () => {
        const errors: Partial<Record<SourceId, string>> = {};
        const srcs = readySources().filter((s) => s.trending && (!only || s.id === only));
        const lists = await Promise.all(
          srcs.map((s) =>
            s.trending!(g).catch((e) => {
              errors[s.id] = errText(e);
              return [] as OnlineResult[];
            }),
          ),
        );
        return { results: interleave(lists), errors };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [only],
  );

  useEffect(() => {
    void restoreSources().then(() => bump((x) => x + 1));
  }, []);

  useEffect(() => {
    // Deferred a tick so the effect itself doesn't set state synchronously.
    const t = setTimeout(() => {
      if (!q.trim()) void loadTrending(genre);
      else void run(`Résultats pour « ${q.trim()} »`, () => searchAll(q.trim(), only));
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [only]);

  const search = () => {
    if (!q.trim()) return void loadTrending(genre);
    void run(`Résultats pour « ${q.trim()} »`, () => searchAll(q.trim(), only));
  };

  const pick = async (r: OnlineResult) => {
    setLoadingId(trackIdOf(r));
    try {
      onPick(await sourceById(r.source).toTrackInfo(r));
    } catch (e) {
      setNotes([errText(e)]);
    } finally {
      setLoadingId(null);
    }
  };

  const favourites = ready.filter((s) => s.favourites);

  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={styles.searchRow}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={`Rechercher sur ${ready.map((s) => s.label).join(', ') || '…'}`}
          placeholderTextColor={colors.dim}
          style={styles.input}
          returnKeyType="search"
          autoCorrect={false}
          onSubmitEditing={search}
        />
        <Pressable style={styles.smallBtn} onPress={search}>
          <Text style={styles.btnText}>OK</Text>
        </Pressable>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={{ flexGrow: 0 }}>
        <Chip label="Toutes" on={!only} onPress={() => setOnly(null)} />
        {ready.map((s) => (
          <Chip key={s.id} label={s.label} color={s.color} on={only === s.id} onPress={() => setOnly(s.id)} />
        ))}
        {favourites.map((s) => (
          <Chip key={`fav-${s.id}`} label={`♥ Likes ${s.label}`} color={s.color} on={false} onPress={() => run(`Mes likes ${s.label}`, async () => ({ results: await s.favourites!() }))} />
        ))}
        <Chip label={`⚙ Sources ${ready.length}/${SOURCES.length}`} on={showSources} onPress={() => setShowSources((v) => !v)} />
      </ScrollView>

      {showSources && <SourcesPanel onChange={() => bump((x) => x + 1)} />}

      {!q.trim() && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={{ flexGrow: 0 }}>
          <Chip label="Tous genres" on={!genre} onPress={() => { setGenre(undefined); void loadTrending(undefined); }} />
          {AUDIUS_GENRES.map((g) => (
            <Chip key={g} label={g} on={genre === g} onPress={() => { setGenre(g); void loadTrending(g); }} />
          ))}
        </ScrollView>
      )}

      <Text style={styles.sectionTitle}>{title}</Text>
      {busy && <ActivityIndicator color={colors.text} />}
      {notes.map((n) => (
        <Text key={n} style={[styles.hint, { color: colors.danger }]}>
          {n}
        </Text>
      ))}

      <FlatList
        data={results}
        keyExtractor={(r) => trackIdOf(r)}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={!busy ? <Text style={styles.empty}>Aucun résultat.</Text> : undefined}
        renderItem={({ item }) => {
          const id = trackIdOf(item);
          const saved = inLib.has(id);
          return (
            <Pressable style={styles.row} onPress={() => pick(item)} disabled={loadingId !== null}>
              {item.artworkUrl ? <Image source={{ uri: item.artworkUrl }} style={styles.art} /> : <View style={[styles.art, { backgroundColor: colors.panelHi }]} />}
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {item.title}
                </Text>
                <View style={styles.subRow}>
                  <SourceBadge source={item.source} />
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {item.artist} · {fmt(item.durationSec)}
                    {item.genre ? ` · ${item.genre}` : ''}
                  </Text>
                </View>
              </View>
              {loadingId === id ? (
                <ActivityIndicator size="small" color={colors.text} />
              ) : (
                <>
                  {item.bpm ? <Text style={styles.bpm}>{Math.round(item.bpm)}</Text> : null}
                  {item.key ? <KeyBadge code={item.key} against={refKey} showName={false} size="sm" /> : null}
                </>
              )}
              <Pressable
                hitSlop={8}
                style={[styles.addBtn, saved && { borderColor: colors.play }]}
                onPress={() => !saved && addToLibrary([libraryTrackOf(item)])}
              >
                <Text style={[styles.addText, saved && { color: colors.play }]}>{saved ? '✓' : '+'}</Text>
              </Pressable>
            </Pressable>
          );
        }}
      />
      <Text style={[styles.rowSub, { textAlign: 'center' }]}>Touche = charger sur le deck · + = garder dans ta bibliothèque (analysé, utilisable par l’AUTO DJ)</Text>
    </View>
  );
}

/** Every source, its state, and how to turn it on. */
export function SourcesPanel({ onChange }: { onChange: () => void }) {
  const [busy, setBusy] = useState<SourceId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (id: SourceId, fn: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
      onChange();
    }
  };
  return (
    <View style={styles.panel}>
      {SOURCES.map((s) => {
        const st = s.status();
        return (
          <View key={s.id} style={styles.sourceRow}>
            <View style={[styles.dot, { backgroundColor: st === 'ready' ? s.color : colors.panelHi }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>
                {s.label} <Text style={styles.rowSub}>{st === 'ready' ? '· active' : st === 'login' ? '· connexion requise' : '· pas encore configurée'}</Text>
              </Text>
              <Text style={styles.rowSub}>{s.blurb}</Text>
              {st === 'unconfigured' && <Text style={[styles.rowSub, { color: colors.cue }]}>À configurer : {s.setup}</Text>}
            </View>
            {busy === s.id ? (
              <ActivityIndicator size="small" color={colors.text} />
            ) : st === 'login' && s.login ? (
              <Pressable style={styles.smallBtn} onPress={() => act(s.id, () => s.login!())}>
                <Text style={styles.btnText}>Connecter</Text>
              </Pressable>
            ) : st === 'ready' && s.logout ? (
              <Pressable onPress={() => act(s.id, () => s.logout!())}>
                <Text style={[styles.rowSub, { textDecorationLine: 'underline' }]}>Déconnecter</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {error && <Text style={[styles.hint, { color: colors.danger }]}>{error}</Text>}
    </View>
  );
}

function Chip({ label, on, onPress, color }: { label: string; on: boolean; onPress: () => void; color?: string }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn, on && color ? { borderColor: color, backgroundColor: `${color}22` } : null]}>
      <Text style={styles.chipText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hint: { color: colors.dim, fontSize: 12 },
  empty: { color: colors.dim, textAlign: 'center', margin: 16 },
  sectionTitle: { color: colors.text, fontWeight: '700', fontSize: 13 },
  searchRow: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, backgroundColor: colors.panel, color: colors.text, borderRadius: 8, paddingHorizontal: 12, height: 44 },
  smallBtn: { paddingHorizontal: 12, minHeight: 36, borderRadius: 8, backgroundColor: colors.panelHi, justifyContent: 'center' },
  btnText: { color: colors.text, fontWeight: '700' },
  chips: { gap: 6, paddingRight: 8 },
  chip: { paddingHorizontal: 10, height: 30, borderRadius: 15, borderWidth: 1, borderColor: colors.panelHi, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.panelHi, borderColor: colors.dim },
  chipText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi },
  art: { width: 40, height: 40, borderRadius: 4 },
  rowTitle: { color: colors.text, fontSize: 15 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  rowSub: { color: colors.dim, fontSize: 12, flexShrink: 1 },
  bpm: { color: colors.text, fontVariant: ['tabular-nums'], fontWeight: '700', width: 30, textAlign: 'right' },
  addBtn: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  addText: { color: colors.text, fontWeight: '800', fontSize: 13 },
  panel: { backgroundColor: colors.panel, borderRadius: 8, padding: 10, gap: 10 },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
