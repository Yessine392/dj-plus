import { useEffect, useRef, useState } from 'react';
import { FlatList, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  currentPlan,
  currentReview,
  currentSuggestions,
  liveDeck,
  loadOnDeck,
  startPlannedTransition,
  useCompanion,
  type CompanionTab,
} from '../ai/companion';
import type { EnergyMode } from '../ai/suggest';
import { listenOnce, stopListening, voiceSupported } from '../ai/voice';
import { engine } from '../audio/engine';
import { useT } from '../i18n';
import type { StringKey } from '../i18n/strings';
import { useSettings } from '../settings';
import { useApp } from '../store';
import { KeyBadge } from '../ui/KeyBadge';
import { actionText, Chip, EnergyMeter, planText, reasonText } from '../ui/ai/parts';
import { colors, deckColor, harmonyColors } from '../ui/theme';
import { useFrame } from '../ui/useFrame';

/** The companion's full screen: next tracks, chat coach, set review. */
export function CompanionScreen() {
  const t = useT();
  const tab = useCompanion((s) => s.tab);
  const close = () => useCompanion.getState().setOpen(false);
  const tabs: CompanionTab[] = ['next', 'chat', 'set'];
  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.h1} accessibilityRole="header">
          <Text style={{ color: colors.ai }}>✦ </Text>
          {t('ai.title')}
        </Text>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('common.close')}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {tabs.map((id) => (
          <Pressable
            key={id}
            testID={`ai-tab-${id}`}
            onPress={() => useCompanion.getState().setTab(id)}
            style={[styles.tab, tab === id && styles.tabOn]}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === id }}
          >
            <Text style={[styles.tabText, tab === id && { color: colors.ai }]}>{t(`ai.tab.${id}`)}</Text>
          </Pressable>
        ))}
      </View>
      {tab === 'next' && <NextTab />}
      {tab === 'chat' && <ChatTab />}
      {tab === 'set' && <SetTab />}
    </View>
  );
}

function ModePicker() {
  const t = useT();
  const mode = useCompanion((s) => s.mode);
  const modes: EnergyMode[] = ['auto', 'build', 'keep', 'cool'];
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.section}>{t('ai.mode.label')}</Text>
      <View style={styles.row} accessibilityRole="radiogroup">
        {modes.map((m) => (
          <Chip key={m} label={t(`ai.mode.${m}`)} on={mode === m} onPress={() => useCompanion.getState().setMode(m)} />
        ))}
      </View>
    </View>
  );
}

