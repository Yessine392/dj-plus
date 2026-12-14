import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AiAction } from '../../ai/actions';
import type { CoachTip } from '../../ai/coach';
import type { Suggestion } from '../../ai/suggest';
import type { TransitionPlan } from '../../ai/transition';
import type { T } from '../../i18n';
import type { StringKey } from '../../i18n/strings';
import { colors } from '../theme';

/** Short text for a suggestion's reasons. */
export function reasonText(t: T, s: Suggestion): string {
  return s.reasons
    .slice(0, 3)
    .map((r) => {
      if (r === 'keyShift') return t('ai.r.keyShift', { n: s.keyShift > 0 ? `+${s.keyShift}` : s.keyShift });
      if ((r === 'closeTempo' || r === 'farTempo') && s.tempoPct !== null) return `${t(`ai.r.${r}`)} (${s.tempoPct > 0 ? '+' : ''}${s.tempoPct} %)`;
      return t(`ai.r.${r}` as StringKey);
    })
    .join(' · ');
}

/** "Bass swap · 32 beats · KEY +1 on B · from the outro" */
export function planText(t: T, plan: TransitionPlan, to: 'A' | 'B'): string {
  const parts = [t(`ai.plan.${plan.style}`), t('ai.plan.beats', { n: plan.beats })];
  if (plan.keyShift) parts.push(t('ai.plan.key', { n: plan.keyShift > 0 ? `+${plan.keyShift}` : plan.keyShift, deck: to }));
  if (plan.notes.includes('outro')) parts.push(t('ai.plan.outro'));
  const why = plan.notes.find((n) => n !== 'outro' && n !== 'keyShift');
  if (why) parts.push(t(`ai.plan.why.${why}` as StringKey));
  return parts.join(' · ');
}

export function tipText(t: T, tip: CoachTip): { text: string; action: string | null } {
  const p = tip.params ?? {};
  if (tip.id === 'keyClash' && !tip.action) return { text: t('ai.tip.keyClashShort'), action: null };
  return {
    text: t(`ai.tip.${tip.id}` as StringKey, p),
    action: tip.action ? t(`ai.tip.${tip.id}.do` as StringKey, p) : null,
  };
}

export function actionText(t: T, a: AiAction, titleOf: (id: string) => string): string {
  switch (a.type) {
    case 'load':
      return t('ai.act.load', { title: titleOf(a.trackId) });
    case 'queue':
      return t('ai.act.queue', { title: titleOf(a.trackId) });
    case 'autoDj':
      return t(a.on ? 'ai.act.autoOn' : 'ai.act.autoOff');
    case 'energyMode':
      return t('ai.act.mode', { mode: t(`ai.mode.${a.mode}`) });
    case 'keyShift':
      return t('ai.act.keyShift', { n: a.semitones > 0 ? `+${a.semitones}` : a.semitones });
    default:
      return t(`ai.act.${a.type}`);
  }
}

/** Energy 1..10 as a small bar. */
export function EnergyMeter({ value, label }: { value?: number; label: string }) {
  if (value === undefined) return null;
  const hue = value >= 7.5 ? colors.danger : value >= 5 ? colors.cue : colors.play;
  return (
    <View style={styles.energy} accessibilityLabel={label}>
      <View style={styles.energyTrack}>
        <View style={[styles.energyFill, { width: `${Math.max(8, value * 10)}%`, backgroundColor: hue }]} />
      </View>
      <Text style={styles.energyText}>{value.toFixed(1)}</Text>
    </View>
  );
}

export function Chip({ label, on, onPress, color = colors.ai }: { label: string; on?: boolean; onPress: () => void; color?: string }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, { borderColor: on ? color : colors.panelHi }, on && { backgroundColor: `${color}33` }]}
      accessibilityRole="button"
      accessibilityState={{ selected: !!on }}
    >
      <Text style={[styles.chipText, on && { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  energy: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  energyTrack: { width: 34, height: 5, borderRadius: 3, backgroundColor: colors.panelHi, overflow: 'hidden' },
  energyFill: { height: 5, borderRadius: 3 },
  energyText: { color: colors.dim, fontSize: 11, fontVariant: ['tabular-nums'] },
  chip: { minHeight: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: 1, justifyContent: 'center' },
  chipText: { color: colors.text, fontSize: 13, fontWeight: '700' },
});
