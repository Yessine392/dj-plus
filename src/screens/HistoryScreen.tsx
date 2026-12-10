import { useState } from 'react';
import { FlatList, Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { formatTracklist } from '../library/tracklist';
import { useApp } from '../store';
import { KeyBadge } from '../ui/KeyBadge';
import { colors, deckColor } from '../ui/theme';
import { useT } from '../i18n';
import { useSettings } from '../settings';

/** The set so far: every track in the order it started playing, ready to share. */
export function HistoryScreen() {
  const t = useT();
  const lang = useSettings((s) => s.lang);
  const history = useApp((s) => s.history);
  const close = () => useApp.getState().setHistoryOpen(false);
  const [note, setNote] = useState<string | null>(null);
  const start = history[0]?.at ?? 0;

  const share = async () => {
    const text = formatTracklist(history, { withDetails: true, title: t('hist.tracklist', { date: new Date(start).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB') }) });
    if (Platform.OS === 'web') {
      try {
        await navigator.clipboard.writeText(text);
        setNote(t('hist.copied'));
      } catch {
        setNote(null);
      }
      // Also offer it as a file.
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tracklist-djplus-${new Date(start).toISOString().slice(0, 10)}.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      return;
    }
    await Share.share({ message: text });
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.h1} accessibilityRole="header">{t('hist.title')}</Text>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.close')}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      <FlatList
        data={history}
        keyExtractor={(e, i) => `${e.id}-${i}`}
        ListEmptyComponent={<Text style={styles.empty}>{t('hist.empty')}</Text>}
        renderItem={({ item, index }) => (
          <View style={styles.row}>
            <Text style={styles.time}>{clock(item.at - start)}</Text>
            <Text style={[styles.deck, { color: deckColor(item.deck) }]}>{item.deck}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.title} numberOfLines={1}>
                {index + 1}. {item.title}
              </Text>
              {!!item.artist && <Text style={styles.sub}>{item.artist}</Text>}
            </View>
            <Text style={styles.bpm}>{item.bpm ? item.bpm.toFixed(0) : '—'}</Text>
            <KeyBadge code={item.key} showName={false} size="sm" />
          </View>
        )}
      />
      {note && <Text style={[styles.empty, { color: colors.play }]}>{note}</Text>}
      {history.length > 0 && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable style={[styles.action, { flex: 1 }]} onPress={share}>
            <Text style={styles.actionText}>{Platform.OS === 'web' ? t('hist.shareWeb') : t('hist.share')}</Text>
          </Pressable>
          <Pressable style={styles.action} onPress={() => useApp.getState().clearHistory()}>
            <Text style={[styles.actionText, { color: colors.danger }]}>{t('hist.clear')}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 12, gap: 10 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h1: { color: colors.text, fontSize: 20, fontWeight: '700' },
  close: { color: colors.dim, fontSize: 22 },
  empty: { color: colors.dim, textAlign: 'center', margin: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi },
  time: { color: colors.dim, fontVariant: ['tabular-nums'], width: 40, fontSize: 12 },
  deck: { fontWeight: '800', width: 12 },
  title: { color: colors.text, fontSize: 15 },
  sub: { color: colors.dim, fontSize: 12 },
  bpm: { color: colors.text, fontWeight: '700', fontVariant: ['tabular-nums'], width: 34, textAlign: 'right' },
  action: { padding: 14, borderRadius: 8, backgroundColor: colors.panelHi, alignItems: 'center' },
  actionText: { color: colors.text, fontWeight: '700' },
});
