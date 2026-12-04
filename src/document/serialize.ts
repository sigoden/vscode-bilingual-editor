import type {
  BlockNode,
  BilingualDocument,
  InlineNode,
  LangCode,
  LangSlot,
  Mark,
  TextSlot,
} from './model';

const MARK_ORDER: Record<string, number> = {
  bold: 0,
  italic: 1,
  strike: 2,
  code: 3,
  link: 4,
};

function orderedKeys<T>(record: Partial<Record<string, T>> | undefined): string[] {
  if (!record) {
    return [];
  }
  return Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort((a, b) => a.localeCompare(b));
}

function serializeMark(mark: Mark): unknown {
  if (!mark.attrs || Object.keys(mark.attrs).length === 0) {
    return { type: mark.type };
  }
  const attrs: Record<string, string> = {};
  if (mark.attrs.href !== undefined) {
    attrs.href = mark.attrs.href;
  }
  if (mark.attrs.title !== undefined) {
    attrs.title = mark.attrs.title;
  }
  return { type: mark.type, attrs };
}

export function serializeInline(nodes: InlineNode[]): unknown[] {
  return nodes.map((node) => {
    if (node.type === 'text') {
      const result: Record<string, unknown> = { type: 'text', text: node.text };
      if (node.marks && node.marks.length > 0) {
        result.marks = [...node.marks]
          .sort((a, b) => (MARK_ORDER[a.type] ?? 9) - (MARK_ORDER[b.type] ?? 9))
          .map(serializeMark);
      }
      return result;
    }
    if (node.type === 'hardBreak') {
      return { type: 'hardBreak' };
    }
    const attrs: Record<string, string> = { src: node.attrs.src };
    if (node.attrs.alt !== undefined) {
      attrs.alt = node.attrs.alt;
    }
    if (node.attrs.title !== undefined) {
      attrs.title = node.attrs.title;
    }
    return { type: 'inlineImage', attrs };
  });
}

function serializeSlot(slot: LangSlot): unknown {
  return {
    content: serializeInline(slot.content),
    revision: slot.revision,
    origin: slot.origin,
    derivedFrom: slot.derivedFrom
      ? { lang: slot.derivedFrom.lang, revision: slot.derivedFrom.revision }
      : null,
  };
}

function serializeTextSlot(slot: TextSlot): unknown {
  return {
    text: slot.text,
    revision: slot.revision,
    origin: slot.origin,
    derivedFrom: slot.derivedFrom
      ? { lang: slot.derivedFrom.lang, revision: slot.derivedFrom.revision }
      : null,
  };
}

function serializeSlotMap(
  slots: Partial<Record<LangCode, LangSlot>> | undefined,
): Record<string, unknown> | undefined {
  if (!slots) {
    return undefined;
  }
  const keys = orderedKeys(slots);
  if (keys.length === 0) {
    return undefined;
  }
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const slot = slots[key];
    if (slot) {
      result[key] = serializeSlot(slot);
    }
  }
  return result;
}

function serializeTextSlotMap(
  slots: Partial<Record<LangCode, TextSlot>> | undefined,
): Record<string, unknown> | undefined {
  if (!slots) {
    return undefined;
  }
  const keys = orderedKeys(slots);
  if (keys.length === 0) {
    return undefined;
  }
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const slot = slots[key];
    if (slot) {
      result[key] = serializeTextSlot(slot);
    }
  }
  return result;
}

export function serializeBlock(node: BlockNode): Record<string, unknown> {
  const result: Record<string, unknown> = { id: node.id, type: node.type };
  if (node.attrs && Object.keys(node.attrs).length > 0) {
    const attrs: Record<string, unknown> = {};
    for (const key of Object.keys(node.attrs).sort()) {
      const value = node.attrs[key];
      if (value !== undefined) {
        attrs[key] = value;
      }
    }
    if (Object.keys(attrs).length > 0) {
      result.attrs = attrs;
    }
  }

  if (node.type === 'heading' || node.type === 'paragraph' || node.type === 'tableCell') {
    result.langs = serializeSlotMap(node.langs) ?? {};
  } else if (node.type === 'blockquote' || node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'listItem' || node.type === 'table' || node.type === 'tableRow') {
    result.children = node.children.map(serializeBlock);
  } else if (node.type === 'codeBlock') {
    if (!result.attrs) {
      result.attrs = {};
    }
    result.langs = serializeTextSlotMap(node.langs) ?? {};
  } else if (node.type === 'image') {
    result.alt = serializeTextSlotMap(node.alt) ?? {};
    const title = serializeTextSlotMap(node.title);
    if (title) {
      result.title = title;
    }
  } else if (node.type === 'raw') {
    result.attrs = {
      format: node.attrs.format,
      source: node.attrs.source,
      ...(node.attrs.originalType !== undefined ? { originalType: node.attrs.originalType } : {}),
    };
  }
  return result;
}

export function serializeDocument(doc: BilingualDocument): string {
  const projection = {
    version: doc.version,
    meta: {
      primaryLang: doc.meta.primaryLang,
      secondaryLang: doc.meta.secondaryLang,
      ...(doc.meta.sourceMarkdownPath !== undefined
        ? { sourceMarkdownPath: doc.meta.sourceMarkdownPath }
        : {}),
      ...(doc.meta.eol !== undefined ? { eol: doc.meta.eol } : {}),
      ...(doc.meta.leadingWhitespace !== undefined
        ? { leadingWhitespace: doc.meta.leadingWhitespace }
        : {}),
      ...(doc.meta.eofWhitespace !== undefined
        ? { eofWhitespace: doc.meta.eofWhitespace }
        : {}),
      createdAt: doc.meta.createdAt,
      updatedAt: doc.meta.updatedAt,
    },
    blocks: doc.blocks.map(serializeBlock),
  };
  return `${JSON.stringify(projection, null, 2)}\n`;
}

export function cloneModel<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
