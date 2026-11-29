import type { InlineNode, Mark } from '../model';
import { fromMarkdownInline } from './fromMarkdown';
import { inlineToMarkdown } from './toMarkdown';

export interface ValidationResult {
  ok: boolean;
  reason?: string;
  nodes?: InlineNode[];
}

function collect(nodes: InlineNode[]): {
  hrefs: string[];
  code: string[];
  images: string[];
  hardBreaks: number;
} {
  const hrefs: string[] = [];
  const code: string[] = [];
  const images: string[] = [];
  let hardBreaks = 0;
  for (const node of nodes) {
    if (node.type === 'hardBreak') {
      hardBreaks += 1;
      continue;
    }
    if (node.type === 'inlineImage') {
      images.push(node.attrs.src);
      continue;
    }
    const marks: Mark[] = node.marks ?? [];
    for (const mark of marks) {
      if (mark.type === 'link' && mark.attrs?.href !== undefined) {
        hrefs.push(mark.attrs.href);
      }
      if (mark.type === 'code') {
        code.push(node.text);
      }
    }
  }
  return {
    hrefs: hrefs.sort(),
    code: code.sort(),
    images: images.sort(),
    hardBreaks,
  };
}

function isEntirelyFenced(value: string): boolean {
  const trimmed = value.trim();
  return (trimmed.startsWith('```') || trimmed.startsWith('~~~')) && /\n(```|~~~)\s*$/.test(trimmed);
}

function multisetEqual(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Validates a model output against the source inline structure. The model may
 * change words but must not invent or drop links, code spans, images or line
 * breaks.
 */
export function validateInlineTranslation(source: InlineNode[], output: string): ValidationResult {
  const trimmed = output.trim();
  if (trimmed.length === 0) {
    if (source.length === 0) {
      return { ok: true, nodes: [] };
    }
    return { ok: false, reason: 'empty-output' };
  }
  if (isEntirelyFenced(trimmed)) {
    return { ok: false, reason: 'fenced-output' };
  }

  const sourceText = inlineToMarkdown(source).trim();
  const sourceLength = Math.max(1, sourceText.length);
  // Length heuristics are unreliable for very short labels and headings.
  if (sourceLength >= 10) {
    if (trimmed.length > sourceLength * 4) {
      return { ok: false, reason: 'too-long' };
    }
    if (trimmed.length < sourceLength * 0.25) {
      return { ok: false, reason: 'too-short' };
    }
  }

  const nodes = fromMarkdownInline(trimmed);
  const sourceParts = collect(source);
  const outputParts = collect(nodes);
  if (!multisetEqual(sourceParts.hrefs, outputParts.hrefs)) {
    return { ok: false, reason: 'link-mismatch' };
  }
  if (!multisetEqual(sourceParts.code, outputParts.code)) {
    return { ok: false, reason: 'code-mismatch' };
  }
  if (!multisetEqual(sourceParts.images, outputParts.images)) {
    return { ok: false, reason: 'image-mismatch' };
  }
  if (sourceParts.hardBreaks !== outputParts.hardBreaks) {
    return { ok: false, reason: 'break-mismatch' };
  }
  return { ok: true, nodes };
}
