import { normalizeLangCode, sameLanguage } from './code';

export interface LanguagePair {
  primary: string;
  secondary: string;
}

/** Resolves the configured pair for a new document. Both arguments must be set. */
export function resolveDefaultLanguages(primaryLang: string, secondLang: string): LanguagePair {
  return { primary: normalizeLangCode(primaryLang), secondary: normalizeLangCode(secondLang) };
}

/** Chooses an import pair: the source language decides which configured side is the target. */
export function resolveImportLanguages(
  detectedLanguage: string | null,
  primaryLang: string,
  secondLang: string,
): LanguagePair {
  const primary = normalizeLangCode(primaryLang);
  const second = normalizeLangCode(secondLang);
  const detected = normalizeLangCode(detectedLanguage ?? '');
  if (!detected || sameLanguage(detected, primary)) {
    return { primary, secondary: second };
  }
  return { primary: detected, secondary: primary };
}
