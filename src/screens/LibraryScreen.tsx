import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { DeckId, TrackInfo } from '../audio/Deck';
import { pickLocalTracks } from '../sources/local';
import * as sc from '../sources/soundcloud';
import { useApp } from '../store';
import { PlaylistsTab } from './PlaylistsTab';
import { colors, deckColor } from '../ui/theme';
import { KeyBadge } from '../ui/KeyBadge';
import { engine } from '../audio/engine';
import { queryLibrary, type SortBy } from '../library/query';
import { useT } from '../i18n';
import type { StringKey } from '../i18n/strings';

type Tab = 'local' | 'soundcloud' | 'playlists';

const TAB_LABELS: Record<Tab, StringKey | null> = { local: 'lib.tab.local', soundcloud: null, playlists: 'lib.tab.playlists' };

export function LibraryScreen() {
  const t = useT();
  const target = useApp((s) => s.libraryOpenFor)!;
  const library = useApp((s) => s.library);
  const addToLibrary = useApp((s) => s.addToLibrary);
  const loadTrack = useApp((s) => s.loadTrack);
  const close = () => useApp.getState().openLibrary(null);
  const [tab, setTab] = useState<Tab>('local');

  const load = (track: TrackInfo) => {
    close();
    void loadTrack(target, track);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.h1} accessibilityRole="header">
          {t('lib.loadOn')} <Text style={{ color: deckColor(target) }}>{target}</Text>
        </Text>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.close')}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {(['local', 'soundcloud', 'playlists'] as Tab[]).map((k) => (
          <Pressable key={k} onPress={() => setTab(k)} style={[styles.tab, tab === k && styles.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: tab === k }}>
            <Text style={styles.tabText} numberOfLines={1}>{TAB_LABELS[k] ? t(TAB_LABELS[k]) : 'SoundCloud'}</Text>
          </Pressable>
        ))}
      </View>
      {tab === 'local' ? (
        <LocalTab
          target={target}
          tracks={library}
          onImport={async () => addToLibrary(await pickLocalTracks())}
          onPick={load}
        />
      ) : tab === 'soundcloud' ? (
        <SoundCloudTab onPick={load} />
      ) : (
        <PlaylistsTab onPick={load} />
      )}
    </View>
  );
}

function SoundCloudTab({ onPick }: { onPick: (t: TrackInfo) => void }) {
  const t = useT();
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
        {t('lib.scNotConfigured')}
      </Text>
    );
  }
  if (!logged) {
    return (
      <Pressable style={styles.action} onPress={() => run(async () => setLogged(await sc.login()))}>
        <Text style={styles.actionText}>{t('lib.scLogin')}</Text>
      </Pressable>
    );
  }
  return (
    <>
      <View style={styles.searchRow}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={t('lib.scSearch')}
          placeholderTextColor={colors.dim}
          style={styles.input}
          returnKeyType="search"
          onSubmitEditing={() => run(async () => setResults(await sc.searchTracks(q)))}
        />
        <Pressable style={styles.smallBtn} onPress={() => run(async () => setResults(await sc.likedTracks()))}>
          <Text style={styles.tabText}>{t('lib.scLikes')}</Text>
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
        <Text style={[styles.empty, { textDecorationLine: 'underline' }]}>{t('lib.logout')}</Text>
      </Pressable>
    </>
  );
}

const SORTS: { id: SortBy; label: StringKey }[] = [
  { id: 'added', label: 'sort.added' },
  { id: 'title', label: 'sort.title' },
  { id: 'bpm', label: 'sort.bpm' },
  { id: 'key', label: 'sort.key' },
];

