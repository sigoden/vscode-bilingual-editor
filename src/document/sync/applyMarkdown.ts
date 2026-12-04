import type {
  BlockNode,
  BilingualDocument,
  CodeBlock,
  ContainerBlock,
  ImageBlock,
  LangCode,
  LangSlot,
  LeafBlock,
  RawBlock,
  TextSlot,
} from '../model';
import { inlineToPlainText, isContainerBlock, isLeafBlock, otherLang } from '../model';
import { ensureUniqueIds } from '../ids';
import { cloneModel, serializeInline } from '../serialize';
import { markdownToDocument } from '../markdown/import';

export interface MarkdownSyncSummary {
  unchanged: number;
  updated: number;
  added: number;
  removed: number;
  outdated: number;
}

export interface MarkdownSyncResult {
  model: BilingualDocument;
  summary: MarkdownSyncSummary;
  changed: boolean;
  /** Ids of blocks or tables whose source content changed or that were added. */
  translationUnitIds: string[];
}

export interface MarkdownSyncOptions {
  sourceLang: LangCode;
  now?: string;
}

export class EmptyMarkdownSourceError extends Error {
  constructor(message = 'The Markdown source contains no supported blocks.') {
    super(message);
    this.name = 'EmptyMarkdownSourceError';
  }
}

interface SyncStats {
  unchanged: number;
  updated: number;
  added: number;
  removed: number;
  changed: boolean;
  translationBlocks: Set<string>;
}

function attrsKey(attrs: Record<string, unknown> | undefined): string {
  if (!attrs) {
    return '';
  }
  const keys = Object.keys(attrs).sort();
  if (keys.length === 0) {
    return '';
  }
  return JSON.stringify(keys.map((key) => [key, attrs[key]]));
}

/**
 * Table cells created by the webview carry explicit colspan/rowspan defaults
 * that Markdown cannot express. Ignore them when deciding whether a cell
 * changed; keep them in the model so unchanged cells keep their presentation.
 */
function matchAttrsKey(node: BlockNode): string {
  if (node.type !== 'tableCell' || !node.attrs) {
    return attrsKey(node.attrs);
  }
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(node.attrs).sort()) {
    if (key !== 'colspan' && key !== 'rowspan') {
      filtered[key] = node.attrs[key];
    }
  }
  return attrsKey(filtered);
}

