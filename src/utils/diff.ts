export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

/**
 * Computes a single replacement that transforms `current` into `next` using
 * a common prefix and suffix scan. Returns null when the texts are identical.
 */
export function minimalEdit(current: string, next: string): TextEdit | null {
  if (current === next) {
    return null;
  }
  let start = 0;
  const max = Math.min(current.length, next.length);
  while (start < max && current[start] === next[start]) {
    start += 1;
  }
  let endCurrent = current.length;
  let endNext = next.length;
  while (endCurrent > start && endNext > start && current[endCurrent - 1] === next[endNext - 1]) {
    endCurrent -= 1;
    endNext -= 1;
  }
  return {
    start,
    end: endCurrent,
    text: next.slice(start, endNext),
  };
}

export function changedSpanRatio(edit: TextEdit, textLength: number): number {
  if (textLength === 0) {
    return 1;
  }
  const removed = edit.end - edit.start;
  const added = edit.text.length;
  return Math.max(removed, added) / Math.max(1, textLength);
}
