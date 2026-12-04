export const LANGUAGE_TAG = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;
export const LANGUAGE_TAG_SOURCE = LANGUAGE_TAG.source;
const SCRIPT_TAG = /^[A-Za-z]{4}$/;
const REGION_TAG = /^[A-Za-z]{2}$/;
const NUMERIC_REGION_TAG = /^\d{3}$/;

/** Normalizes a BCP-47 tag into a stable casing, or returns an empty string when invalid. */
export function normalizeLangCode(value: string): string {
  const trimmed = value.trim();
  if (!LANGUAGE_TAG.test(trimmed)) {
    return '';
  }
  return trimmed
    .split('-')
    .map((part, index) => {
      if (index === 0) {
        return part.toLowerCase();
      }
      if (SCRIPT_TAG.test(part)) {
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      }
      if (REGION_TAG.test(part) || NUMERIC_REGION_TAG.test(part)) {
        return part.toUpperCase();
      }
      return part.toLowerCase();
    })
    .join('-');
}

/** Compares language tags at the subtag level, so `en` and `en-US` match. */
export function sameLanguage(a: string, b: string): boolean {
  const left = normalizeLangCode(a).toLowerCase();
  const right = normalizeLangCode(b).toLowerCase();
  if (!left || !right) {
    return false;
  }
  return left === right || left.startsWith(`${right}-`) || right.startsWith(`${left}-`);
}
