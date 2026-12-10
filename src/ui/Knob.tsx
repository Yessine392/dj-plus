import { useRef } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import { colors } from './theme';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  center?: number;
  onChange: (v: number) => void;
  color?: string;
  size?: number;
  /** Red ring at the minimum (EQ kill). */
  showKill?: boolean;
  /** Screen-reader name (defaults to the visible label). */
  a11yLabel?: string;
  /** Screen-reader value, e.g. "-6 dB" (defaults to a percentage). */
  a11yValue?: string;
}

/** Rotary knob driven by vertical drags; double tap resets to `center`. */
export function Knob({ label, value, min, max, center = 0, onChange, color = colors.text, size = 46, showKill = true, a11yLabel, a11yValue }: Props) {
  const start = useRef(value);
  const valueRef = useRef(value);
  valueRef.current = value;
  const cb = useRef(onChange);
  cb.current = onChange;
  const lastTap = useRef(0);
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const now = Date.now();
        if (now - lastTap.current < 300) cb.current(center);
        lastTap.current = now;
        start.current = valueRef.current;
      },
      onPanResponderMove: (_, g) => {
        const v = start.current + (-g.dy / 150) * (max - min);
        cb.current(Math.max(min, Math.min(max, v)));
      },
    }),
  ).current;

  const t = (value - min) / (max - min);
  const angle = (-135 + t * 270) * (Math.PI / 180);
  const r = size / 2 - 4;
  const c = size / 2;
  const killed = showKill && (value - min) / (max - min) < 0.02;
  return (
    <View
      style={styles.wrap}
      {...pan.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={a11yLabel ?? label}
      accessibilityValue={{ text: a11yValue ?? `${Math.round(t * 100)} %` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={(e) => {
        const step = (max - min) / 20;
        if (e.nativeEvent.actionName === 'increment') onChange(Math.min(max, value + step));
        else if (e.nativeEvent.actionName === 'decrement') onChange(Math.max(min, value - step));
        else onChange(center);
      }}
    >
      <Svg width={size} height={size}>
        <Circle cx={c} cy={c} r={r} fill={colors.panelHi} stroke={killed ? colors.danger : color} strokeWidth={2} />
        <Line x1={c} y1={c} x2={c + Math.sin(angle) * r} y2={c - Math.cos(angle) * r} stroke={color} strokeWidth={3} strokeLinecap="round" />
      </Svg>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', marginHorizontal: 4 },
  label: { color: colors.dim, fontSize: 11, fontWeight: '600', marginTop: 2 },
});