function mergeLeafAttrs(
  oldNode: LeafBlock,
  newNode: LeafBlock,
): Record<string, unknown> | undefined {
  if (newNode.type !== 'tableCell') {
    return newNode.attrs ? cloneModel(newNode.attrs) : undefined;
  }
  const merged: Record<string, unknown> = {
    ...cloneModel(oldNode.attrs ?? {}),
    ...cloneModel(newNode.attrs ?? {}),
  };
  if (newNode.attrs?.header === undefined) {
    delete merged.header;
  }
  if (newNode.attrs?.align === undefined) {
    delete merged.align;
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * The fingerprint used to decide whether two blocks represent the same source
 * content. It includes the source-language inline AST, so Markdown formatting
 * that normalizes to the same tree is treated as unchanged.
 */
function sourceSignature(node: BlockNode, lang: LangCode): string {
  if (isLeafBlock(node)) {
    // Attrs are presentation metadata. They are merged separately so an
    // inserted row or a colspan change cannot make every sibling look new.
    return `${node.type}|${JSON.stringify(serializeInline(node.langs[lang]?.content ?? []))}`;
  }
  if (node.type === 'image') {
    return `image|${node.alt[lang]?.text ?? ''}|${node.title?.[lang]?.text ?? ''}`;
  }
  if (node.type === 'codeBlock') {
    return `codeBlock|${node.langs[lang]?.text ?? ''}`;
  }
  if (node.type === 'horizontalRule') {
    return 'horizontalRule';
  }
  if (node.type === 'raw') {
    return `raw|${node.attrs.format}|${node.attrs.source}`;
  }
  return `${node.type}|${node.children
    .map((child) => sourceSignature(child, lang))
    .join('\u0001')}`;
}

function internSignatures(
  oldSignatures: string[],
  newSignatures: string[],
): [number[], number[]] {
  const ids = new Map<string, number>();
  const encode = (values: string[]): number[] =>
    values.map((value) => {
      const existing = ids.get(value);
      if (existing !== undefined) {
        return existing;
      }
      const next = ids.size;
      ids.set(value, next);
      return next;
    });
  return [encode(oldSignatures), encode(newSignatures)];
}

interface Pair {
  oldIndex: number;
  newIndex: number;
}

function lcsPairs(oldIds: number[], newIds: number[]): Pair[] {
  const oldLength = oldIds.length;
  const newLength = newIds.length;
  const width = newLength + 1;
  const table = new Uint32Array((oldLength + 1) * width);

  for (let oldIndex = oldLength - 1; oldIndex >= 0; oldIndex -= 1) {
    for (let newIndex = newLength - 1; newIndex >= 0; newIndex -= 1) {
      const offset = oldIndex * width + newIndex;
      if (oldIds[oldIndex] === newIds[newIndex]) {
        table[offset] = (table[(oldIndex + 1) * width + newIndex + 1] ?? 0) + 1;
      } else {
        table[offset] = Math.max(
          table[(oldIndex + 1) * width + newIndex] ?? 0,
          table[offset + 1] ?? 0,
        );
      }
    }
  }

  const pairs: Pair[] = [];
  let oldIndex = 0;
  let newIndex = 0;
  while (oldIndex < oldLength && newIndex < newLength) {
    if (oldIds[oldIndex] === newIds[newIndex]) {
      pairs.push({ oldIndex, newIndex });
      oldIndex += 1;
      newIndex += 1;
    } else if (
      (table[(oldIndex + 1) * width + newIndex] ?? 0) >=
      (table[oldIndex * width + newIndex + 1] ?? 0)
    ) {
      oldIndex += 1;
    } else {
      newIndex += 1;
    }
  }
  return pairs;
}

function compatible(oldType: string, newType: string): boolean {
  if (oldType === newType) {
    return true;
  }
  if (
    (oldType === 'heading' || oldType === 'paragraph') &&
    (newType === 'heading' || newType === 'paragraph')
  ) {
    return true;
  }
  return (
    (oldType === 'bulletList' || oldType === 'orderedList') &&
    (newType === 'bulletList' || newType === 'orderedList')
  );
}

function countBlocks(node: BlockNode): number {
  if (isContainerBlock(node)) {
    return node.children.reduce((sum, child) => sum + countBlocks(child), 0);
  }
  return 1;
}

function collectTranslationBlocks(node: BlockNode, blocks: Set<string>): void {
  if (node.type === 'image' || node.type === 'codeBlock' || isLeafBlock(node)) {
    blocks.add(node.id);
    return;
  }
  if (isContainerBlock(node)) {
    for (const child of node.children) {
      collectTranslationBlocks(child, blocks);
    }
  }
}

function collectTranslationUnitIds(blocks: BlockNode[], changed: ReadonlySet<string>): string[] {
  const units: string[] = [];
  const visit = (nodes: BlockNode[]): void => {
    for (const node of nodes) {
      if (node.type === 'table') {
        let tableChanged = false;
        for (const row of node.children) {
          if (row.type !== 'tableRow') {
            continue;
          }
          for (const cell of row.children) {
            if (cell.type === 'tableCell' && changed.has(cell.id)) {
              tableChanged = true;
            }
          }
        }
        if (tableChanged) {
          units.push(node.id);
        }
        continue;
      }
      if (node.type === 'image' || node.type === 'codeBlock') {
        if (changed.has(node.id)) {
          units.push(node.id);
        }
        continue;
      }
      if (isLeafBlock(node)) {
        if (changed.has(node.id)) {
          units.push(node.id);
        }
        continue;
      }
      if (isContainerBlock(node)) {
        visit(node.children);
      }
    }
  };
  visit(blocks);
  return units;
}

function isLinked(target: LangSlot | TextSlot | undefined, lang: LangCode, revision: number): boolean {
  return (
    !!target?.derivedFrom &&
    target.derivedFrom.lang === lang &&
    target.derivedFrom.revision === revision
  );
}

function leafOutdated(node: LeafBlock, sourceLang: LangCode, targetLang: LangCode): boolean {
  const source = node.langs[sourceLang];
  const target = node.langs[targetLang];
  if (!target || inlineToPlainText(target.content).trim().length === 0) {
    return false;
  }
  return (
    target.origin !== 'user' &&
    !isLinked(target, sourceLang, source?.revision ?? 0)
  );
}

function countOutdated(model: BilingualDocument, sourceLang: LangCode): number {
  const targetLang = otherLang(model, sourceLang);
  let count = 0;

  const visit = (nodes: BlockNode[]): void => {
    for (const node of nodes) {
      if (node.type === 'table') {
        let outdated = false;
        for (const row of node.children) {
          if (row.type !== 'tableRow') {
            continue;
          }
          for (const cell of row.children) {
            if (cell.type === 'tableCell' && leafOutdated(cell, sourceLang, targetLang)) {
              outdated = true;
            }
          }
        }
        if (outdated) {
          count += 1;
        }
        continue;
      }
      if (node.type === 'image') {
        const source = node.alt[sourceLang];
        const target = node.alt[targetLang];
        if (
          target &&
          target.text.trim().length > 0 &&
          target.origin !== 'user' &&
          !isLinked(target, sourceLang, source?.revision ?? 0)
        ) {
          count += 1;
        }
        continue;
      }
      if (node.type === 'codeBlock') {
        const source = node.langs[sourceLang];
        const target = node.langs[targetLang];
        if (
          target &&
          target.text.trim().length > 0 &&
          target.origin !== 'user' &&
          !isLinked(target, sourceLang, source?.revision ?? 0)
        ) {
          count += 1;
        }
        continue;
      }
      if (isLeafBlock(node)) {
        if (leafOutdated(node, sourceLang, targetLang)) {
          count += 1;
        }
        continue;
      }
      if (isContainerBlock(node)) {
        visit(node.children);
      }
    }
  };

  visit(model.blocks);
  return count;
}

function mergeLeaf(
  oldNode: LeafBlock,
  newNode: LeafBlock,
  lang: LangCode,
  stats: SyncStats,
): LeafBlock {
  const merged = cloneModel(oldNode);
  merged.type = newNode.type;
  merged.attrs = mergeLeafAttrs(oldNode, newNode);

  const oldSlot = oldNode.langs[lang];
  const newSlot = newNode.langs[lang];
  let contentChanged = false;
  if (newSlot) {
    if (
      JSON.stringify(serializeInline(oldSlot?.content ?? [])) !==
      JSON.stringify(serializeInline(newSlot.content))
    ) {
      merged.langs[lang] = {
        content: cloneModel(newSlot.content),
        revision: oldSlot ? oldSlot.revision + 1 : 1,
        origin: 'import',
        derivedFrom: null,
      };
      contentChanged = true;
    }
  } else if (oldSlot) {
    merged.langs[lang] = {
      content: [],
      revision: oldSlot.revision + 1,
      origin: 'import',
      derivedFrom: null,
    };
    contentChanged = true;
  }

  const changed =
    contentChanged ||
    oldNode.type !== newNode.type ||
    matchAttrsKey(oldNode) !== matchAttrsKey(newNode);
  if (changed) {
    stats.updated += 1;
    stats.changed = true;
  } else {
    stats.unchanged += 1;
  }
  if (contentChanged) {
    stats.translationBlocks.add(merged.id);
  }
  return merged;
}

function mergeImage(
  oldNode: ImageBlock,
  newNode: ImageBlock,
  lang: LangCode,
  stats: SyncStats,
): ImageBlock {
  const merged = cloneModel(oldNode);
  merged.attrs = { ...cloneModel(oldNode.attrs), src: newNode.attrs.src };
  if (newNode.attrs.blankBefore !== undefined) {
    merged.attrs.blankBefore = newNode.attrs.blankBefore;
  } else {
    delete merged.attrs.blankBefore;
  }

  const oldAlt = oldNode.alt[lang];
  const newAlt = newNode.alt[lang];
  let contentChanged = false;
  if (newAlt) {
    if (!oldAlt || oldAlt.text !== newAlt.text) {
      merged.alt[lang] = {
        text: newAlt.text,
        revision: (oldAlt?.revision ?? 0) + 1,
        origin: 'import',
        derivedFrom: null,
      };
      contentChanged = true;
    }
  } else if (oldAlt) {
    merged.alt[lang] = {
      text: '',
      revision: oldAlt.revision + 1,
      origin: 'import',
      derivedFrom: null,
    };
    contentChanged = true;
  }

  const oldTitle = oldNode.title?.[lang];
  const newTitle = newNode.title?.[lang];
  if (newTitle) {
    const titles = oldNode.title ? cloneModel(oldNode.title) : {};
    if (!oldTitle || oldTitle.text !== newTitle.text) {
      titles[lang] = {
        text: newTitle.text,
        revision: (oldTitle?.revision ?? 0) + 1,
        origin: 'import',
        derivedFrom: null,
      };
    }
    merged.title = titles;
  } else if (merged.title) {
    delete merged.title[lang];
    if (Object.keys(merged.title).length === 0) {
      delete merged.title;
    }
  }

  const changed =
    contentChanged ||
    oldNode.attrs.src !== newNode.attrs.src ||
    oldNode.attrs.blankBefore !== newNode.attrs.blankBefore ||
    (oldTitle?.text ?? '') !== (newTitle?.text ?? '');
  if (changed) {
    stats.updated += 1;
    stats.changed = true;
  } else {
    stats.unchanged += 1;
  }
  if (contentChanged) {
    stats.translationBlocks.add(merged.id);
  }
  return merged;
}

function mergeCodeBlock(
  oldNode: CodeBlock,
  newNode: CodeBlock,
  lang: LangCode,
  stats: SyncStats,
): CodeBlock {
  const merged = cloneModel(oldNode);
  merged.attrs = cloneModel(newNode.attrs);

  const oldSlot = oldNode.langs[lang];
  const newSlot = newNode.langs[lang];
  let contentChanged = false;
  if (newSlot) {
    if (oldSlot?.text !== newSlot.text) {
      merged.langs[lang] = {
        text: newSlot.text,
        revision: (oldSlot?.revision ?? 0) + 1,
        origin: 'import',
        derivedFrom: null,
      };
      contentChanged = true;
    }
  } else if (oldSlot) {
    merged.langs[lang] = {
      text: '',
      revision: oldSlot.revision + 1,
      origin: 'import',
      derivedFrom: null,
    };
    contentChanged = true;
  }

  const changed = contentChanged || matchAttrsKey(oldNode) !== matchAttrsKey(newNode);
  if (changed) {
    stats.updated += 1;
    stats.changed = true;
  } else {
    stats.unchanged += 1;
  }
  if (contentChanged) {
    stats.translationBlocks.add(merged.id);
  }
  return merged;
}

function mergeRawBlock(oldNode: RawBlock, newNode: RawBlock, stats: SyncStats): RawBlock {
  const merged = cloneModel(oldNode);
  merged.attrs = cloneModel(newNode.attrs);
  if (
    oldNode.attrs.format !== newNode.attrs.format ||
    oldNode.attrs.source !== newNode.attrs.source
  ) {
    stats.updated += 1;
    stats.changed = true;
  } else {
    stats.unchanged += 1;
  }
  return merged;
}

function mergeMatched(
  oldNode: BlockNode,
  newNode: BlockNode,
  lang: LangCode,
  stats: SyncStats,
): BlockNode {
  if (isContainerBlock(oldNode) && isContainerBlock(newNode)) {
    const merged: ContainerBlock = cloneModel(oldNode);
    merged.type = newNode.type;
    merged.attrs = newNode.attrs ? cloneModel(newNode.attrs) : undefined;
    if (
      oldNode.type !== newNode.type ||
      matchAttrsKey(oldNode) !== matchAttrsKey(newNode)
    ) {
      stats.updated += 1;
      stats.changed = true;
    }
    merged.children = mergeSiblings(oldNode.children, newNode.children, lang, stats);
    return merged;
  }
  if (isLeafBlock(oldNode) && isLeafBlock(newNode)) {
    return mergeLeaf(oldNode, newNode, lang, stats);
  }
  if (oldNode.type === 'image' && newNode.type === 'image') {
    return mergeImage(oldNode, newNode, lang, stats);
  }
  if (oldNode.type === 'codeBlock' && newNode.type === 'codeBlock') {
    return mergeCodeBlock(oldNode, newNode, lang, stats);
  }
  if (oldNode.type === 'raw' && newNode.type === 'raw') {
    return mergeRawBlock(oldNode, newNode, stats);
  }
  if (oldNode.type === 'horizontalRule' && newNode.type === 'horizontalRule') {
    const merged = cloneModel(oldNode);
    if (newNode.attrs) {
      merged.attrs = cloneModel(newNode.attrs);
    } else {
      delete merged.attrs;
    }
    if (matchAttrsKey(oldNode) !== matchAttrsKey(newNode)) {
      stats.updated += 1;
      stats.changed = true;
    } else {
      stats.unchanged += 1;
    }
    return merged;
  }

  // `compatible` should prevent this fallback, but keep it deterministic if the
  // block types ever diverge.
  stats.removed += countBlocks(oldNode);
  stats.added += countBlocks(newNode);
  stats.changed = true;
  return newNode;
}

function mergeSiblings(
  oldNodes: BlockNode[],
  newNodes: BlockNode[],
  lang: LangCode,
  stats: SyncStats,
): BlockNode[] {
  const oldSignatures = oldNodes.map((node) => sourceSignature(node, lang));
  const newSignatures = newNodes.map((node) => sourceSignature(node, lang));
  const [oldIds, newIds] = internSignatures(oldSignatures, newSignatures);
  const pairs = lcsPairs(oldIds, newIds);
  const newToOld = new Map<number, number>();
  const oldMatched = new Set<number>();

  const mapPair = (oldIndex: number, newIndex: number): void => {
    newToOld.set(newIndex, oldIndex);
    oldMatched.add(oldIndex);
  };

  const mapGap = (oldStart: number, oldEnd: number, newStart: number, newEnd: number): void => {
    const oldCount = oldEnd - oldStart;
    const newCount = newEnd - newStart;
    if (oldCount === 0 || oldCount !== newCount) {
      return;
    }
    for (let offset = 0; offset < oldCount; offset += 1) {
      if (!compatible(oldNodes[oldStart + offset]!.type, newNodes[newStart + offset]!.type)) {
        return;
      }
    }
    for (let offset = 0; offset < oldCount; offset += 1) {
      mapPair(oldStart + offset, newStart + offset);
    }
  };

  let oldCursor = 0;
  let newCursor = 0;
  for (const pair of pairs) {
    mapGap(oldCursor, pair.oldIndex, newCursor, pair.newIndex);
    mapPair(pair.oldIndex, pair.newIndex);
    oldCursor = pair.oldIndex + 1;
    newCursor = pair.newIndex + 1;
  }
  mapGap(oldCursor, oldNodes.length, newCursor, newNodes.length);

  const merged: BlockNode[] = [];
  for (let newIndex = 0; newIndex < newNodes.length; newIndex += 1) {
    const oldIndex = newToOld.get(newIndex);
    const newNode = newNodes[newIndex]!;
    if (oldIndex === undefined) {
      merged.push(newNode);
      stats.added += countBlocks(newNode);
      stats.changed = true;
      collectTranslationBlocks(newNode, stats.translationBlocks);
      continue;
    }
    const oldNode = oldNodes[oldIndex]!;
    merged.push(mergeMatched(oldNode, newNode, lang, stats));
  }

  for (let oldIndex = 0; oldIndex < oldNodes.length; oldIndex += 1) {
    if (!oldMatched.has(oldIndex)) {
      stats.removed += countBlocks(oldNodes[oldIndex]!);
      stats.changed = true;
    }
  }
  return merged;
}

/**
 * Applies a Markdown source to the source-language side of an existing
 * bilingual document. Unchanged and in-place edited blocks keep their ids and
 * translations; edited translations become outdated because their source
 * revision is incremented. Translation is never started here.
 */
export function previewMarkdownSync(
  model: BilingualDocument,
  markdown: string,
  options: MarkdownSyncOptions,
): MarkdownSyncResult {
  const { sourceLang } = options;
  if (sourceLang !== model.meta.primaryLang && sourceLang !== model.meta.secondaryLang) {
    throw new Error(`Source language ${sourceLang} is not configured for this document.`);
  }

  const imported = markdownToDocument(markdown, {
    lang: sourceLang,
    secondaryLang: model.meta.secondaryLang,
    now: options.now,
  });
  if (imported.blocks.length === 0 && model.blocks.length > 0) {
    throw new EmptyMarkdownSourceError();
  }

  const stats: SyncStats = {
    unchanged: 0,
    updated: 0,
    added: 0,
    removed: 0,
    changed: false,
    translationBlocks: new Set<string>(),
  };
  const blocks = mergeSiblings(model.blocks, imported.blocks, sourceLang, stats);
  const next = cloneModel(model);
  next.blocks = ensureUniqueIds(blocks).blocks;
  if (imported.meta.eol !== undefined) {
    next.meta.eol = imported.meta.eol;
  } else {
    delete next.meta.eol;
  }
  if (imported.meta.leadingWhitespace !== undefined) {
    next.meta.leadingWhitespace = imported.meta.leadingWhitespace;
  } else {
    delete next.meta.leadingWhitespace;
  }
  if (imported.meta.eofWhitespace !== undefined) {
    next.meta.eofWhitespace = imported.meta.eofWhitespace;
  } else {
    delete next.meta.eofWhitespace;
  }
  next.meta.updatedAt = options.now ?? new Date().toISOString();

  return {
    model: next,
    summary: {
      unchanged: stats.unchanged,
      updated: stats.updated,
      added: stats.added,
      removed: stats.removed,
      outdated: countOutdated(next, sourceLang),
    },
    changed: stats.changed,
    translationUnitIds: collectTranslationUnitIds(next.blocks, stats.translationBlocks),
  };
}
