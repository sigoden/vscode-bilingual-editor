import type {
  BlockNode,
  BlockType,
  LangCode,
  LangSlot,
  TextSlot,
} from './model';
import { isLeafBlock } from './model';
import { findBlock } from './ids';
import { canAutoTranslate } from './patch';

export type UnitKind = 'leaf' | 'table-row' | 'image-alt' | 'code-block';

/** Structural description of one translatable unit, shared by host and webview. */
export interface UnitDescriptor {
  id: string;
  kind: UnitKind;
  blockIds: string[];
  blockType: BlockType;
  attrs?: Record<string, unknown>;
  table?: { rowIndex: number; isHeader: boolean; headerBlockIds: string[] };
}

function tableRowCells(row: BlockNode | undefined): BlockNode[] {
  if (!row || row.type !== 'tableRow') {
    return [];
  }
  return row.children.filter((cell) => cell.type === 'tableCell');
}

/**
 * Enumerates translatable units in document order. A table is represented by
 * its rows, and a row with no cells is not a unit. An image is a unit only
 * when it has at least one alt slot.
 */
export function collectUnitDescriptors(blocks: BlockNode[]): UnitDescriptor[] {
  const units: UnitDescriptor[] = [];
  const visit = (nodes: BlockNode[]) => {
    for (const node of nodes) {
      if (node.type === 'table') {
        const headerBlockIds = tableRowCells(
          node.children.find((row) => row.type === 'tableRow'),
        ).map((cell) => cell.id);
        let rowIndex = 0;
        for (const row of node.children) {
          if (row.type !== 'tableRow') {
            continue;
          }
          const blockIds = tableRowCells(row).map((cell) => cell.id);
          if (blockIds.length > 0) {
            units.push({
              id: row.id,
              kind: 'table-row',
              blockIds,
              blockType: 'tableRow',
              table: { rowIndex, isHeader: rowIndex === 0, headerBlockIds: [...headerBlockIds] },
            });
          }
          rowIndex += 1;
        }
        continue;
      }
      if (node.type === 'codeBlock') {
        units.push({ id: node.id, kind: 'code-block', blockIds: [node.id], blockType: 'codeBlock', attrs: node.attrs });
        continue;
      }
      if (node.type === 'image') {
        if (Object.keys(node.alt).length > 0) {
          units.push({ id: node.id, kind: 'image-alt', blockIds: [node.id], blockType: 'image', attrs: node.attrs });
        }
        continue;
      }
      if (isLeafBlock(node)) {
        units.push({ id: node.id, kind: 'leaf', blockIds: [node.id], blockType: node.type, attrs: node.attrs });
        continue;
      }
      if ('children' in node) {
        visit(node.children);
      }
    }
  };
  visit(blocks);
  return units;
}

export function unitIds(blocks: BlockNode[]): string[] {
  return collectUnitDescriptors(blocks).map((unit) => unit.id);
}

export type Slot = LangSlot | TextSlot;

export function slotsForUnit(block: BlockNode): Partial<Record<LangCode, Slot>> | undefined {
  if (block.type === 'image') {
    return block.alt;
  }
  if (block.type === 'codeBlock') {
    return block.langs;
  }
  if (isLeafBlock(block)) {
    return block.langs;
  }
  return undefined;
}

export function isSlotEmpty(slot: Slot | undefined): boolean {
  if (!slot) {
    return true;
  }
  if ('text' in slot) {
    return slot.text.trim().length === 0;
  }
  return (
    slot.content.length === 0 ||
    slot.content.every((node) => node.type === 'text' && node.text.trim().length === 0)
  );
}

/**
 * Whether any cell of a translation unit can accept AI text from a
 * non-forced request. Empty and derived slots are writable; manual ones
 * are not. Imported text is normally on the source side; any other filled
 * target without a derivation link is treated as manual. Shared by the host
 * scheduler and the webview's document-wide retranslate confirmation.
 */
export function unitHasWritableCell(
  blocks: BlockNode[],
  unitId: string,
  targetLang: LangCode,
): boolean {
  const unit = collectUnitDescriptors(blocks).find((entry) => entry.id === unitId);
  if (!unit) {
    return false;
  }
  return unit.blockIds.some((blockId) => {
    const node = findBlock(blocks, blockId);
    if (!node) {
      return false;
    }
    if (node.type === 'image') {
      const target = node.alt[targetLang];
      return !target || target.text.trim().length === 0 || target.derivedFrom !== null;
    }
    if (node.type === 'codeBlock') {
      const target = node.langs[targetLang];
      return !target || target.text.trim().length === 0 || target.derivedFrom !== null;
    }
    return isLeafBlock(node) && canAutoTranslate(node, targetLang);
  });
}

/**
 * True when at least one cell of the unit has source text on one side and an
 * empty slot on the other. Blank units (both sides empty) are excluded: there
 * is nothing to translate.
 */
export function unitHasMissingTarget(
  blocks: BlockNode[],
  unitId: string,
  primaryLang: LangCode,
  secondaryLang: LangCode,
): boolean {
  const unit = collectUnitDescriptors(blocks).find((entry) => entry.id === unitId);
  if (!unit) {
    return false;
  }
  for (const blockId of unit.blockIds) {
    const node = findBlock(blocks, blockId);
    const slots = node ? slotsForUnit(node) : undefined;
    if (!slots) {
      continue;
    }
    const primaryEmpty = isSlotEmpty(slots[primaryLang]);
    const secondaryEmpty = isSlotEmpty(slots[secondaryLang]);
    if (!primaryEmpty && secondaryEmpty) {
      return true;
    }
    if (!secondaryEmpty && primaryEmpty) {
      return true;
    }
  }
  return false;
}

export function slotNeedsTranslation(
  source: Slot | undefined,
  target: Slot | undefined,
  sourceLang: LangCode,
): boolean {
  if (isSlotEmpty(target)) {
    return true;
  }
  if (!target?.derivedFrom) {
    return false;
  }
  return !(target.derivedFrom.lang === sourceLang && target.derivedFrom.revision === (source?.revision ?? 0));
}
