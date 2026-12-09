import { memo, useMemo, useState } from 'react';
import { Pressable, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import type { Bands } from '../audio/analysis';
import { bandColors, colors } from './theme';

interface Props {
  peaks: Float32Array;
  bands?: Bands | null;
  /** 0..1 */
  progress: number;
  /** 0..1 */
  cue: number;
  hotCues?: (number | null)[];
  hotCueColors?: string[];
  loop?: { start: number; end: number } | null;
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
export function Waveform({ peaks, bands, progress, cue, hotCues = [], hotCueColors = [], loop, color, height = 64, onSeek }: Props) {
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
          {bands ? (
            <>
              <Bars peaks={bands.low} width={width} height={height} color={color} />
              <Bars peaks={bands.mid} width={width} height={height} color={bandColors.mid} />
              <Bars peaks={bands.high} width={width} height={height} color={bandColors.high} />
            </>
          ) : (
            <Bars peaks={peaks} width={width} height={height} color={color} />
          )}
          <Rect x={0} y={0} width={progress * width} height={height} fill="#000" opacity={0.45} />
          {loop && <Rect x={loop.start * width} y={0} width={Math.max(2, (loop.end - loop.start) * width)} height={height} fill="#4ade80" opacity={0.25} />}
          <Rect x={cue * width - 1} y={0} width={2} height={height} fill={colors.cue} />
          {hotCues.map((h, i) =>
            h === null ? null : <Rect key={i} x={h * width - 1} y={0} width={3} height={10} fill={hotCueColors[i] ?? '#fff'} />,
          )}
          <Rect x={progress * width - 1} y={0} width={2} height={height} fill="#fff" />
        </Svg>
      )}
      {width === 0 && <View />}
    </Pressable>
  );
}