/** The user's own files: search, sort, and "what mixes with the other deck". */
function LocalTab({ target, tracks, onImport, onPick }: { target: DeckId; tracks: TrackInfo[]; onImport: () => void; onPick: (t: TrackInfo) => void }) {
  const t = useT();
  const analysis = useApp((s) => s.analysis);
  const played = useApp((s) => s.played);
  const analysing = useApp((s) => s.analysing);
  const remove = useApp((s) => s.removeFromLibrary);
  const queue = useApp((s) => s.queue);
  const enqueue = useApp((s) => s.enqueue);
  const dequeue = useApp((s) => s.dequeue);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortBy>('added');
  const other = engine.other(target);
  const ref = other.track && other.bpm > 0 ? { bpm: other.currentBpm, key: other.currentKey } : null;
  const [compat, setCompat] = useState(false);
  const local = tracks.filter((x) => x.source === 'local');
  const items = queryLibrary(
    local.map((x) => ({ ...x, bpm: analysis[x.id]?.bpm, key: analysis[x.id]?.key })),
    { q, sort, compatibleWith: compat && ref ? ref : null },
  );
  // When looking for the next track, the ones already played go to the bottom.
  if (compat) items.sort((a, b) => Number(!!played[a.id]) - Number(!!played[b.id]));
  const pending = local.filter((x) => !analysis[x.id]).length;

  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={styles.searchRow}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={t(local.length > 1 ? 'lib.searchN' : 'lib.search1', { n: local.length })}
          placeholderTextColor={colors.dim}
          style={styles.input}
        />
        <Pressable style={styles.smallBtn} onPress={onImport}>
          <Text style={styles.tabText}>{t('lib.import')}</Text>
        </Pressable>
      </View>
      <View style={styles.chips}>
        {SORTS.map((o) => (
          <Pressable key={o.id} onPress={() => { setSort(o.id); setCompat(false); }} style={[styles.chip, !compat && sort === o.id && styles.chipOn]}>
            <Text style={styles.chipText}>{t(o.label)}</Text>
          </Pressable>
        ))}
        {ref && (
          <Pressable onPress={() => setCompat((c) => !c)} style={[styles.chip, compat && { borderColor: '#4ade80', backgroundColor: '#4ade8022' }]}>
            <Text style={styles.chipText}>
              {t('lib.mixesWith', { deck: target === 'A' ? 'B' : 'A' })} ({ref.bpm.toFixed(0)}
              {ref.key ? ` · ${ref.key}` : ''})
            </Text>
          </Pressable>
        )}
      </View>
      {pending > 0 && (
        <View style={styles.analysing}>
          <ActivityIndicator size="small" color={colors.dim} />
          <Text style={styles.rowSub} numberOfLines={1}>
            {t('lib.analysing', { n: pending })}
            {analysing ? ` · ${local.find((x) => x.id === analysing)?.title ?? ''}` : ''}
          </Text>
        </View>
      )}
      <FlatList
        data={items}
        keyExtractor={(t) => t.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text style={styles.empty}>
            {local.length === 0
              ? t('lib.emptyNone')
              : compat
                ? t('lib.emptyCompat')
                : t('lib.emptyResults')}
          </Text>
        }
        renderItem={({ item }) => (
          <Pressable style={styles.trackRow} onPress={() => onPick(item)} onLongPress={() => remove(item.id)} delayLongPress={700}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowTitle, played[item.id] && { color: colors.dim }]} numberOfLines={1}>
                {played[item.id] ? '✓ ' : ''}
                {item.title}
              </Text>
              {!!item.artist && (
                <Text style={styles.rowSub} numberOfLines={1}>
                  {item.artist}
                </Text>
              )}
            </View>
            <Text style={styles.bpm}>{item.bpm ? item.bpm.toFixed(0) : analysis[item.id] ? '—' : '…'}</Text>
            <KeyBadge code={item.key ?? null} against={ref?.key} showName={false} size="sm" />
            <Pressable
              hitSlop={8}
              style={[styles.queueBtn, queue.includes(item.id) && { borderColor: colors.play }]}
              onPress={() => (queue.includes(item.id) ? dequeue(item.id) : enqueue(item.id))}
              accessibilityRole="button"
              accessibilityLabel={queue.includes(item.id) ? t('a11y.queueRemove', { n: queue.indexOf(item.id) + 1 }) : t('a11y.queueAdd')}
            >
              <Text style={[styles.queueText, queue.includes(item.id) && { color: colors.play }]}>
                {queue.includes(item.id) ? queue.indexOf(item.id) + 1 : '+'}
              </Text>
            </Pressable>
          </Pressable>
        )}
      />
      {local.length > 0 && <Text style={[styles.rowSub, { textAlign: 'center' }]}>{t('lib.footer')}</Text>}
    </View>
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.panelHi, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.panelHi, borderColor: colors.dim },
  chipText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  queueBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  queueText: { color: colors.text, fontWeight: '800', fontSize: 12 },
  analysing: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  trackRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi },
  bpm: { color: colors.text, fontVariant: ['tabular-nums'], fontWeight: '700', width: 34, textAlign: 'right' },
  smallBtn: { paddingHorizontal: 12, borderRadius: 8, backgroundColor: colors.panelHi, justifyContent: 'center' },
});
