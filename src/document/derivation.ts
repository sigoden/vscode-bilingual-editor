import type { BilingualDocument, LangCode, LangSlot, TextSlot } from './model';
import { isLeafBlock } from './model';
import { walkBlocks } from './ids';

function hasInlineContent(slot: LangSlot | undefined): boolean {
  if (!slot) {
    return false;
  }
  return slot.content.some((node) => node.type !== 'text' || node.text.trim().length > 0);
}

function hasTextContent(slot: TextSlot | undefined): boolean {
  return !!slot && slot.text.trim().length > 0;
}

/**
 * Makes `sourceLang` the authoritative side of the pair. The source slot stops
 * being a derived slot, and a non-empty target slot is re-linked to the source
 * so later edits on the source can refresh it. Content, origins and revisions
 * are left untouched.
 */
export function promoteSourceSide(
  root: BilingualDocument,
  sourceLang: LangCode,
  targetLang: LangCode,
): void {
  if (sourceLang === targetLang) {
    return;
  }
  walkBlocks(root.blocks, (node) => {
    if (node.type === 'image') {
      const source = node.alt[sourceLang];
      const target = node.alt[targetLang];
      if (source) {
        source.derivedFrom = null;
      }
      if (source && target && hasTextContent(source) && hasTextContent(target)) {
        target.derivedFrom = { lang: sourceLang, revision: source.revision };
      }
      return;
    }
    if (!isLeafBlock(node)) {
      return;
    }
    const source = node.langs[sourceLang];
    const target = node.langs[targetLang];
    if (source) {
      source.derivedFrom = null;
    }
    if (source && target && hasInlineContent(source) && hasInlineContent(target)) {
      target.derivedFrom = { lang: sourceLang, revision: source.revision };
    }
  });
}
