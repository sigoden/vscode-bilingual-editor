import type { BilingualDocument } from '../document/model';
import { parseText } from '../document/migration';

/**
 * Restores a recorded snapshot. The parsed document keeps every block id,
 * slot revision and derivation link exactly as it was recorded, so undo and
 * redo never have to reconstruct state from the current model.
 */
export function restoreSnapshot(
  text: string,
  docRevision: number,
): { model: BilingualDocument; docRevision: number } {
  return { model: parseText(text), docRevision: docRevision + 1 };
}

/** An accepted edit batch advances the document revision exactly once. */
export function revisionAfterBatch(docRevision: number, accepted: number): number {
  return accepted > 0 ? docRevision + 1 : docRevision;
}
