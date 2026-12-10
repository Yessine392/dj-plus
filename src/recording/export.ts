import { deinterleave, formatCue, formatMixTracklist, wavHeader, wavSliceRange } from './format';
import { mixFileName } from './recorder';
import type { MixMeta } from './store';

/** Exports of a recorded mix (web): MP3, sharing, tracklists. */

export type Progress = (k: number) => void;

const mp3Cache = new Map<string, Blob>();

/**
 * MP3 320 kbps from the stored WAV, encoded slice by slice so the page stays
 * responsive (~1-2 min for an hour of mix). The LAME encoder (LGPL) is loaded on
 * demand as a separate module.
 */
export async function encodeMp3(meta: MixMeta, wav: Blob, onProgress?: Progress, kbps = 320): Promise<Blob> {
  const cached = mp3Cache.get(meta.id);
  if (cached) return cached;
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const enc = new Mp3Encoder(2, meta.sampleRate, kbps);
  const parts: BlobPart[] = [];
  // 1152 frames per MP3 frame × 4 bytes per stereo frame × 256 frames ≈ 1.2 MB per slice.
  const SLICE = 1152 * 4 * 256;
  const total = wav.size - 44;
  for (let pos = 0; pos < total; pos += SLICE) {
    const buf = await wav.slice(44 + pos, 44 + Math.min(total, pos + SLICE)).arrayBuffer();
    const { left, right } = deinterleave(new Int16Array(buf, 0, buf.byteLength >> 1));
    const out = enc.encodeBuffer(left, right);
    if (out.length) parts.push(new Uint8Array(out));
    onProgress?.(Math.min(1, (pos + SLICE) / total));
    await new Promise((r) => setTimeout(r, 0));
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  const blob = new Blob(parts, { type: 'audio/mpeg' });
  mp3Cache.set(meta.id, blob);
  return blob;
}

export function forgetExports(id: string) {
  mp3Cache.delete(id);
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/** Uses the phone's share sheet (WhatsApp, Instagram, Drive...) when the browser allows files. */
export function canShareFiles(): boolean {
  try {
    const probe = new File([new Uint8Array(1)], 'x.mp3', { type: 'audio/mpeg' });
    return typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [probe] });
  } catch {
    return false;
  }
}

/** Shares a file through the system sheet, or downloads it. Returns how it went. */
export async function shareOrDownload(blob: Blob, name: string, text?: string, title?: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, text });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
      // Some browsers refuse big files: fall back to a download.
    }
  }
  download(blob, name);
  return 'downloaded';
}

export function tracklistText(meta: MixMeta, withDetails = false) {
  return formatMixTracklist(meta.tracks, { title: meta.name, withDetails });
}

export function cueSheet(meta: MixMeta) {
  return new Blob([formatCue(meta.tracks, { title: meta.name, file: mixFileName(meta, 'wav') })], { type: 'application/x-cue' });
}

/** A short WAV extract of the mix, read straight from the stored file. */
export function wavExcerpt(meta: MixMeta, wav: Blob, from: number, dur: number): Blob {
  const r = wavSliceRange(meta.sampleRate, 2, wav.size - 44, from, dur);
  return new Blob([wavHeader(meta.sampleRate, 2, r.bytes) as BlobPart, wav.slice(r.start, r.end)], { type: 'audio/wav' });
}
