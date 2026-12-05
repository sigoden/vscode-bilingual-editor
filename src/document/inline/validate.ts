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

const MIN_LENGTH_RATIO = 0.1;
const MAX_LENGTH_RATIO = 8;
const MAX_CHECK_MIN_LENGTH = 10;

/** Counts non-whitespace code points so CJK and Latin text compare fairly. */
function contentLength(value: string): number {
  return [...value.replace(/\s+/gu, '')].length;
}

/**
 * Length heuristics catch degenerate output such as a one-word summary or an
 * added preface. They must not reject terse translations: CJK text is often
 * much shorter than its source, so the lower bound is an absolute floor with
 * a low ratio. The upper bound is deliberately loose because the 4x ratio does
 * not hold for CJK -> Latin translations; 8x still rejects obvious summaries
 * or prefaces (for example 500 characters for a 19-character source). Both
 * bounds count non-whitespace code points.
 */
export function checkLengthDeviation(
  source: string,
  output: string,
): 'too-long' | 'too-short' | null {
  const sourceLength = contentLength(source);
  if (sourceLength === 0) {
    return null;
  }
  const minimum = Math.min(sourceLength, Math.max(2, Math.ceil(sourceLength * MIN_LENGTH_RATIO)));
  if (contentLength(output) < minimum) {
    return 'too-short';
  }
  if (sourceLength >= MAX_CHECK_MIN_LENGTH && contentLength(output) > sourceLength * MAX_LENGTH_RATIO) {
    return 'too-long';
  }
  return null;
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

  const lengthIssue = checkLengthDeviation(inlineToMarkdown(source), trimmed);
  if (lengthIssue) {
    return { ok: false, reason: lengthIssue };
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
