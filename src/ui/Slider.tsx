import { useRef } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { colors } from './theme';

interface Props {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  vertical?: boolean;
  /** Value restored on double tap. */
  resetValue?: number;
  color?: string;
  length?: number;
  thickness?: number;
  /** Vertical sliders: true puts `max` at the top. */
  invert?: boolean;
  /** Screen-reader name and value. */
  a11yLabel?: string;
  a11yValue?: string;
}

/** Touch fader used for tempo, channel volume and the crossfader. */
export function Slider({ value, min, max, onChange, vertical, resetValue, color = colors.text, length = 160, thickness = 36, invert = true, a11yLabel, a11yValue }: Props) {
  const size = useRef(length);
  const lastTap = useRef(0);
  const startVal = useRef(value);
  const valueRef = useRef(value);
  valueRef.current = value;
  const cb = useRef(onChange);
  cb.current = onChange;

  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const now = Date.now();
        if (resetValue !== undefined && now - lastTap.current < 300) cb.current(resetValue);
        lastTap.current = now;
        startVal.current = valueRef.current;
      },
      onPanResponderMove: (_, g) => {
        const delta = vertical ? (invert ? -g.dy : g.dy) : g.dx;
        cb.current(clamp(startVal.current + (delta / size.current) * (max - min)));
      },
    }),
  ).current;

  const t = (value - min) / (max - min);
  const pos = vertical && invert ? 1 - t : t;
  const onLayout = (e: LayoutChangeEvent) => {
    size.current = vertical ? e.nativeEvent.layout.height : e.nativeEvent.layout.width;
  };
  const knob = 22;
  return (
    <View
      {...pan.panHandlers}
      onLayout={onLayout}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={a11yLabel}
      accessibilityValue={{ text: a11yValue ?? `${Math.round(t * 100)} %` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={(e) => {
        const step = (max - min) / 20;
        const name = e.nativeEvent.actionName;
        if (name === 'increment') onChange(clamp(value + step));
        else if (name === 'decrement') onChange(clamp(value - step));
        else if (resetValue !== undefined) onChange(resetValue);
      }}
      style={[vertical ? { height: length, width: thickness } : { width: '100%', height: thickness }, styles.track]}
    >
      <View style={[styles.rail, vertical ? { width: 4, height: '100%' } : { height: 4, width: '100%' }]} />
      <View
        style={[
          styles.knob,
          { backgroundColor: color },
          vertical
            ? { top: `${pos * 100}%`, marginTop: -knob / 2, width: thickness - 4, height: knob }
            : { left: `${pos * 100}%`, marginLeft: -knob / 2, height: thickness - 4, width: knob },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { alignItems: 'center', justifyContent: 'center' },
  rail: { backgroundColor: colors.panelHi, borderRadius: 2, position: 'absolute' },
  knob: { position: 'absolute', borderRadius: 4, opacity: 0.95 },
});