function NextTab() {
  const t = useT();
  const library = useApp((s) => s.library);
  const analysis = useApp((s) => s.analysis);
  const queue = useApp((s) => s.queue);
  const analysing = useApp((s) => s.analysing);
  useApp((s) => s.decks.A.version + s.decks.B.version);
  useCompanion((s) => s.mode);
  useFrame(true, 1);
  const { deck, list } = currentSuggestions(12);
  const live = liveDeck();
  const playing = engine.deck(live).track;
  const plan = currentPlan();
  const liveKey = engine.deck(live).currentKey;
  return (
    <FlatList
      data={list}
      keyExtractor={(s) => s.id}
      contentContainerStyle={{ gap: 8, paddingBottom: 24 }}
      ListHeaderComponent={
        <View style={{ gap: 12, marginBottom: 4 }}>
          <ModePicker />
          {plan && engine.deck(plan.from).isPlaying && !engine.deck(plan.to).isPlaying && (
            <View style={styles.card}>
              <Text style={styles.section}>
                {t('ai.plan.title')} {plan.from} → {plan.to}
              </Text>
              <Text style={styles.body}>{planText(t, plan.plan, plan.to)}</Text>
              <Pressable style={styles.primary} onPress={() => void startPlannedTransition()} accessibilityRole="button">
                <Text style={styles.primaryText}>{t('ai.plan.go')}</Text>
              </Pressable>
            </View>
          )}
          <Text style={styles.section}>{playing ? t('ai.next.for', { deck }) : t('ai.next.opener')}</Text>
          {!!analysing && <Text style={styles.dim}>{t('ai.next.analysing')}</Text>}
        </View>
      }
      ListEmptyComponent={<Text style={styles.empty}>{t('ai.next.empty')}</Text>}
      renderItem={({ item: s }) => {
        const tr = library.find((x) => x.id === s.id);
        const a = analysis[s.id];
        if (!tr) return null;
        const queued = queue.includes(s.id);
        return (
          <View style={styles.sug} testID="ai-suggestion">
            <View style={styles.score}>
              <Text style={[styles.scoreText, { color: s.score >= 75 ? colors.play : s.score >= 50 ? colors.cue : colors.dim }]}>{s.score}</Text>
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.title} numberOfLines={1}>
                {tr.title}
                {tr.artist ? <Text style={{ color: colors.dim, fontWeight: '400' }}> — {tr.artist}</Text> : null}
              </Text>
              <View style={styles.meta}>
                <KeyBadge code={a?.key ?? null} against={liveKey} showName={false} size="sm" />
                {!!a?.bpm && <Text style={styles.dim}>{a.bpm.toFixed(0)} BPM</Text>}
                <EnergyMeter value={a?.energy} label={t('ai.energy', { n: a?.energy ?? 0 })} />
              </View>
              <Text style={styles.dim} numberOfLines={2}>
                {reasonText(t, s)}
              </Text>
            </View>
            <View style={{ gap: 6 }}>
              <Pressable style={[styles.small, { borderColor: deckColor(deck) }]} onPress={() => void loadOnDeck(deck, s.id, s.keyShift)} accessibilityRole="button">
                <Text style={[styles.smallText, { color: deckColor(deck) }]}>{t('ai.load', { deck })}</Text>
              </Pressable>
              <Pressable style={styles.small} disabled={queued} onPress={() => useApp.getState().enqueue(s.id)} accessibilityRole="button">
                <Text style={styles.smallText}>{queued ? t('ai.queued') : t('ai.queue')}</Text>
              </Pressable>
            </View>
          </View>
        );
      }}
    />
  );
}

