import type {
  BlockStatus,
  CodeBlock,
  ImageBlock,
  LangCode,
  LeafBlock,
  TextSlot,
  TranslationErrorCode,
} from './model';

export type RuntimeStatus = 'pending' | 'translating' | 'error';

export interface RuntimeBlockState {
  status: RuntimeStatus;
  error?: TranslationErrorCode;
}

function runtimeStatus(runtime?: RuntimeBlockState): BlockStatus | undefined {
  if (runtime?.status === 'error') {
    return 'error';
  }
  if (runtime?.status === 'translating') {
    return 'translating';
  }
  if (runtime?.status === 'pending') {
    return 'pending';
  }
  return undefined;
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
 * Derives a block status with runtime queue state overlaid. Runtime state wins;
 * otherwise empty, synced, manual, and outdated are checked in that order.
 */
export function deriveStatus(
  leaf: LeafBlock,
  primaryLang: LangCode,
  secondaryLang: LangCode,
  runtime?: RuntimeBlockState,
): BlockStatus {
  const overlay = runtimeStatus(runtime);
  if (overlay) {
    return overlay;
  }

  const primaryEmpty = isEmptySide(leaf, primaryLang);
  const secondaryEmpty = isEmptySide(leaf, secondaryLang);
  if (primaryEmpty || secondaryEmpty) {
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

function deriveTextSlotStatus(
  slots: Partial<Record<LangCode, TextSlot>>,
  primaryLang: LangCode,
  secondaryLang: LangCode,
  runtime?: RuntimeBlockState,
): BlockStatus {
  const overlay = runtimeStatus(runtime);
  if (overlay) {
    return overlay;
  }

  const primarySlot = slots[primaryLang];
  const secondarySlot = slots[secondaryLang];
  const primaryEmpty = !primarySlot || primarySlot.text.trim().length === 0;
  const secondaryEmpty = !secondarySlot || secondarySlot.text.trim().length === 0;
  if (primaryEmpty || secondaryEmpty) {
    return 'empty';
  }

  const primaryLinked =
    primarySlot?.derivedFrom?.lang === secondaryLang &&
    primarySlot.derivedFrom.revision === (secondarySlot?.revision ?? -1);
  const secondaryLinked =
    secondarySlot?.derivedFrom?.lang === primaryLang &&
    secondarySlot.derivedFrom.revision === (primarySlot?.revision ?? -1);
  if (primaryLinked || secondaryLinked) {
    return 'synced';
  }
  return primarySlot?.origin === 'user' || secondarySlot?.origin === 'user' ? 'manual' : 'outdated';
}

export function deriveImageStatus(
  image: ImageBlock,
  primaryLang: LangCode,
  secondaryLang: LangCode,
  runtime?: RuntimeBlockState,
): BlockStatus {
  return deriveTextSlotStatus(image.alt, primaryLang, secondaryLang, runtime);
}

export function deriveCodeBlockStatus(
  code: CodeBlock,
  primaryLang: LangCode,
  secondaryLang: LangCode,
  runtime?: RuntimeBlockState,
): BlockStatus {
  return deriveTextSlotStatus(code.langs, primaryLang, secondaryLang, runtime);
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
