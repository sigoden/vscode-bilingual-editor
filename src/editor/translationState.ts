import type { TranslationErrorCode } from '../document/model';
import type { RuntimeBlockState } from '../document/status';

export interface FailedTranslationTask {
  unitId: string;
  targetLang: string;
  error?: TranslationErrorCode;
}

/** Bookkeeping for in-flight translation work, separate from session orchestration. */
export class TranslationState {
  readonly runtime = new Map<string, RuntimeBlockState>();
  readonly latestTask = new Map<string, number>();
  readonly invalidRetries = new Map<string, number>();

  key(unitId: string, lang: string): string {
    return `${unitId}|${lang}`;
  }

  /** Runtime failures, decoded from the `unitId|targetLang` keys. */
  failedTasks(): FailedTranslationTask[] {
    const failures: FailedTranslationTask[] = [];
    for (const [key, state] of this.runtime) {
      if (state.status !== 'error') {
        continue;
      }
      const separator = key.lastIndexOf('|');
      if (separator <= 0 || separator === key.length - 1) {
        continue;
      }
      failures.push({
        unitId: key.slice(0, separator),
        targetLang: key.slice(separator + 1),
        ...(state.error ? { error: state.error } : {}),
      });
    }
    return failures;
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
