import { clock, trackAt, type MixTrack } from './format';
import { wavExcerpt, type Progress } from './export';
import type { MixMeta } from './store';

/**
 * Share visuals drawn on a canvas (web): a cover image (post 1:1 or story 9:16) and a
 * short vertical video clip of the mix with a live spectrum, for Instagram / TikTok.
 */

export type VisualFormat = 'square' | 'story';
const SIZES: Record<VisualFormat, [number, number]> = { square: [1080, 1080], story: [1080, 1920] };

const C = { bg: '#0b0d12', a: '#22d3ee', b: '#f472b6', text: '#e8ecf3', dim: '#8a93a6', panel: '#151922' };
const FONT = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function background(g: CanvasRenderingContext2D, w: number, h: number) {
  g.fillStyle = C.bg;
  g.fillRect(0, 0, w, h);
  const glow = (x: number, y: number, r: number, col: string) => {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, col + '55');
    grad.addColorStop(1, col + '00');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  };
  glow(w * 0.1, h * 0.05, w * 0.8, C.a);
  glow(w * 0.95, h * 0.9, w * 0.8, C.b);
}

function logo(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  g.font = `900 ${size}px ${FONT}`;
  g.textBaseline = 'alphabetic';
  g.fillStyle = C.text;
  g.fillText('DJ ', x, y);
  const w = g.measureText('DJ ').width;
  g.fillStyle = C.b;
  g.fillText('+', x + w, y);
}

/** Cuts text to fit a width, with an ellipsis. */
function fit(g: CanvasRenderingContext2D, text: string, max: number) {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

/** Wraps a title on at most `lines` lines. */
function wrap(g: CanvasRenderingContext2D, text: string, max: number, lines: number): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (g.measureText(next).width > max && cur) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  if (out.length > lines) {
    const kept = out.slice(0, lines);
    kept[lines - 1] = fit(g, out.slice(lines - 1).join(' '), max);
    return kept;
  }
  return out;
}

function waveform(g: CanvasRenderingContext2D, peaks: number[], x: number, y: number, w: number, h: number, progress = -1) {
  const grad = g.createLinearGradient(x, 0, x + w, 0);
  grad.addColorStop(0, C.a);
  grad.addColorStop(1, C.b);
  const n = Math.max(1, peaks.length);
  const bar = w / n;
  const max = Math.max(0.05, ...peaks);
  for (let i = 0; i < n; i++) {
    const v = Math.max(0.02, (peaks[i] ?? 0) / max);
    const bh = v * h;
    g.fillStyle = progress >= 0 && i / n > progress ? '#ffffff33' : grad;
    g.fillRect(x + i * bar, y + (h - bh) / 2, Math.max(1, bar * 0.7), bh);
  }
}

const dateLine = (m: MixMeta) =>
  `${new Date(m.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })} · ${clock(m.duration)} · ${m.tracks.length} morceau${m.tracks.length > 1 ? 'x' : ''}`;

/** Cover image with title, waveform and tracklist. */
export async function renderCover(meta: MixMeta, format: VisualFormat): Promise<Blob> {
  const [w, h] = SIZES[format];
  const { c, g } = canvas(w, h);
  background(g, w, h);
  const pad = 80;
  logo(g, pad, pad + 50, 64);
  g.fillStyle = C.dim;
  g.font = `600 30px ${FONT}`;
  g.fillText('MIX', w - pad - g.measureText('MIX').width, pad + 40);

  let y = format === 'story' ? 380 : 280;
  g.fillStyle = C.text;
  g.font = `800 ${format === 'story' ? 84 : 72}px ${FONT}`;
  for (const line of wrap(g, meta.name, w - 2 * pad, 2)) {
    g.fillText(line, pad, y);
    y += format === 'story' ? 96 : 84;
  }
  g.fillStyle = C.dim;
  g.font = `500 34px ${FONT}`;
  g.fillText(dateLine(meta), pad, y);
  y += 50;

  const waveH = format === 'story' ? 260 : 180;
  waveform(g, meta.peaks, pad, y, w - 2 * pad, waveH);
  y += waveH + 70;

  const rows = Math.max(0, Math.floor((h - y - 140) / 56));
  const shown = meta.tracks.slice(0, rows);
  for (const t of shown) {
    g.font = `700 32px ${FONT}`;
    g.fillStyle = C.a;
    g.fillText(clock(t.offset), pad, y);
    g.font = `500 34px ${FONT}`;
    g.fillStyle = C.text;
    g.fillText(fit(g, t.artist ? `${t.artist} – ${t.title}` : t.title, w - 2 * pad - 150), pad + 150, y);
    y += 56;
  }
  if (meta.tracks.length > shown.length && shown.length) {
    g.fillStyle = C.dim;
    g.font = `500 30px ${FONT}`;
    g.fillText(`+ ${meta.tracks.length - shown.length} autres`, pad + 150, y);
  }
  g.fillStyle = C.dim;
  g.font = `500 28px ${FONT}`;
  g.fillText('Mixé avec DJ +', pad, h - pad + 20);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('image'))), 'image/png'));
}

/** Best container the browser can record: MP4 (Instagram/TikTok-ready) or WebM. */
export function clipMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const types = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return types.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/**
 * Records a vertical clip (1080×1920) of `dur` seconds from `from`: animated platter,
 * live spectrum, mix waveform with playhead and the track playing. Runs in real time.
 */
