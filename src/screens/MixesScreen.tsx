import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type GestureResponderEvent } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { clock, formatBytes, isValidChapters } from '../recording/format';
import { canShareFiles, cueSheet, download, encodeMp3, forgetExports, shareOrDownload, tracklistText } from '../recording/export';
import { mixFileName, useMixes } from '../recording/recorder';
import { getMixBlob, storageEstimate, type MixMeta } from '../recording/store';
import { clipMimeType, renderClip, renderCover, type VisualFormat } from '../recording/visuals';
import { colors } from '../ui/theme';
import { useFrame } from '../ui/useFrame';

/** "Mes mixes": every recorded set, to listen back, export and share. */
export function MixesScreen() {
  const { mixes, supported, justSaved } = useMixes();
  const [disk, setDisk] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    void storageEstimate().then(setDisk);
  }, [mixes.length]);
  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.h1}>Mes mixes</Text>
        <Pressable onPress={() => useMixes.getState().setOpen(false)} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      {!supported ? (
        <Text style={styles.empty}>
          L'enregistrement des mixes fonctionne pour l'instant dans la version web (navigateur du téléphone ou de l'ordinateur). L'appli installée le gérera
          bientôt.
        </Text>
      ) : (
        <FlatList
          data={mixes}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ gap: 12, paddingBottom: 30 }}
          ListEmptyComponent={
            <Text style={styles.empty}>
              Appuie sur ● REC en haut pour enregistrer ton set. Il est sauvegardé ici en qualité studio (WAV), avec la tracklist horodatée, prêt à exporter en MP3
              et à partager.
            </Text>
          }
          renderItem={({ item }) => <MixCard mix={item} highlight={item.id === justSaved} />}
          ListFooterComponent={
            disk ? (
              <Text style={styles.disk}>
                Stockage utilisé : {formatBytes(disk.usage)} sur {formatBytes(disk.quota)} disponibles
              </Text>
            ) : undefined
          }
        />
      )}
    </View>
  );
}

// ---------- preview player (one at a time) ----------
let player: { id: string; audio: HTMLAudioElement; url: string } | null = null;

async function playerFor(mix: MixMeta): Promise<HTMLAudioElement | null> {
  if (player?.id === mix.id) return player.audio;
  stopPlayer();
  const blob = await getMixBlob(mix.id);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  player = { id: mix.id, audio, url };
  return audio;
}

export function stopPlayer() {
  if (!player) return;
  player.audio.pause();
  URL.revokeObjectURL(player.url);
  player = null;
}

type Busy = { label: string; progress: number | null; abort?: AbortController } | null;

