import type { BilingualDocument } from './model';
import { createBlockId, ensureUniqueIds } from './ids';
import { normalizeUnknownBlocks, parseDocument, safeParseDocument } from './schema';
import { checkInvariants } from './invariants';

export class UnsupportedVersionError extends Error {
  constructor(public readonly version: unknown) {
    super(`Document version ${String(version)} is newer than this extension supports.`);
    this.name = 'UnsupportedVersionError';
  }
}

export class InvalidDocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDocumentError';
  }
}

export function migrate(raw: unknown): BilingualDocument {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new InvalidDocumentError('Document root must be an object.');
  }
  const record = { ...(raw as Record<string, unknown>) };
  const version = record.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new InvalidDocumentError('Document has no valid version.');
  }
  if (version > 1) {
    throw new UnsupportedVersionError(version);
  }

  const current = record;
  current.blocks = normalizeUnknownBlocks(current.blocks);
  const parsed = parseDocument(current);
  if (parsed.meta.primaryLang === parsed.meta.secondaryLang) {
    throw new InvalidDocumentError('Primary and secondary languages must differ.');
  }
  parsed.blocks = ensureUniqueIds(parsed.blocks).blocks;
  if (parsed.blocks.length === 0) {
    parsed.blocks.push({
      id: createBlockId(),
      type: 'paragraph',
      langs: {
        [parsed.meta.primaryLang]: { content: [], revision: 1, origin: 'import', derivedFrom: null },
      },
    });
  }
  const issues = checkInvariants(parsed);
  if (issues.length > 0) {
    throw new InvalidDocumentError(issues.map((issue) => issue.message).join('; '));
  }
  return parsed;
}

export function parseText(text: string): BilingualDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new InvalidDocumentError(error instanceof Error ? error.message : 'Invalid JSON.');
  }
  return migrate(raw);
}

export type DocumentValidation = { ok: true } | { ok: false; error: string };

/**
 * Checks that text can be written as a bilingual document without repairing
 * or normalizing it. Unlike `migrate`, this never adds or rewrites blocks.
 */
export function validateDocumentText(text: string): DocumentValidation {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Invalid JSON.' };
  }
  const parsed = safeParseDocument(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error };
  }
  const issues = checkInvariants(parsed.data);
  if (issues.length > 0) {
    return { ok: false, error: issues.map((issue) => issue.message).join('; ') };
  }
  return { ok: true };
}

export function createEmptyDocument(
  primaryLang: string,
  secondaryLang: string,
  now = new Date().toISOString(),
): BilingualDocument {
  const doc: BilingualDocument = {
    version: 1,
    meta: {
      primaryLang,
      secondaryLang,
      createdAt: now,
      updatedAt: now,
    },
    blocks: [],
  };
  return doc;
}

/** Creates a new document with one empty paragraph in the primary language. */
export function createStarterDocument(
  primaryLang: string,
  secondaryLang: string,
  now = new Date().toISOString(),
): BilingualDocument {
  const doc = createEmptyDocument(primaryLang, secondaryLang, now);
  doc.blocks.push({
    id: 'b_start',
    type: 'paragraph',
    langs: {
      [primaryLang]: { content: [], revision: 1, origin: 'import', derivedFrom: null },
    },
  });
  return doc;
}
