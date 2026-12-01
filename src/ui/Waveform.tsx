import { memo, useMemo, useState } from 'react';
import { Pressable, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { colors } from './theme';

interface Props {
  peaks: Float32Array;
  /** 0..1 */
  progress: number;
  /** 0..1 */
  cue: number;
  color: string;
  height?: number;
  onSeek?: (fraction: number) => void;
}

const Bars = memo(function Bars({ peaks, width, height, color }: { peaks: Float32Array; width: number; height: number; color: string }) {
  const d = useMemo(() => {
    if (!peaks.length || !width) return '';
    const mid = height / 2;
    const step = width / peaks.length;
    let p = '';
    for (let i = 0; i < peaks.length; i++) {
      const h = Math.max(0.5, peaks[i] * mid);
      const x = (i * step).toFixed(1);
      p += `M${x} ${(mid - h).toFixed(1)}V${(mid + h).toFixed(1)}`;
    }
    return p;
  }, [peaks, width, height]);
  return <Path d={d} stroke={color} strokeWidth={Math.max(1, width / peaks.length - 0.3)} />;
});

/** Overview waveform with playhead and cue marker. Tap to seek. */
export function Waveform({ peaks, progress, cue, color, height = 64, onSeek }: Props) {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);
  return (
    <Pressable
      onLayout={onLayout}
      onPress={(e) => width && onSeek?.(e.nativeEvent.locationX / width)}
      style={{ height, backgroundColor: colors.panelHi, borderRadius: 6, overflow: 'hidden' }}
    >
      {width > 0 && (
        <Svg width={width} height={height}>
          <Bars peaks={peaks} width={width} height={height} color={color} />
          <Rect x={0} y={0} width={progress * width} height={height} fill="#000" opacity={0.45} />
          <Rect x={cue * width - 1} y={0} width={2} height={height} fill={colors.cue} />
          <Rect x={progress * width - 1} y={0} width={2} height={height} fill="#fff" />
        </Svg>
      )}
      {width === 0 && <View />}
    </Pressable>
  );
}