function ChatTab() {
  const t = useT();
  const lang = useSettings((s) => s.lang);
  const { messages, thinking, cloud, speak } = useCompanion();
  const library = useApp((s) => s.library);
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const scroll = useRef<{ scrollToEnd: (o?: { animated?: boolean }) => void } | null>(null);
  const titleOf = (id: string) => library.find((x) => x.id === id)?.title ?? '?';
  useEffect(() => {
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  }, [messages.length, thinking]);
  useEffect(() => () => stopListening(), []);

  const send = (q: string) => {
    if (!q.trim()) return;
    setText('');
    void useCompanion.getState().ask(q);
  };
  const talk = async () => {
    if (listening) {
      stopListening();
      return;
    }
    setListening(true);
    const heard = await listenOnce(lang);
    setListening(false);
    if (heard) send(heard);
  };
  const quick: StringKey[] = ['ai.q.next', 'ai.q.build', 'ai.q.explain', 'ai.q.review'];

  return (
    <View style={{ flex: 1 }}>
      <View style={[styles.row, { justifyContent: 'space-between', marginBottom: 6 }]}>
        <Text style={[styles.dim, { flex: 1 }]} numberOfLines={2}>
          {cloud === true ? `● ${t('ai.chat.cloud')}` : cloud === false ? t('ai.chat.offline') : ''}
        </Text>
        {Platform.OS === 'web' && typeof speechSynthesis !== 'undefined' && (
          <Chip label="🔊" on={speak} onPress={() => useCompanion.getState().setSpeak(!speak)} />
        )}
        {messages.length > 0 && <Chip label={t('ai.chat.clear')} onPress={() => useCompanion.getState().clearChat()} />}
      </View>
      <ScrollView ref={scroll as never} style={{ flex: 1 }} contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
        <View style={[styles.bubble, styles.bot]}>
          <Text style={styles.body}>{t('ai.chat.hello')}</Text>
        </View>
        {messages.map((m) => (
          <View key={m.id} style={[styles.bubble, m.role === 'user' ? styles.me : styles.bot]} testID={m.role === 'assistant' ? 'ai-reply' : undefined}>
            <Text style={styles.body}>{m.text}</Text>
            {!!m.actions?.length && (
              <View style={[styles.row, { marginTop: 6 }]}>
                {m.actions.map((a, i) => (
                  <Text key={i} style={styles.done}>
                    ✓ {actionText(t, a, titleOf)}
                  </Text>
                ))}
              </View>
            )}
            {m.local && m.role === 'assistant' && <Text style={[styles.dim, { marginTop: 4, fontSize: 10 }]}>{t('ai.chat.local')}</Text>}
          </View>
        ))}
        {thinking && (
          <View style={[styles.bubble, styles.bot]}>
            <Text style={styles.dim}>{t('ai.chat.thinking')}</Text>
          </View>
        )}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 6 }} style={{ flexGrow: 0 }}>
        {quick.map((k) => (
          <Chip key={k} label={t(k)} onPress={() => send(t(k))} />
        ))}
      </ScrollView>
      <View style={styles.inputRow}>
        <TextInput
          testID="ai-input"
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => send(text)}
          placeholder={listening ? t('ai.chat.listening') : t('ai.chat.placeholder')}
          placeholderTextColor={colors.dim}
          style={styles.input}
          returnKeyType="send"
          accessibilityLabel={t('ai.chat.placeholder')}
        />
        {voiceSupported() && (
          <Pressable
            style={[styles.round, listening && { backgroundColor: colors.danger, borderColor: colors.danger }]}
            onPress={() => void talk()}
            accessibilityRole="button"
            accessibilityLabel={t('ai.chat.mic')}
          >
            <Text style={styles.roundText}>🎤</Text>
          </Pressable>
        )}
        <Pressable testID="ai-send" style={[styles.round, { backgroundColor: colors.ai, borderColor: colors.ai }]} onPress={() => send(text)} accessibilityRole="button" accessibilityLabel={t('ai.chat.send')}>
          <Text style={[styles.roundText, { color: '#0b0d12' }]}>➤</Text>
        </Pressable>
      </View>
    </View>
  );
}

