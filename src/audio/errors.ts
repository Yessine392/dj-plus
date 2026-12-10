/** Readable message for a track that could not be loaded. */
export function loadErrorMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const name = e instanceof Error ? e.name : '';
  if (name === 'EncodingError' || /decode|format|codec/i.test(msg)) return 'Fichier illisible ou format non pris en charge';
  if (/network|fetch|load failed|\b40[134]\b|\b5\d\d\b/i.test(msg)) return 'Morceau inaccessible (réseau ou lien expiré)';
  return msg;
}