export async function renderClip(meta: MixMeta, wav: Blob, from: number, dur: number, onProgress?: Progress, signal?: AbortSignal): Promise<{ blob: Blob; ext: string }> {
  const mime = clipMimeType();
  if (!mime) throw new Error('Ce navigateur ne sait pas enregistrer de vidéo.');
  from = Math.max(0, Math.min(from, meta.duration - 1));
  dur = Math.min(dur, meta.duration - from);
  const [w, h] = SIZES.story;
  const { c, g } = canvas(w, h);
  const ac = new AudioContext();
  await ac.resume();
  const audio = await ac.decodeAudioData(await wavExcerpt(meta, wav, from, dur).arrayBuffer());
  const src = ac.createBufferSource();
  src.buffer = audio;
  // Short fades in and out so the clip doesn't start or stop with a click.
  const fade = ac.createGain();
  const analyser = ac.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.75;
  const dest = ac.createMediaStreamDestination();
  src.connect(fade);
  fade.connect(analyser);
  analyser.connect(dest);
  const t0 = ac.currentTime + 0.1;
  fade.gain.setValueAtTime(0, t0);
  fade.gain.linearRampToValueAtTime(1, t0 + 0.4);
  fade.gain.setValueAtTime(1, t0 + dur - 0.8);
  fade.gain.linearRampToValueAtTime(0, t0 + dur);

  const stream = new MediaStream([...c.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 192_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<void>((resolve) => (rec.onstop = () => resolve()));

  const bins = new Uint8Array(analyser.frequencyBinCount);
  const startPeak = Math.floor((from / meta.duration) * meta.peaks.length);
  const endPeak = Math.ceil(((from + dur) / meta.duration) * meta.peaks.length);
  const localPeaks = meta.peaks.slice(startPeak, Math.max(startPeak + 1, endPeak));

  const draw = () => {
    const el = Math.max(0, ac.currentTime - t0);
    const k = Math.min(1, el / dur);
    background(g, w, h);
    logo(g, 80, 150, 72);
    // Platter
    analyser.getByteFrequencyData(bins);
    const bass = bins.slice(1, 6).reduce((a, b) => a + b, 0) / 5 / 255;
    const cx = w / 2;
    const cy = 640;
    const r = 300 + bass * 24;
    g.save();
    g.translate(cx, cy);
    g.rotate(el * Math.PI * 1.1);
    g.fillStyle = '#05070b';
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();
    for (let i = 1; i < 9; i++) {
      g.strokeStyle = `rgba(255,255,255,${0.04 + (i % 2) * 0.03})`;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, r * (0.35 + i * 0.075), 0, Math.PI * 2);
      g.stroke();
    }
    const lab = g.createLinearGradient(-r * 0.3, 0, r * 0.3, 0);
    lab.addColorStop(0, C.a);
    lab.addColorStop(1, C.b);
    g.fillStyle = lab;
    g.beginPath();
    g.arc(0, 0, r * 0.3, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.fillRect(-4, -r * 0.95, 8, r * 0.35);
    g.fillStyle = C.bg;
    g.beginPath();
    g.arc(0, 0, 14, 0, Math.PI * 2);
    g.fill();
    g.restore();
    // Spectrum
    const sx = 80;
    const sw = w - 160;
    const n = 48;
    for (let i = 0; i < n; i++) {
      const v = bins[Math.floor(1 + (i / n) ** 1.6 * (bins.length - 2))] / 255;
      const bh = 8 + v * 220;
      g.fillStyle = i / n < 0.5 ? C.a : C.b;
      g.globalAlpha = 0.5 + v * 0.5;
      g.fillRect(sx + (i * sw) / n, 1240 - bh, sw / n - 6, bh);
    }
    g.globalAlpha = 1;
    // Track playing
    const cur: MixTrack | null = trackAt(meta.tracks, from + el);
    g.fillStyle = C.text;
    g.font = `800 60px ${FONT}`;
    g.fillText(fit(g, cur?.title ?? meta.name, w - 160), 80, 1360);
    g.fillStyle = C.dim;
    g.font = `500 40px ${FONT}`;
    g.fillText(fit(g, cur ? (cur.artist ?? '') : dateLine(meta), w - 160), 80, 1420);
    // Mix waveform + playhead
    waveform(g, localPeaks, 80, 1490, w - 160, 140, k);
    g.fillStyle = C.dim;
    g.font = `600 34px ${FONT}`;
    g.fillText(clock(from + el), 80, 1690);
    const end = clock(meta.duration);
    g.fillText(end, w - 80 - g.measureText(end).width, 1690);
    g.fillStyle = C.text;
    g.font = `700 40px ${FONT}`;
    g.fillText(fit(g, meta.name, w - 160), 80, 1800);
  };

  draw();
  rec.start(500);
  src.start(t0);
  await new Promise<void>((resolve) => {
    const tick = () => {
      if (signal?.aborted) return resolve();
      draw();
      onProgress?.(Math.min(1, (ac.currentTime - t0) / dur));
      if (ac.currentTime - t0 >= dur + 0.15) return resolve();
      // setTimeout rather than requestAnimationFrame: keeps going if the tab is in the background.
      setTimeout(tick, 1000 / 30);
    };
    tick();
  });
  rec.stop();
  await done;
  src.stop();
  void ac.close();
  if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
  const type = mime.split(';')[0];
  return { blob: new Blob(chunks, { type }), ext: type === 'video/mp4' ? 'mp4' : 'webm' };
}