function SetTab() {
  const t = useT();
  const history = useApp((s) => s.history);
  useApp((s) => Object.keys(s.analysis).length);
  const r = currentReview();
  if (!history.length) return <Text style={styles.empty}>{t('ai.set.empty')}</Text>;
  const maxE = 10;
  return (
    <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }}>
      <View style={[styles.card, { flexDirection: 'row', alignItems: 'center', gap: 16 }]}>
        <View style={styles.bigScore}>
          <Text style={[styles.bigScoreText, { color: r.score >= 75 ? colors.play : r.score >= 50 ? colors.cue : colors.danger }]}>{r.tracks >= 2 ? r.score : '—'}</Text>
          <Text style={styles.dim}>/100</Text>
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.section}>{t('ai.set.score')}</Text>
          <Text style={styles.body}>{t('ai.set.stats', { n: r.tracks, min: r.minutes, bpm: r.avgBpm })}</Text>
        </View>
      </View>
      <View style={{ gap: 6 }}>
        {r.tips.map((tip) => (
          <Text key={tip} style={styles.body}>
            • {t(`ai.rt.${tip}`)}
          </Text>
        ))}
      </View>
      {r.energy.some((e) => e !== null) && (
        <View style={{ gap: 6 }}>
          <Text style={styles.section}>{t('ai.set.energy')}</Text>
          <View style={styles.curve}>
            {r.energy.map((e, i) => (
              <View key={i} style={[styles.curveBar, { height: `${Math.max(6, ((e ?? 0) / maxE) * 100)}%`, opacity: e === null ? 0.25 : 1 }]} />
            ))}
          </View>
        </View>
      )}
      {r.transitions.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={styles.section}>{t('ai.set.transitions')}</Text>
          {r.transitions.map((tr, i) => (
            <View key={i} style={styles.trRow}>
              <Text style={[styles.trScore, { color: tr.harmony ? harmonyColors[tr.harmony] : colors.dim }]}>{tr.score}</Text>
              <Text style={[styles.body, { flex: 1 }]} numberOfLines={1}>
                {history[i]?.title} → {history[i + 1]?.title}
              </Text>
              <Text style={styles.dim}>
                {history[i]?.key ?? '—'}→{history[i + 1]?.key ?? '—'}
                {tr.tempoPct !== null ? ` · ${tr.tempoPct > 0 ? '+' : ''}${tr.tempoPct} %` : ''}
              </Text>
            </View>
          ))}
        </View>
      )}
      <Pressable
        style={styles.primary}
        onPress={() => {
          useCompanion.getState().setTab('chat');
          void useCompanion.getState().ask(t('ai.set.askPrompt'));
        }}
        accessibilityRole="button"
      >
        <Text style={styles.primaryText}>✦ {t('ai.set.ask')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 16, gap: 12, maxWidth: 760, width: '100%', alignSelf: 'center' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  h1: { color: colors.text, fontSize: 22, fontWeight: '900' },
  close: { color: colors.dim, fontSize: 22, padding: 4 },
  tabs: { flexDirection: 'row', gap: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi },
  tab: { paddingHorizontal: 14, minHeight: 40, justifyContent: 'center', borderBottomWidth: 2, borderColor: 'transparent' },
  tabOn: { borderColor: colors.ai },
  tabText: { color: colors.dim, fontWeight: '800', fontSize: 14 },
  row: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
  section: { color: colors.dim, fontSize: 12, fontWeight: '800', textTransform: 'uppercase' },
  body: { color: colors.text, fontSize: 14, lineHeight: 20 },
  dim: { color: colors.dim, fontSize: 12 },
  empty: { color: colors.dim, fontSize: 14, textAlign: 'center', padding: 24 },
  card: { backgroundColor: colors.panel, borderRadius: 12, padding: 12, gap: 8, borderWidth: 1, borderColor: `${colors.ai}55` },
  primary: { alignSelf: 'flex-start', backgroundColor: colors.ai, borderRadius: 20, paddingHorizontal: 16, minHeight: 40, justifyContent: 'center' },
  primaryText: { color: '#0b0d12', fontWeight: '800' },
  sug: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.panel, borderRadius: 10, padding: 10 },
  score: { width: 40, alignItems: 'center' },
  scoreText: { fontSize: 18, fontWeight: '900', fontVariant: ['tabular-nums'] },
  title: { color: colors.text, fontSize: 14, fontWeight: '700' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  small: { minHeight: 32, paddingHorizontal: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.panelHi, justifyContent: 'center', alignItems: 'center' },
  smallText: { color: colors.text, fontSize: 12, fontWeight: '700' },
  bubble: { maxWidth: '88%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  bot: { alignSelf: 'flex-start', backgroundColor: colors.panel, borderTopLeftRadius: 4 },
  me: { alignSelf: 'flex-end', backgroundColor: `${colors.ai}33`, borderTopRightRadius: 4 },
  done: { color: colors.play, fontSize: 12, fontWeight: '700' },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: { flex: 1, minHeight: 44, borderRadius: 22, paddingHorizontal: 16, backgroundColor: colors.panel, color: colors.text, fontSize: 15, borderWidth: 1, borderColor: colors.panelHi },
  round: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  roundText: { color: colors.text, fontSize: 18 },
  bigScore: { flexDirection: 'row', alignItems: 'baseline' },
  bigScoreText: { fontSize: 44, fontWeight: '900', fontVariant: ['tabular-nums'] },
  curve: { height: 70, flexDirection: 'row', alignItems: 'flex-end', gap: 3, backgroundColor: colors.panel, borderRadius: 8, padding: 6 },
  curveBar: { flex: 1, backgroundColor: colors.ai, borderRadius: 2, maxWidth: 24 },
  trRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  trScore: { width: 30, fontWeight: '900', fontVariant: ['tabular-nums'] },
});
