/** Formats the set history as a shareable tracklist (pure, tested in Node). */
export interface TracklistEntry {
  title: string;
  artist?: string;
  bpm: number;
  key: string | null;
  at: number;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

export function formatTracklist(entries: TracklistEntry[], opts: { withDetails?: boolean; title?: string } = {}): string {
  if (!entries.length) return '';
  const start = entries[0].at;
  const lines = entries.map((e, i) => {
    const name = e.artist ? `${e.artist} - ${e.title}` : e.title;
    const details = opts.withDetails ? `  [${e.bpm ? e.bpm.toFixed(0) : '?'} BPM${e.key ? ` · ${e.key}` : ''}]` : '';
    return `${String(i + 1).padStart(2, '0')}. ${clock(e.at - start)}  ${name}${details}`;
  });
  return [opts.title ?? 'Tracklist — DJ +', '', ...lines].join('\n');
}