function MixCard({ mix, highlight }: { mix: MixMeta; highlight: boolean }) {
  const [busy, setBusy] = useState<Busy>(null);
  const [note, setNote] = useState<string | null>(highlight ? 'Mix enregistré ✓' : null);
  const [showTracks, setShowTracks] = useState(highlight);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(mix.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [more, setMore] = useState(false);
  const [, force] = useState(0);
  const playing = player?.id === mix.id && !player.audio.paused;
  useFrame(playing, 10);
  const pos = player?.id === mix.id ? player.audio.currentTime : 0;
  const waveW = useRef(300);

  useEffect(() => () => (player?.id === mix.id ? stopPlayer() : undefined), [mix.id]);

  const toggle = async () => {
    const a = await playerFor(mix);
    if (!a) return setNote('Fichier introuvable.');
    if (a.paused) await a.play();
    else a.pause();
    a.onended = () => force((x) => x + 1);
    force((x) => x + 1);
  };

  const seek = async (sec: number) => {
    const a = await playerFor(mix);
    if (!a) return;
    a.currentTime = Math.max(0, Math.min(mix.duration - 0.1, sec));
    if (a.paused) await a.play();
    force((x) => x + 1);
  };

  const job = async (label: string, fn: (p: (k: number) => void, signal: AbortSignal) => Promise<string | void>) => {
    if (busy) return;
    const abort = new AbortController();
    setBusy({ label, progress: null, abort });
    setNote(null);
    try {
      const msg = await fn((k) => setBusy((b) => (b ? { ...b, progress: k } : b)), abort.signal);
      if (msg) setNote(msg);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setNote(`Échec : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const wav = async () => {
    const b = await getMixBlob(mix.id);
    if (!b) throw new Error('fichier introuvable');
    return b;
  };

  const shareMsg = (how: string) => (how === 'shared' ? 'Partagé ✓' : how === 'downloaded' ? 'Téléchargé ✓' : undefined);

  const exportWav = () => job('WAV', async () => download(await wav(), mixFileName(mix, 'wav')));
  const exportMp3 = () => job('MP3 320 kbps', async (p) => download(await encodeMp3(mix, await wav(), p), mixFileName(mix, 'mp3')));
  const share = () =>
    job('Préparation du MP3', async (p) => {
      const mp3 = await encodeMp3(mix, await wav(), p);
      return shareMsg(await shareOrDownload(mp3, mixFileName(mix, 'mp3'), tracklistText(mix), mix.name));
    });
  const copyTracklist = () =>
    job('Tracklist', async () => {
      const text = tracklistText(mix);
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        download(new Blob([text], { type: 'text/plain;charset=utf-8' }), mixFileName(mix, 'txt'));
        return 'Tracklist téléchargée ✓';
      }
      return isValidChapters(mix.tracks)
        ? 'Tracklist copiée ✓ Colle-la dans la description YouTube : elle devient des chapitres.'
        : 'Tracklist copiée ✓ (prête pour SoundCloud, Mixcloud, YouTube).';
    });
  const exportCue = () => job('CUE', async () => download(cueSheet(mix), mixFileName(mix, 'cue')));
  const cover = (format: VisualFormat) =>
    job('Visuel', async () => {
      const png = await renderCover(mix, format);
      return shareMsg(await shareOrDownload(png, mixFileName(mix, 'png').replace(/\.png$/, `-${format}.png`), mix.name, mix.name));
    });
  const clip = () =>
    job('Clip vidéo 30 s', async (p, signal) => {
      // From the preview position, or the most energetic part of the mix.
      const from = pos > 0 ? pos : loudestStart(mix, 30);
      const { blob, ext } = await renderClip(mix, await wav(), from, 30, p, signal);
      return shareMsg(await shareOrDownload(blob, mixFileName(mix, ext).replace(/\.\w+$/, `-clip.${ext}`), mix.name, mix.name));
    });

  const onWave = (e: GestureResponderEvent) => {
    const x = e.nativeEvent.locationX;
    void seek((x / waveW.current) * mix.duration);
  };

  const peaks = mix.peaks;
  const max = Math.max(0.05, ...peaks);
  const k = mix.duration ? pos / mix.duration : 0;

  return (
    <View style={[styles.card, highlight && { borderColor: colors.play }]}>
      <View style={styles.head}>
        <Pressable style={[styles.play, playing && { backgroundColor: colors.play }]} onPress={toggle}>
          <Text style={[styles.playText, playing && { color: '#000' }]}>{playing ? '❚❚' : '▶'}</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          {editing ? (
            <TextInput
              style={styles.input}
              value={name}
              autoFocus
              onChangeText={setName}
              onBlur={() => {
                setEditing(false);
                void useMixes.getState().rename(mix.id, name);
              }}
              onSubmitEditing={() => {
                setEditing(false);
                void useMixes.getState().rename(mix.id, name);
              }}
            />
          ) : (
            <Pressable onPress={() => setEditing(true)}>
              <Text style={styles.name} numberOfLines={2}>
                {mix.name} <Text style={styles.edit}>✎</Text>
              </Text>
            </Pressable>
          )}
          <Text style={styles.sub}>
            {clock(mix.duration)} · {mix.tracks.length} morceau{mix.tracks.length > 1 ? 'x' : ''} · WAV {formatBytes(mix.bytes)}
            {player?.id === mix.id ? `  ·  ▸ ${clock(pos)}` : ''}
          </Text>
        </View>
      </View>

      <Pressable
        onPress={onWave}
        onLayout={(e) => (waveW.current = e.nativeEvent.layout.width)}
        style={styles.wave}
        accessibilityLabel="Forme d'onde du mix : touche pour écouter à cet endroit"
      >
        <Svg width="100%" height={48} viewBox={`0 0 ${Math.max(1, peaks.length)} 48`} preserveAspectRatio="none">
          {peaks.map((p, i) => {
            const h = Math.max(1.5, (p / max) * 46);
            return <Rect key={i} x={i} y={(48 - h) / 2} width={0.75} height={h} fill={i / peaks.length <= k && k > 0 ? colors.deckB : colors.deckA} />;
          })}
          {mix.tracks.map((t, i) => (i === 0 ? null : <Rect key={`t${i}`} x={(t.offset / mix.duration) * peaks.length} y={0} width={0.6} height={48} fill={colors.cue} />))}
        </Svg>
      </Pressable>

      {busy ? (
        <View style={styles.busy}>
          <Text style={styles.busyText}>
            {busy.label}… {busy.progress !== null ? `${Math.round(busy.progress * 100)} %` : ''}
          </Text>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${Math.round((busy.progress ?? 0.05) * 100)}%` }]} />
          </View>
          {busy.abort && busy.label.startsWith('Clip') && (
            <Pressable onPress={() => busy.abort?.abort()}>
              <Text style={[styles.busyText, { color: colors.danger }]}>Annuler</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <>
          <View style={styles.actions}>
            <Action label={canShareFiles() ? 'Partager' : 'Partager (MP3)'} primary onPress={share} />
            <Action label="MP3" onPress={exportMp3} />
            <Action label="WAV" onPress={exportWav} />
            <Action label="Tracklist" onPress={copyTracklist} disabled={!mix.tracks.length} />
            <Action label={more ? 'Moins' : 'Réseaux…'} onPress={() => setMore(!more)} />
          </View>
          {more && (
            <View style={styles.actions}>
              <Action label="Visuel post 1:1" onPress={() => cover('square')} />
              <Action label="Visuel story 9:16" onPress={() => cover('story')} />
              {clipMimeType() && <Action label={pos > 0 ? `Clip 30 s dès ${clock(pos)}` : 'Clip vidéo 30 s'} onPress={clip} />}
              <Action label="Fichier CUE" onPress={exportCue} disabled={!mix.tracks.length} />
              {confirmDelete ? (
                <Action
                  label="Confirmer la suppression"
                  danger
                  onPress={() => {
                    if (player?.id === mix.id) stopPlayer();
                    forgetExports(mix.id);
                    void useMixes.getState().remove(mix.id);
                  }}
                />
              ) : (
                <Action label="Supprimer" danger onPress={() => setConfirmDelete(true)} />
              )}
            </View>
          )}
        </>
      )}
      {note && <Text style={styles.note}>{note}</Text>}

      {mix.tracks.length > 0 && (
        <Pressable onPress={() => setShowTracks(!showTracks)}>
          <Text style={styles.toggle}>
            {showTracks ? '▾' : '▸'} Tracklist ({mix.tracks.length})
          </Text>
        </Pressable>
      )}
      {showTracks && (
        <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled>
          {mix.tracks.map((t, i) => (
            <Pressable key={i} style={styles.track} onPress={() => void seek(t.offset)}>
              <Text style={styles.trackTime}>{clock(t.offset)}</Text>
              <Text style={styles.trackName} numberOfLines={1}>
                {t.artist ? `${t.artist} – ` : ''}
                {t.title}
              </Text>
              <Text style={styles.trackMeta}>
                {t.bpm ? t.bpm.toFixed(0) : '—'}
                {t.key ? ` · ${t.key}` : ''}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/** Start of the loudest `dur`-second stretch, from the stored peaks. */
function loudestStart(mix: MixMeta, dur: number): number {
  const n = mix.peaks.length;
  if (!n || mix.duration <= dur) return 0;
  const win = Math.max(1, Math.round((dur / mix.duration) * n));
  let sum = 0;
  let best = 0;
  let bestAt = 0;
  for (let i = 0; i < n; i++) {
    sum += mix.peaks[i];
    if (i >= win) sum -= mix.peaks[i - win];
    if (i >= win - 1 && sum > best) {
      best = sum;
      bestAt = i - win + 1;
    }
  }
  return (bestAt / n) * mix.duration;
}

function Action({ label, onPress, primary, danger, disabled }: { label: string; onPress: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={[styles.action, primary && { backgroundColor: colors.deckA }, danger && { borderColor: colors.danger }, disabled && { opacity: 0.4 }]}
    >
      <Text style={[styles.actionText, primary && { color: '#000' }, danger && { color: colors.danger }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 12, gap: 10 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h1: { color: colors.text, fontSize: 20, fontWeight: '700' },
  close: { color: colors.dim, fontSize: 22 },
  empty: { color: colors.dim, textAlign: 'center', margin: 16, lineHeight: 20 },
  disk: { color: colors.dim, fontSize: 11, textAlign: 'center', marginTop: 8 },
  card: { backgroundColor: colors.panel, borderRadius: 12, padding: 12, gap: 10, borderWidth: 1, borderColor: 'transparent' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  play: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.panelHi, alignItems: 'center', justifyContent: 'center' },
  playText: { color: colors.text, fontSize: 16, fontWeight: '800' },
  name: { color: colors.text, fontSize: 16, fontWeight: '700' },
  edit: { color: colors.dim, fontSize: 13 },
  input: { color: colors.text, fontSize: 16, fontWeight: '700', borderBottomWidth: 1, borderColor: colors.deckA, paddingVertical: 2 },
  sub: { color: colors.dim, fontSize: 12, marginTop: 2, fontVariant: ['tabular-nums'] },
  wave: { height: 48, borderRadius: 6, overflow: 'hidden', backgroundColor: '#0006' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  action: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 8, backgroundColor: colors.panelHi, borderWidth: 1, borderColor: 'transparent' },
  actionText: { color: colors.text, fontWeight: '700', fontSize: 13 },
  busy: { gap: 6 },
  busyText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.panelHi, overflow: 'hidden' },
  barFill: { height: 6, backgroundColor: colors.deckA },
  note: { color: colors.play, fontSize: 12 },
  toggle: { color: colors.dim, fontWeight: '700', fontSize: 13 },
  track: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.panelHi },
  trackTime: { color: colors.deckA, fontVariant: ['tabular-nums'], width: 56, fontSize: 12, fontWeight: '700' },
  trackName: { color: colors.text, flex: 1, fontSize: 14 },
  trackMeta: { color: colors.dim, fontSize: 11 },
});
