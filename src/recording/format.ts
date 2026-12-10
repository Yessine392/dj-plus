/**
 * Pure helpers for recorded mixes: WAV encoding, timestamped tracklists (text,
 * YouTube/Mixcloud chapters, CUE sheet), peaks and file names. Tested in Node.
 */

/** One track of a recorded mix, positioned from the start of the recording. */
export interface MixTrack {
  title: string;
  artist?: string;
  bpm: number;
  key: string | null;
  /** seconds from the start of the recording. */
  offset: number;
}

/** A set-history line (epoch ms). Same shape as the store's HistoryEntry. */
export interface PlayedTrack {
  id: string;
  title: string;
  artist?: string;
  bpm: number;
  key: string | null;
  at: number;
}

/**
 * Tracks heard in a recording: those already audible when it started (at 0:00) then
 * every track started while it ran. Consecutive repeats of the same track are merged.
 */
export function mixTracklist(history: PlayedTrack[], startedAt: number, endedAt: number, audibleAtStart: PlayedTrack[] = []): MixTrack[] {
  const out: (MixTrack & { id: string })[] = [];
  const push = (t: PlayedTrack, offset: number) => {
    if (out.some((o) => o.id === t.id && Math.abs(o.offset - offset) < 1)) return;
    out.push({ id: t.id, title: t.title, artist: t.artist, bpm: t.bpm, key: t.key, offset });
  };
  for (const t of audibleAtStart) push(t, 0);
  for (const t of history) {
    if (t.at < startedAt || t.at > endedAt) continue;
    push(t, Math.max(0, (t.at - startedAt) / 1000));
  }
  out.sort((a, b) => a.offset - b.offset);
  return out.map(({ id: _id, ...rest }) => rest);
}

/** 0:00 / 12:05 / 1:02:09 */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const trackName = (t: { title: string; artist?: string }) => (t.artist ? `${t.artist} - ${t.title}` : t.title);

/**
 * Plain tracklist, one "0:00 Artist - Title" per line: pasted as-is into a YouTube
 * description it becomes chapters, and Mixcloud / SoundCloud read it fine too.
 */
export function formatMixTracklist(tracks: MixTrack[], opts: { title?: string; withDetails?: boolean } = {}): string {
  const lines = tracks.map((t) => {
    const details = opts.withDetails ? `  [${t.bpm ? t.bpm.toFixed(0) : '?'} BPM${t.key ? ` · ${t.key}` : ''}]` : '';
    return `${clock(t.offset)} ${trackName(t)}${details}`;
  });
  return opts.title ? [opts.title, '', ...lines].join('\n') : lines.join('\n');
}

/** YouTube only turns timestamps into chapters if: first at 0:00, 3+ chapters, each 10 s+. */
export function isValidChapters(tracks: MixTrack[]): boolean {
  if (tracks.length < 3 || tracks[0].offset >= 1) return false;
  return tracks.every((t, i) => i === 0 || t.offset - tracks[i - 1].offset >= 10);
}

