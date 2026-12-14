import { Pressable, StyleSheet, Text, View } from 'react-native';
import { currentPlan, currentSuggestions, currentTips, deckUsed, liveDeck, loadOnDeck, otherDeck, runTipAction, startPlannedTransition, tipKey, useCompanion } from '../../ai/companion';
import { engine } from '../../audio/engine';
import { useT } from '../../i18n';
import { useApp } from '../../store';
import { HelpZone } from '../Help';
import { KeyBadge } from '../KeyBadge';
import { colors, deckColor } from '../theme';
import { useFrame } from '../useFrame';
import { EnergyMeter, planText, reasonText, tipText } from './parts';

/**
 * One line under the crossfader where the companion speaks during the set:
 * a live tip with its one-tap fix, the planned transition, or the best next track.
 */
export function CompanionBar() {
  const t = useT();
  const library = useApp((s) => s.library);
  const autoDj = useApp((s) => s.autoDj);
  useApp((s) => s.decks.A.version + s.decks.B.version + Object.keys(s.analysis).length + s.history.length);
  useCompanion((s) => s.mode + Object.keys(s.dismissed).length);
  useFrame(true, 2);

  const open = () => useCompanion.getState().setOpen(true, 'next');
  const tips = currentTips();
  const tip = tips[0];
  let body: React.ReactNode = null;

  if (tip) {
    const { text, action } = tipText(t, tip);
    body = (
      <>
        <Text style={[styles.text, tip.level === 'warn' && { color: colors.cue }]} numberOfLines={2}>
          {text}
        </Text>
        {action && tip.action && (
          <Pressable style={styles.btn} onPress={() => void runTipAction(tip.action!)} accessibilityRole="button">
            <Text style={styles.btnText}>{action}</Text>
          </Pressable>
        )}
        <Pressable onPress={() => useCompanion.getState().dismiss(tipKey(tip))} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('ai.tip.dismiss')}>
          <Text style={styles.x}>✕</Text>
        </Pressable>
      </>
    );
  } else if (!autoDj) {
    const live = liveDeck();
    const idle = otherDeck(live);
    const plan = engine.deck(live).isPlaying && engine.deck(idle).track && !engine.deck(idle).isPlaying && !deckUsed(idle) ? currentPlan() : null;
    if (plan) {
      body = (
        <>
          <Text style={styles.text} numberOfLines={2}>
            <Text style={styles.label}>{t('ai.plan.title')} → {plan.to} · </Text>
            {planText(t, plan.plan, plan.to)}
          </Text>
          <Pressable style={styles.btn} onPress={() => void startPlannedTransition()} accessibilityRole="button">
            <Text style={styles.btnText}>{t('ai.plan.go')}</Text>
          </Pressable>
        </>
      );
    } else if (library.length) {
      const { deck, list } = currentSuggestions(1);
      const s = list[0];
      const track = s && library.find((x) => x.id === s.id);
      const a = s ? useApp.getState().analysis[s.id] : undefined;
      if (s && track && (engine.deck(live).isPlaying || !engine.deck(deck).track)) {
        body = (
          <>
            <Pressable style={{ flex: 1, gap: 2 }} onPress={open} accessibilityRole="button" accessibilityLabel={`${t('ai.next.upNext', { deck })} ${track.title}`}>
              <Text style={styles.text} numberOfLines={1}>
                <Text style={[styles.label, { color: deckColor(deck) }]}>{t('ai.next.upNext', { deck })} · </Text>
                {track.title}
                {track.artist ? <Text style={{ color: colors.dim }}> — {track.artist}</Text> : null}
              </Text>
              <View style={styles.meta}>
                <KeyBadge code={a?.key ?? null} against={engine.deck(live).currentKey} showName={false} size="sm" />
                {!!a?.bpm && <Text style={styles.bpm}>{a.bpm.toFixed(0)} BPM</Text>}
                <EnergyMeter value={a?.energy} label={t('ai.energy', { n: a?.energy ?? 0 })} />
                <Text style={styles.dim} numberOfLines={1}>
                  {reasonText(t, s)}
                </Text>
              </View>
            </Pressable>
            <Pressable style={styles.btn} onPress={() => void loadOnDeck(deck, s.id, s.keyShift)} accessibilityRole="button">
              <Text style={styles.btnText}>{t('ai.load', { deck })}</Text>
            </Pressable>
          </>
        );
      }
    }
  }
  if (!body) return null;
  return (
    <HelpZone id="ai" style={styles.bar}>
      <Pressable onPress={open} hitSlop={6} accessibilityRole="button" accessibilityLabel={t('ai.open')}>
        <Text style={styles.spark}>✦</Text>
      </Pressable>
      {body}
    </HelpZone>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: `${colors.ai}66`, backgroundColor: `${colors.ai}12` },
  spark: { color: colors.ai, fontSize: 18, fontWeight: '900' },
  text: { color: colors.text, fontSize: 13, flex: 1 },
  label: { color: colors.ai, fontWeight: '800' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'nowrap', overflow: 'hidden' },
  dim: { color: colors.dim, fontSize: 11, flexShrink: 1 },
  bpm: { color: colors.dim, fontSize: 11, flexShrink: 0 },
  btn: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', borderRadius: 18, backgroundColor: colors.ai },
  btnText: { color: '#0b0d12', fontWeight: '800', fontSize: 12 },
  x: { color: colors.dim, fontSize: 14, paddingHorizontal: 2 },
});
