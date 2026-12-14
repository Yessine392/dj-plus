export const colors = {
  bg: '#0b0d12',
  panel: '#151922',
  panelHi: '#1e2430',
  text: '#e8ecf3',
  dim: '#8a93a6',
  deckA: '#22d3ee',
  deckB: '#f472b6',
  cue: '#fbbf24',
  play: '#4ade80',
  danger: '#f87171',
  /** AI companion accent. */
  ai: '#a78bfa',
};
export const deckColor = (id: 'A' | 'B') => (id === 'A' ? colors.deckA : colors.deckB);

/** Colours for harmonic compatibility (Camelot wheel). */
export const harmonyColors = {
  perfect: '#4ade80',
  compatible: '#4ade80',
  energy: '#fbbf24',
  clash: '#f87171',
} as const;

/** 3-band waveform palette: lows in the deck colour, mids amber, highs white. */
export const bandColors = { mid: '#fbbf24', high: '#f8fafc' } as const;
