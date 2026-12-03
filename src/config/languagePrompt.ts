import * as vscode from 'vscode';
import { normalizeLangCode, sameLanguage } from '../language/code';
import type { LanguageDetection } from '../language/detect';
import type { LanguagePair } from '../language/pair';
import { resolveDefaultLanguages, resolveImportLanguages } from '../language/pair';

export interface LanguageResolutionInput {
  /** Configured primary language; empty means not configured. */
  primaryLang: string;
  /** Configured secondary language; empty means not configured. */
  secondLang: string;
  /** franc detection for an imported document; omit when creating a new document. */
  detection?: LanguageDetection;
}

const VALID_LANG = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;

export function validateLang(value: string): string | undefined {
  if (!VALID_LANG.test(value.trim())) {
    return 'Use a BCP-47 language code such as en, zh-CN, ja, or de.';
  }
  return undefined;
}

async function askLanguage(
  title: string,
  prompt: string,
  value: string,
  differentFrom?: string,
): Promise<string | null> {
  const answer = await vscode.window.showInputBox({
    title,
    prompt,
    value,
    validateInput: (input) =>
      validateLang(input) ??
      (differentFrom && sameLanguage(input, differentFrom)
        ? 'Must differ from the primary language.'
        : undefined),
  });
  const trimmed = answer?.trim();
  if (!trimmed) {
    return null;
  }
  return normalizeLangCode(trimmed) || trimmed;
}

/**
 * Uses the configured languages when both are present and asks the user for
 * the missing ones otherwise. franc detection only supplies the source
 * language of an imported document; it never fills a configured setting.
 */
export async function resolveDocumentLanguages(input: LanguageResolutionInput): Promise<LanguagePair | null> {
  const primary = normalizeLangCode(input.primaryLang);
  // Equal configured codes are treated as an unset secondary rather than
  // silently replacing one of them with a guessed language.
  const second =
    primary && normalizeLangCode(input.secondLang) && sameLanguage(primary, input.secondLang)
      ? ''
      : normalizeLangCode(input.secondLang);

  if (!input.detection) {
    const source =
      primary || (await askLanguage('New Bilingual Document', 'Primary language (BCP-47)', ''));
    if (!source) {
      return null;
    }
    if (!second || sameLanguage(second, source)) {
      const asked = await askLanguage(
        'New Bilingual Document',
        'Secondary language (BCP-47)',
        '',
        source,
      );
      if (!asked) {
        return null;
      }
      return resolveDefaultLanguages(source, asked);
    }
    return resolveDefaultLanguages(source, second);
  }

  const detection = input.detection;
  let source = detection.confident ? normalizeLangCode(detection.code ?? '') : '';
  if (!source) {
    const asked = await askLanguage(
      'Import Markdown',
      'Language of this Markdown file (BCP-47)',
      detection.code ?? '',
    );
    if (!asked) {
      return null;
    }
    source = asked;
  }

  if (primary && second) {
    return resolveImportLanguages(source, primary, second);
  }

  let target: string | null;
  if (primary && sameLanguage(source, primary)) {
    target =
      second ||
      (await askLanguage('Import Markdown', 'Secondary language (BCP-47)', '', source));
  } else if (primary) {
    target = primary;
  } else {
    target =
      second && !sameLanguage(source, second)
        ? second
        : await askLanguage('Import Markdown', 'Secondary language (BCP-47)', '', source);
  }
  if (!target) {
    return null;
  }
  return { primary: source, secondary: target };
}
