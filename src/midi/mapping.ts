/**
 * MIDI controller mapping (pure part, tested in Node): which message drives which action.
 * Works with any controller through "learn": pick an action, then touch the control.
 */

export type ActionKind = 'button' | 'knob';

export interface MidiAction {
  id: string;
  label: string;
  kind: ActionKind;
  group: string;
}

const deckActions = (d: 'A' | 'B'): MidiAction[] => [
  { id: `${d}.play`, label: 'Lecture / pause', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.cue`, label: 'CUE', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.sync`, label: 'SYNC', kind: 'button', group: `Deck ${d}` },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `${d}.hotcue${n}`, label: `Hot cue ${n}`, kind: 'button' as const, group: `Deck ${d}` })),
  { id: `${d}.loop4`, label: 'Boucle 4 temps', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.brake`, label: 'BRAKE', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.pfl`, label: 'Casque (pré-écoute)', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.volume`, label: 'Volume', kind: 'knob', group: `Deck ${d}` },
  { id: `${d}.tempo`, label: 'Tempo', kind: 'knob', group: `Deck ${d}` },
  { id: `${d}.high`, label: 'EQ aigus', kind: 'knob', group: `Deck ${d}` },
  { id: `${d}.mid`, label: 'EQ médiums', kind: 'knob', group: `Deck ${d}` },
  { id: `${d}.low`, label: 'EQ basses', kind: 'knob', group: `Deck ${d}` },
  { id: `${d}.filter`, label: 'Filtre', kind: 'knob', group: `Deck ${d}` },
  { id: `${d}.echo`, label: 'Écho', kind: 'knob', group: `Deck ${d}` },
  { id: `${d}.phaser`, label: 'Phaser', kind: 'knob', group: `Deck ${d}` },
  { id: `${d}.stems`, label: 'Stems : séparer', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.mute-vocals`, label: 'Stems : couper la voix', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.mute-drums`, label: 'Stems : couper la batterie', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.mute-bass`, label: 'Stems : couper la basse', kind: 'button', group: `Deck ${d}` },
  { id: `${d}.mute-inst`, label: 'Stems : couper les instruments', kind: 'button', group: `Deck ${d}` },
];

export const MIDI_ACTIONS: MidiAction[] = [
  { id: 'crossfader', label: 'Crossfader', kind: 'knob', group: 'Mixer' },
  { id: 'master', label: 'Volume master', kind: 'knob', group: 'Mixer' },
  { id: 'cuemix', label: 'Casque : cue ↔ master', kind: 'knob', group: 'Mixer' },
  { id: 'cuevol', label: 'Volume casque', kind: 'knob', group: 'Mixer' },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ id: `sampler${n}`, label: `Sampler ${n}`, kind: 'button' as const, group: 'Mixer' })),
  ...deckActions('A'),
  ...deckActions('B'),
];

export type MidiKind = 'note' | 'cc';

export interface ParsedMidi {
  kind: MidiKind;
  channel: number;
  number: number;
  /** 0..1 */
  value: number;
  /** Note on (velocity > 0) or CC above half. */
  pressed: boolean;
}

/** Decodes a raw MIDI message. Returns null for anything that isn't a note or CC. */
export function parseMidi(data: ArrayLike<number>): ParsedMidi | null {
  if (data.length < 3) return null;
  const status = data[0] & 0xf0;
  const channel = data[0] & 0x0f;
  const number = data[1];
  const v = data[2];
  if (status === 0x90) return { kind: 'note', channel, number, value: v / 127, pressed: v > 0 };
  if (status === 0x80) return { kind: 'note', channel, number, value: 0, pressed: false };
  if (status === 0xb0) return { kind: 'cc', channel, number, value: v / 127, pressed: v >= 64 };
  return null;
}

export const midiKey = (m: Pick<ParsedMidi, 'kind' | 'channel' | 'number'>) => `${m.kind}:${m.channel}:${m.number}`;

/** control key -> action id */
export type MidiMap = Record<string, string>;

/** Assigns `key` to `action`, removing any previous control mapped to that action. */
export function assign(map: MidiMap, key: string, action: string): MidiMap {
  const next: MidiMap = {};
  for (const [k, a] of Object.entries(map)) if (a !== action && k !== key) next[k] = a;
  next[key] = action;
  return next;
}

export function controlFor(map: MidiMap, action: string): string | null {
  for (const [k, a] of Object.entries(map)) if (a === action) return k;
  return null;
}

/** Human readable control, e.g. "Note 36 · canal 1". */
export function describeKey(key: string): string {
  const [kind, ch, n] = key.split(':');
  return `${kind === 'note' ? 'Note' : 'CC'} ${n} · canal ${Number(ch) + 1}`;
}
