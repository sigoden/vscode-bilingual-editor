import type { RuntimeBlockState } from '../document/status';

/** Bookkeeping for in-flight translation work, separate from session orchestration. */
export class TranslationState {
  readonly runtime = new Map<string, RuntimeBlockState>();
  readonly latestTask = new Map<string, number>();
  readonly invalidRetries = new Map<string, number>();

  key(unitId: string, lang: string): string {
    return `${unitId}|${lang}`;
  }

  /** Worst status across both languages of a unit. */
  statusForUnit(unitId: string, langs: readonly [string, string]): RuntimeBlockState | undefined {
    const states = langs
      .map((lang) => this.runtime.get(this.key(unitId, lang)))
      .filter((state): state is RuntimeBlockState => state !== undefined);
    for (const status of ['error', 'translating', 'pending'] as const) {
      const found = states.find((state) => state.status === status);
      if (found) {
        return found;
      }
    }
    return undefined;
  }

  clear(): void {
    this.runtime.clear();
    this.latestTask.clear();
    this.invalidRetries.clear();
  }
}
