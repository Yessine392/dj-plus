import { useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import type { Bands } from '../audio/analysis';
import { bandColors, colors } from './theme';

interface Props {
  /** Peaks at `rate` bins per second. */
  detail: Float32Array;
  /** 3-band peaks at the same rate as `detail`; when present the waveform is drawn in colour layers. */
  bands?: Bands | null;
  rate: number;
  position: number;
  bpm: number;
  firstBeat: number;
  loop?: { start: number; end: number } | null;
  cue: number;
  color: string;
  /** Seconds shown on each side of the playhead. */
  span?: number;
  height?: number;
}

/** Scrolling close-up waveform centred on the playhead, with the beat grid (bars every 4 beats). */
export function ZoomWaveform({ detail, bands, rate, position, bpm, firstBeat, loop, cue, color, span = 4, height = 56 }: Props) {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);
  const mid = height / 2;
  const t0 = position - span;
  const pxPerSec = width / (span * 2);
  const x = (t: number) => (t - t0) * pxPerSec;

  let wave = '';
  const layer = { low: '', mid: '', high: '' };
  let grid = '';
  let bars = '';
  if (width > 0 && detail.length) {
    const cols = Math.min(400, Math.floor(width / 2));
    const step = (span * 2) / cols;
    for (let i = 0; i < cols; i++) {
      const t = t0 + i * step;
      const a = Math.floor(t * rate);
      const b = Math.max(a + 1, Math.floor((t + step) * rate));
      const px = (i * step * pxPerSec).toFixed(1);
      if (bands) {
        for (const band of ['low', 'mid', 'high'] as const) {
          const arr = bands[band];
          let pk = 0;
          for (let k = Math.max(0, a); k < Math.min(arr.length, b); k++) if (arr[k] > pk) pk = arr[k];
          if (pk <= 0.01) continue;
          const h = Math.max(0.5, pk * (mid - 2));
          layer[band] += `M${px} ${(mid - h).toFixed(1)}V${(mid + h).toFixed(1)}`;
        }
        continue;
      }
      let peak = 0;
      for (let k = Math.max(0, a); k < Math.min(detail.length, b); k++) if (detail[k] > peak) peak = detail[k];
      if (peak <= 0) continue;
      const h = Math.max(0.5, peak * (mid - 2));
      wave += `M${px} ${(mid - h).toFixed(1)}V${(mid + h).toFixed(1)}`;
    }
    if (bpm > 0) {
      const beat = 60 / bpm;
      let n = Math.ceil((t0 - firstBeat) / beat);
      for (let t = firstBeat + n * beat; t <= position + span; t += beat, n++) {
        if (t < 0) continue;
        const px = x(t).toFixed(1);
        if (((n % 4) + 4) % 4 === 0) bars += `M${px} 0V${height}`;
        else grid += `M${px} 0V6M${px} ${height - 6}V${height}`;
      }
    }
  }
  return (
    <View onLayout={onLayout} style={{ height, backgroundColor: '#07090d', borderRadius: 6, overflow: 'hidden' }}>
      {width > 0 && (
        <Svg width={width} height={height}>
          {loop && <Rect x={x(loop.start)} y={0} width={Math.max(2, (loop.end - loop.start) * pxPerSec)} height={height} fill="#4ade80" opacity={0.2} />}
          <Path d={bars} stroke="#ffffff" strokeOpacity={0.35} strokeWidth={1} />
          <Path d={grid} stroke="#ffffff" strokeOpacity={0.35} strokeWidth={1} />
          {bands ? (
            <>
              <Path d={layer.low} stroke={color} strokeWidth={Math.max(1, width / 400 - 0.4)} />
              <Path d={layer.mid} stroke={bandColors.mid} strokeOpacity={0.85} strokeWidth={Math.max(1, width / 400 - 0.4)} />
              <Path d={layer.high} stroke={bandColors.high} strokeOpacity={0.9} strokeWidth={Math.max(1, width / 400 - 0.4)} />
            </>
          ) : (
            <Path d={wave} stroke={color} strokeWidth={Math.max(1, width / 400 - 0.4)} />
          )}
          <Rect x={x(cue) - 1} y={0} width={2} height={height} fill={colors.cue} />
          <Rect x={width / 2 - 1} y={0} width={2} height={height} fill="#fff" />
        </Svg>
      )}
    </View>
  );
}