const cueEscape = (s: string) => s.replace(/"/g, "'");

/** INDEX position in CUE "mm:ss:ff" (75 frames per second; minutes may exceed 99). */
export function cueTime(sec: number): string {
  const frames = Math.max(0, Math.round(sec * 75));
  const m = Math.floor(frames / (75 * 60));
  const s = Math.floor(frames / 75) % 60;
  const f = frames % 75;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
}

/** CUE sheet: lets players and DJ software jump between tracks of the mix file. */
export function formatCue(tracks: MixTrack[], opts: { title: string; performer?: string; file: string }): string {
  const performer = cueEscape(opts.performer ?? 'DJ +');
  const lines = [`PERFORMER "${performer}"`, `TITLE "${cueEscape(opts.title)}"`, `FILE "${cueEscape(opts.file)}" WAVE`];
  tracks.forEach((t, i) => {
    lines.push(`  TRACK ${String(i + 1).padStart(2, '0')} AUDIO`);
    lines.push(`    TITLE "${cueEscape(t.title)}"`);
    if (t.artist) lines.push(`    PERFORMER "${cueEscape(t.artist)}"`);
    lines.push(`    INDEX 01 ${cueTime(t.offset)}`);
  });
  return lines.join('\r\n') + '\r\n';
}

/** Track playing at a position of the mix (for the video clip caption). */
export function trackAt(tracks: MixTrack[], sec: number): MixTrack | null {
  let cur: MixTrack | null = null;
  for (const t of tracks) if (t.offset <= sec + 0.01) cur = t;
  return cur;
}

/** "Mix du 9 déc. 2026" → "mix-du-9-dec-2026" (safe on every OS). */
export function fileSlug(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || 'mix-djplus';
}

// ---------- audio ----------

/** 44-byte header of a 16-bit PCM WAV file. */
export function wavHeader(sampleRate: number, channels: number, dataBytes: number): Uint8Array {
  const buf = new ArrayBuffer(44);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  const blockAlign = channels * 2;
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  return new Uint8Array(buf);
}

/** Interleaves float channels into 16-bit PCM, with a soft clip instead of harsh wrap/clamp. */
export function toInt16Interleaved(left: Float32Array, right: Float32Array): Int16Array {
  const n = left.length;
  const out = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[2 * i] = f2i(left[i]);
    out[2 * i + 1] = f2i(right[i]);
  }
  return out;
}

function f2i(x: number): number {
  // Linear up to 0.9, then a smooth knee that never exceeds full scale.
  const a = Math.abs(x);
  const y = a <= 0.9 ? a : 0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1);
  return Math.round((x < 0 ? -y : y) * 32767);
}

/** Splits interleaved 16-bit stereo into two channels (for the MP3 encoder). */
export function deinterleave(pcm: Int16Array): { left: Int16Array; right: Int16Array } {
  const n = pcm.length >> 1;
  const left = new Int16Array(n);
  const right = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = pcm[2 * i];
    right[i] = pcm[2 * i + 1];
  }
  return { left, right };
}

/**
 * Accumulates a fixed number of peak values (0..1) over a recording of unknown length:
 * each bucket covers `per` frames and the buckets are merged pairwise when full.
 */
export class PeakAccumulator {
  private peaks: number[] = [];
  private per = 1024;
  private acc = 0;
  private count = 0;
  private readonly max: number;
  constructor(max = 800) {
    this.max = max;
  }

  push(pcm: Int16Array) {
    for (let i = 0; i < pcm.length; i += 2) {
      const a = Math.max(Math.abs(pcm[i]), Math.abs(pcm[i + 1] ?? 0));
      if (a > this.acc) this.acc = a;
      if (++this.count >= this.per) this.flush();
    }
  }

  private flush() {
    this.peaks.push(this.acc / 32767);
    this.acc = 0;
    this.count = 0;
    if (this.peaks.length >= this.max) {
      const merged: number[] = [];
      for (let i = 0; i < this.peaks.length; i += 2) merged.push(Math.max(this.peaks[i], this.peaks[i + 1] ?? 0));
      this.peaks = merged;
      this.per *= 2;
    }
  }

  result(): number[] {
    const out = [...this.peaks];
    if (this.count) out.push(this.acc / 32767);
    return out.map((p) => Math.round(p * 1000) / 1000);
  }
}

/** Human size: 12,3 Mo */
export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} Ko`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
  return `${(n / 1024 ** 3).toFixed(2).replace('.', ',')} Go`;
}

/** Byte range of a PCM WAV for [from, from+dur) seconds, aligned on frames. */
export function wavSliceRange(sampleRate: number, channels: number, totalDataBytes: number, from: number, dur: number) {
  const block = channels * 2;
  const start = Math.min(totalDataBytes, Math.max(0, Math.floor(from * sampleRate)) * block);
  const end = Math.min(totalDataBytes, start + Math.floor(dur * sampleRate) * block);
  return { start: 44 + start, end: 44 + end, bytes: end - start };
}
