/**
 * Builds small test tracks in memory: a 16-bit mono WAV with a kick on every
 * beat, a hi-hat off-beat and a sustained chord, so the BPM and key analysis
 * have something to find. No audio files need to live in the repository.
 */
export function makeTrack({ bpm = 120, seconds = 24, sampleRate = 22050, rootHz = 220 } = {}): Buffer {
  const n = Math.floor(seconds * sampleRate);
  const pcm = new Int16Array(n);
  const beat = (60 / bpm) * sampleRate;
  // A minor triad (A, C, E) keeps the key detector happy.
  const chord = [rootHz, rootHz * 1.189, rootHz * 1.498];
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const inBeat = i % beat;
    const k = inBeat / sampleRate;
    const kick = k < 0.15 ? Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-k * 30)) * k) * Math.exp(-k * 25) : 0;
    const off = (i + beat / 2) % beat;
    const hat = off < 0.03 * sampleRate ? (Math.random() * 2 - 1) * Math.exp(-(off / sampleRate) * 120) * 0.3 : 0;
    let pad = 0;
    for (const f of chord) pad += Math.sin(2 * Math.PI * f * t) * 0.08;
    pcm[i] = Math.max(-1, Math.min(1, kick * 0.8 + hat + pad)) * 32767;
  }
  const data = Buffer.from(pcm.buffer);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
