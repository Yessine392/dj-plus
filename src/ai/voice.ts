/**
 * Talking to the companion with your voice (web: Web Speech API, Chrome / Edge / Safari).
 * On the phone apps the keyboard's own dictation key does the same job.
 */
import { Platform } from 'react-native';

type Recognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function ctor(): (new () => Recognition) | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const voiceSupported = () => !!ctor();

let current: Recognition | null = null;

/** Listens for one sentence; resolves with the text ('' if nothing was understood). */
export function listenOnce(lang: 'fr' | 'en'): Promise<string> {
  const C = ctor();
  if (!C) return Promise.resolve('');
  current?.stop();
  return new Promise((resolve) => {
    const r = new C();
    current = r;
    r.lang = lang === 'fr' ? 'fr-FR' : 'en-US';
    r.interimResults = false;
    r.maxAlternatives = 1;
    let text = '';
    r.onresult = (e) => {
      text = e.results[0]?.[0]?.transcript ?? '';
    };
    r.onerror = () => undefined;
    r.onend = () => {
      if (current === r) current = null;
      resolve(text);
    };
    try {
      r.start();
    } catch {
      resolve('');
    }
  });
}

export function stopListening() {
  current?.stop();
}
