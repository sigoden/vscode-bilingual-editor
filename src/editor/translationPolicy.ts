import type { LangCode } from '../document/model';
import type { RetranslateMessage } from './protocol';

/**
 * Whether a retranslate request may overwrite a manual target slot.
 *
 * Global retranslation is non-forcing: manual translations are preserved.
 * A per-unit action (block menu, write-back or badge) is explicit, so it is
 * allowed to regenerate even a manually edited target.
 */
export function forceForRetranslate(message: RetranslateMessage): boolean {
  return !message.all;
}

/**
 * A user edit on the primary (source) side is an explicit unlock for the
 * opposite side, so automatic translation may overwrite a manual target.
 * Edits on the secondary side stay non-forcing, protecting manual source text.
 */
export function forceOnEdit(lang: LangCode, primaryLang: LangCode): boolean {
  return lang === primaryLang;
}
