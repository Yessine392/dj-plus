import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { engine, type CueMode, type OutputDevice } from '../audio/engine';
import { useApp } from '../store';
import { Knob } from './Knob';
import { colors } from './theme';
import { useFrame } from './useFrame';

const MODES: { id: CueMode; label: string }[] = [
  { id: 'off', label: 'Sans casque' },
  { id: 'split', label: 'Split G/D' },
  { id: 'device', label: '2ᵉ sortie' },
];

const HINT: Record<CueMode, string> = {
  off: 'Active 🎧 sur un deck pour le pré-écouter.',
  split:
    'Une seule sortie, deux signaux mono : master à gauche (vers la sono), casque à droite. Branche un câble « splitter DJ » (Y), ou mets un seul écouteur.',
  device: 'Le casque sort sur une 2ᵉ carte son / sortie (ex. interface USB, prise casque) pendant que la sono garde la sortie principale.',
};

/** Headphone (cue) section: mode, cue/master blend, volume, outputs, plus the master limiter light. */
export function HeadphonePanel() {
  const [, setV] = useState(0);
  const refresh = () => setV((x) => x + 1);
  const [outputs, setOutputs] = useState<OutputDevice[]>([]);
  useApp((s) => s.decks.A.version + s.decks.B.version);
  const anyPlaying = engine.deck('A').isPlaying || engine.deck('B').isPlaying;
  useFrame(anyPlaying, 12);
  const mode = engine.cueMode;
  const canDevice = engine.canUseOutputDevices;
  const { limiting } = engine.masterLevel();

  const reload = async () => {
    try {
      setOutputs(await engine.listOutputs());
    } catch {
      setOutputs([]);
    }
  };
  useEffect(() => {
    if (mode !== 'device') return;
    let live = true;
    engine
      .listOutputs()
      .catch(() => [] as OutputDevice[])
      .then((list) => {
        if (live) setOutputs(list);
      });
    return () => {
      live = false;
    };
  }, [mode]);

  const pick = async (id: string, which: 'cue' | 'master') => {
    if (which === 'cue') await engine.setCueDevice(id);
    else await engine.setMasterDevice(id);
    refresh();
  };

  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <Text style={styles.title}>🎧 CASQUE</Text>
        <View style={styles.modes}>
          {MODES.filter((m) => m.id !== 'device' || canDevice).map((m) => (
            <Pressable
              key={m.id}
              onPress={() => {
                void engine.resume();
                engine.setCueMode(m.id);
                refresh();
              }}
              style={[styles.chip, mode === m.id && { borderColor: colors.cue }]}
            >
              <Text style={[styles.chipText, mode === m.id && { color: colors.cue }]}>{m.label}</Text>
            </Pressable>
          ))}
        </View>
        <View style={[styles.limit, limiting && { backgroundColor: colors.danger }]}>
          <Text style={[styles.limitText, limiting && { color: '#000' }]}>LIMIT</Text>
        </View>
      </View>

      <View style={styles.row}>
        <Knob
          label="CUE ↔ MST"
          value={engine.cueMix}
          min={0}
          max={1}
          center={0.3}
          onChange={(v) => {
            engine.setCueMix(v);
            refresh();
          }}
          size={38}
          showKill={false}
          color={colors.cue}
        />
        <Knob
          label="VOL CASQUE"
          value={engine.cueVolume}
          min={0}
          max={1}
          center={0.8}
          onChange={(v) => {
            engine.setCueVolume(v);
            refresh();
          }}
          size={38}
          showKill={false}
          color={colors.cue}
        />
        <Text style={styles.hint}>
          {HINT[mode]}
          {engine.latencyMs > 0 ? `\nLatence de sortie : ${engine.latencyMs} ms · ${Math.round(engine.sampleRate / 100) / 10} kHz` : ''}
        </Text>
      </View>

      {mode === 'device' && (
        <View style={{ gap: 6 }}>
          <DeviceList label="Casque" outputs={outputs} selected={engine.cueDevice} onPick={(id) => void pick(id, 'cue')} />
          {engine.canPickMasterDevice && (
            <DeviceList label="Master" outputs={outputs} selected={engine.masterDevice} onPick={(id) => void pick(id, 'master')} />
          )}
          {outputs.every((o) => o.label.startsWith('Sortie ')) && (
            <Pressable
              style={styles.chip}
              onPress={async () => {
                try {
                  const id = await engine.unlockOutputs();
                  if (id) await engine.setCueDevice(id);
                } catch {
                  // refused: keep the anonymous list
                }
                await reload();
              }}
            >
              <Text style={styles.chipText}>Afficher le nom des sorties (le navigateur demande l’accès au micro, rien n’est enregistré)</Text>
            </Pressable>
          )}
        </View>
      )}
      {engine.routingError && <Text style={[styles.hint, { color: colors.danger }]}>⚠ {engine.routingError}</Text>}
    </View>
  );
}

function DeviceList({ label, outputs, selected, onPick }: { label: string; outputs: OutputDevice[]; selected: string; onPick: (id: string) => void }) {
  const list = [{ id: '', label: 'Par défaut' }, ...outputs.filter((o) => o.id)];
  return (
    <View style={styles.devices}>
      <Text style={styles.devLabel}>{label}</Text>
      {list.map((o) => (
        <Pressable key={o.id || 'default'} onPress={() => onPick(o.id)} style={[styles.chip, selected === o.id && { borderColor: colors.cue }]}>
          <Text style={[styles.chipText, selected === o.id && { color: colors.cue }]} numberOfLines={1}>
            {o.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: colors.panel, borderRadius: 12, padding: 10, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: colors.cue, fontWeight: '800', fontSize: 12 },
  modes: { flexDirection: 'row', gap: 4, flex: 1, flexWrap: 'wrap' },
  chip: { paddingHorizontal: 8, minHeight: 28, borderRadius: 6, borderWidth: 1, borderColor: colors.panelHi, justifyContent: 'center' },
  chipText: { color: colors.text, fontSize: 11, fontWeight: '600' },
  hint: { color: colors.dim, fontSize: 10, flex: 1 },
  limit: { paddingHorizontal: 6, height: 20, borderRadius: 4, borderWidth: 1, borderColor: colors.danger, justifyContent: 'center' },
  limitText: { color: colors.danger, fontSize: 9, fontWeight: '800' },
  devices: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' },
  devLabel: { color: colors.dim, fontSize: 10, fontWeight: '800', width: 50 },
});
