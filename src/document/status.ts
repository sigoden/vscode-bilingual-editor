import type { BlockStatus, LangCode, LeafBlock, TranslationErrorCode } from './model';

export type RuntimeStatus = 'pending' | 'translating' | 'error';

export interface RuntimeBlockState {
  status: RuntimeStatus;
  error?: TranslationErrorCode;
}

function isEmptySide(leaf: LeafBlock, lang: LangCode): boolean {
  const slot = leaf.langs[lang];
  if (!slot) {
    return true;
  }
  return (
    slot.content.length === 0 ||
    slot.content.every((node) => node.type === 'text' && node.text.trim().length === 0)
  );
}

function linked(leaf: LeafBlock, side: LangCode, other: LangCode): boolean {
  const slot = leaf.langs[side];
  if (!slot || !slot.derivedFrom) {
    return false;
  }
  const otherSlot = leaf.langs[other];
  if (!otherSlot) {
    return false;
  }
  return slot.derivedFrom.lang === other && slot.derivedFrom.revision === otherSlot.revision;
}

/**
 * Derived status with runtime queue state overlaid, in the precedence order
 * documented in the plan.
 */
export function deriveStatus(
  leaf: LeafBlock,
  primaryLang: LangCode,
  secondaryLang: LangCode,
  runtime?: RuntimeBlockState,
): BlockStatus {
  if (runtime?.status === 'error') {
    return 'error';
  }
  if (runtime?.status === 'translating') {
    return 'translating';
  }
  if (runtime?.status === 'pending') {
    return 'pending';
  }

  const primaryEmpty = isEmptySide(leaf, primaryLang);
  const secondaryEmpty = isEmptySide(leaf, secondaryLang);
  if (primaryEmpty && secondaryEmpty) {
    return 'empty';
  }

  const primaryLinked = linked(leaf, primaryLang, secondaryLang);
  const secondaryLinked = linked(leaf, secondaryLang, primaryLang);
  if (primaryLinked || secondaryLinked) {
    return 'synced';
  }

  const primaryOrigin = leaf.langs[primaryLang]?.origin;
  const secondaryOrigin = leaf.langs[secondaryLang]?.origin;
  if (primaryOrigin === 'user' || secondaryOrigin === 'user') {
    return 'manual';
  }
  return 'outdated';
}

export function countStatuses(statuses: Iterable<BlockStatus>): Record<BlockStatus, number> {
  const result: Record<BlockStatus, number> = {
    synced: 0,
    outdated: 0,
    manual: 0,
    empty: 0,
    pending: 0,
    translating: 0,
    error: 0,
  };
  for (const status of statuses) {
    result[status] += 1;
  }
  return result;
}
