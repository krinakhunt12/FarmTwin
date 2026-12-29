import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/** Translates an English phrase; unknown phrases are returned unchanged. */
export function useTx() {
  const { i18n } = useTranslation();
  return useCallback(
    (phrase: string) =>
      String(i18n.t(phrase, { ns: 'ui', keySeparator: false, nsSeparator: false, defaultValue: phrase })),
    [i18n, i18n.language]
  );
}
