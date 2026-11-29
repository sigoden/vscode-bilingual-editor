import { changedSpanRatio, minimalEdit } from '../utils/diff';

export type Eol = '\n' | '\r\n';

/**
 * Rewrites line breaks to the document's end-of-line sequence. VS Code
 * normalizes inserted line breaks to the document EOL, so the persistence
 * baseline and the edit offsets must use the same sequence.
 */
export function adaptEol(text: string, eol: Eol): string {
  return text.replace(/\r?\n/g, eol);
}

export interface PersistenceEdit {
  start: number;
  end: number;
  replacement: string;
  full: boolean;
}

/**
 * Plans a single replacement that turns `current` into `next`. A large change
 * replaces the whole document so stale offsets cannot leak into the edit.
 */
export function planPersistenceEdit(current: string, next: string): PersistenceEdit | null {
  if (current === next) {
    return null;
  }
  const edit = minimalEdit(current, next);
  if (!edit) {
    return null;
  }
  const ratio = changedSpanRatio(edit, current.length);
  if (ratio > 0.6) {
    return { start: 0, end: current.length, replacement: next, full: true };
  }
  return { start: edit.start, end: edit.end, replacement: edit.text, full: false };
}
