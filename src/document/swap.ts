import type { BilingualDocument } from './model';
import { cloneModel } from './serialize';

/**
 * Exchanges the two configured language roles without touching block slots.
 * IDs, revisions, origins and derivation links stay exactly as they are.
 */
export function swapDocumentLanguages(
  doc: BilingualDocument,
  now = new Date().toISOString(),
): BilingualDocument {
  if (doc.meta.primaryLang === doc.meta.secondaryLang) {
    throw new Error('Primary and secondary languages must differ.');
  }
  const next = cloneModel(doc);
  next.meta.primaryLang = doc.meta.secondaryLang;
  next.meta.secondaryLang = doc.meta.primaryLang;
  next.meta.updatedAt = now;
  return next;
}
