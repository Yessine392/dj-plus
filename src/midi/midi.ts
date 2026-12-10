import { Platform } from 'react-native';
import { create } from 'zustand';
import { EQ_MAX_DB, EQ_MIN_DB, type DeckId } from '../audio/Deck';
import { engine } from '../audio/engine';
import type { StemName } from '../audio/stems';
import { useApp } from '../store';
import { assign, midiKey, MIDI_ACTIONS, parseMidi, type MidiMap, type ParsedMidi } from './mapping';

const STORE_KEY = 'djplus.midi.v1';

interface MidiState {
  supported: boolean;
  /** Access granted and listening. */
  enabled: boolean;
  error: string | null;
  inputs: string[];
  map: MidiMap;
  /** Action waiting for a control to be touched. */
  learning: string | null;
  last: string | null;
  open: boolean;
  setOpen: (o: boolean) => void;
  enable: () => Promise<void>;
  learn: (action: string | null) => void;
  clear: (action?: string) => void;
}

const loadMap = (): MidiMap => {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(STORE_KEY) ?? '{}') as MidiMap;
  } catch {
    return {};
  }
};
const saveMap = (m: MidiMap) => {
  try {
    globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(m));
  } catch {
    // ignore
  }
};

type Nav = { requestMIDIAccess?: (o?: { sysex?: boolean }) => Promise<MIDIAccess> };

export const useMidi = create<MidiState>((set, get) => ({
  supported: Platform.OS === 'web' && typeof navigator !== 'undefined' && typeof (navigator as Nav).requestMIDIAccess === 'function',
  enabled: false,
  error: null,
  inputs: [],
  map: Platform.OS === 'web' ? loadMap() : {},
  learning: null,
  last: null,
  open: false,
  setOpen: (open) => set({ open, learning: null }),
  enable: async () => {
    if (get().enabled || !get().supported) return;
    try {
      const access = await (navigator as Nav).requestMIDIAccess!({ sysex: false });
      const attach = () => {
        const names: string[] = [];
        access.inputs.forEach((input) => {
          names.push(input.name ?? 'Contrôleur MIDI');
          input.onmidimessage = (e) => e.data && onMessage(e.data);
        });
        set({ inputs: names });
      };
      attach();
      access.onstatechange = attach;
      set({ enabled: true, error: null });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'Accès MIDI refusé' });
    }
  },
  learn: (action) => set({ learning: action }),
  clear: (action) => {
    const map = action ? Object.fromEntries(Object.entries(get().map).filter(([, a]) => a !== action)) : {};
    saveMap(map);
    set({ map });
  },
}));

/** Last pressed state per control, so a CC button fires once per push. */
const down = new Map<string, boolean>();

function onMessage(data: Uint8Array) {
  const m = parseMidi(data);
  if (!m) return;
  const key = midiKey(m);
  const st = useMidi.getState();
  // Ignore releases while learning so the note-off doesn't count.
  if (st.learning && (m.pressed || m.kind === 'cc')) {
    const map = assign(st.map, key, st.learning);
    saveMap(map);
    useMidi.setState({ map, learning: null, last: key });
    return;
  }
  const action = st.map[key];
  if (!action) return;
  const def = MIDI_ACTIONS.find((a) => a.id === action);
  if (!def) return;
  if (def.kind === 'button') {
    const was = down.get(key) ?? false;
    down.set(key, m.pressed);
    if (m.pressed && !was) runButton(action);
  } else {
    runKnob(action, m);
  }
}

function runButton(action: string) {
  void engine.resume();
  const app = useApp.getState();
  const sampler = /^sampler(\d)$/.exec(action);
  if (sampler) {
    engine.sampler.trigger(Number(sampler[1]) - 1);
    return;
  }
  const [id, what] = action.split('.') as [DeckId, string];
  const deck = engine.deck(id);
  if (what === 'play') deck.toggle();
  else if (what === 'cue') deck.cue();
  else if (what === 'sync') deck.syncTo(engine.other(id));
  else if (what === 'loop4') deck.toggleLoop(4);
  else if (what === 'brake') deck.brake();
  else if (what === 'pfl') engine.setPfl(id, !deck.pfl);
  else if (what.startsWith('hotcue')) deck.hotCue(Number(what.slice(6)) - 1);
  else if (what === 'stems') void deck.enableStems();
  else if (what.startsWith('mute-') && deck.stemsReady) deck.toggleStemMute(what.slice(5) as StemName);
  app.touch(id);
}

/** EQ knobs: centre = 0 dB, left = kill, right = boost. */
const eqFrom = (v: number) => (v < 0.5 ? EQ_MIN_DB * (1 - 2 * v) : EQ_MAX_DB * (2 * v - 1));

function runKnob(action: string, m: ParsedMidi) {
  const v = m.value;
  const app = useApp.getState();
  if (action === 'crossfader') return app.setCrossfader(v * 2 - 1);
  if (action === 'master') return engine.setMasterVolume(v);
  if (action === 'cuemix') return engine.setCueMix(v);
  if (action === 'cuevol') return engine.setCueVolume(v);
  const [id, what] = action.split('.') as [DeckId, string];
  const deck = engine.deck(id);
  if (what === 'volume') deck.setVolume(v);
  else if (what === 'tempo') deck.setRate(1 + (v * 2 - 1) * deck.tempoRange);
  else if (what === 'high' || what === 'mid' || what === 'low') deck.setEq(what, eqFrom(v));
  else if (what === 'filter') deck.setFilter(Math.abs(v - 0.5) < 0.02 ? 0 : v * 2 - 1);
  else if (what === 'echo') deck.setEcho(v);
  else if (what === 'phaser') deck.setPhaser(v);
  app.touch(id);
}
