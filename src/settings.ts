import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { create } from 'zustand';
import { detectLang, type Lang, type TipId } from './i18n/strings';

/** Preferences kept across launches. */
interface Prefs {
  lang: Lang;
  /** The first-launch tutorial was seen (finished or skipped). */
  onboarded: boolean;
  /** Pads and FX hidden. */
  compact: boolean;
}

interface SettingsState extends Prefs {
  hydrated: boolean;
  /** "?" marks shown on every area of the mixer. */
  helpMode: boolean;
  /** Help bubble currently open. */
  tip: TipId | null;
  menuOpen: boolean;
  guideOpen: boolean;
  tutorialOpen: boolean;
  hydrate: () => Promise<void>;
  setLang: (lang: Lang) => void;
  setCompact: (on: boolean) => void;
  finishTutorial: () => void;
  set: (patch: Partial<Pick<SettingsState, 'helpMode' | 'tip' | 'menuOpen' | 'guideOpen' | 'tutorialOpen'>>) => void;
}

const KEY = 'djplus.settings.v1';
const isWeb = Platform.OS === 'web';
const prefsFile = () => new File(Paths.document, 'djplus-settings.json');

function systemLang(): Lang {
  const locales: (string | undefined)[] = [];
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & { languages?: readonly string[] };
    if (nav.languages) locales.push(...nav.languages);
    if (nav.language) locales.push(nav.language);
  }
  try {
    locales.push(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    // no Intl
  }
  return detectLang(locales);
}

async function readPrefs(): Promise<Partial<Prefs>> {
  try {
    if (isWeb) return JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Partial<Prefs>;
    const f = prefsFile();
    return f.exists ? (JSON.parse(await f.text()) as Partial<Prefs>) : {};
  } catch {
    return {};
  }
}

function writePrefs(p: Prefs) {
  try {
    const json = JSON.stringify(p);
    if (isWeb) globalThis.localStorage?.setItem(KEY, json);
    else prefsFile().write(json);
  } catch {
    // storage blocked: keep the choice for this session
  }
}

function applyDocumentLang(lang: Lang) {
  if (isWeb && typeof document !== 'undefined') document.documentElement.lang = lang;
}

export const useSettings = create<SettingsState>((set, get) => {
  const save = () => {
    const { lang, onboarded, compact } = get();
    writePrefs({ lang, onboarded, compact });
  };
  return {
    lang: systemLang(),
    onboarded: false,
    compact: false,
    hydrated: false,
    helpMode: false,
    tip: null,
    menuOpen: false,
    guideOpen: false,
    tutorialOpen: false,
    hydrate: async () => {
      const p = await readPrefs();
      const lang = p.lang === 'fr' || p.lang === 'en' ? p.lang : get().lang;
      const onboarded = !!p.onboarded;
      set({ lang, onboarded, compact: !!p.compact, hydrated: true, tutorialOpen: !onboarded });
      applyDocumentLang(lang);
    },
    setLang: (lang) => {
      set({ lang });
      applyDocumentLang(lang);
      save();
    },
    setCompact: (compact) => {
      set({ compact });
      save();
    },
    finishTutorial: () => {
      set({ onboarded: true, tutorialOpen: false });
      save();
    },
    set: (patch) => set(patch),
  };
});
