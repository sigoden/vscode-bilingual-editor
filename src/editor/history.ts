/**
 * Snapshot history for a bilingual document. Every entry is a complete,
 * validated document text, so undo and redo restore ids, revisions, content
 * and translation links together.
 */
export class DocumentHistory {
  private past: string[] = [];
  private future: string[] = [];

  constructor(private readonly limit = 100) {}

  /** Forgets all history, for example after an external edit was adopted. */
  reset(): void {
    this.past = [];
    this.future = [];
  }

  /** Records the text that was on disk before a successful write. */
  record(previous: string): void {
    if (previous.length === 0) {
      return;
    }
    if (this.past[this.past.length - 1] === previous) {
      return;
    }
    this.past.push(previous);
    if (this.past.length > this.limit) {
      this.past.shift();
    }
    this.future = [];
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Returns the state to restore and remembers `current` for redo. */
  undo(current: string): string | undefined {
    const target = this.past.pop();
    if (target === undefined) {
      return undefined;
    }
    this.future.push(current);
    if (this.future.length > this.limit) {
      this.future.shift();
    }
    return target;
  }

  /** Returns the state to restore and remembers `current` for undo. */
  redo(current: string): string | undefined {
    const target = this.future.pop();
    if (target === undefined) {
      return undefined;
    }
    this.past.push(current);
    if (this.past.length > this.limit) {
      this.past.shift();
    }
    return target;
  }
}
