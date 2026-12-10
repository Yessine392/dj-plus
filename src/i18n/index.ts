import { useCallback } from 'react';
import { useSettings } from '../settings';
import { translate, type Params, type StringKey } from './strings';

export type { StringKey, Lang, TipId } from './strings';

export type T = (key: StringKey, params?: Params) => string;

/** Translation function bound to the current language; components re-render when it changes. */
export function useT(): T {
  const lang = useSettings((s) => s.lang);
  return useCallback((key: StringKey, params?: Params) => translate(lang, key, params), [lang]);
}

/** Same, outside React (reads the current language once). */
export const tr: T = (key, params) => translate(useSettings.getState().lang, key, params);
