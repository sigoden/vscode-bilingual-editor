import type { TranslationErrorCode } from '../document/model';

export class TranslationError extends Error {
  constructor(
    public readonly code: TranslationErrorCode,
    message: string,
    public readonly retryable = false,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'TranslationError';
  }
}

export function isRetryable(code: TranslationErrorCode): boolean {
  return code === 'rate_limit' || code === 'timeout' || code === 'network';
}

export function classifyHttpStatus(status: number): TranslationError {
  if (status === 401 || status === 403) {
    return new TranslationError('auth', 'Provider rejected the credentials.', false, status);
  }
  if (status === 429) {
    return new TranslationError('rate_limit', 'Provider rate limit reached.', true, status);
  }
  if (status >= 500) {
    return new TranslationError('network', `Provider returned ${status}.`, true, status);
  }
  return new TranslationError('unknown', `Provider returned ${status}.`, false, status);
}

export function toTranslationError(error: unknown): TranslationError {
  if (error instanceof TranslationError) {
    return error;
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError') {
      return new TranslationError('cancelled', 'Translation was cancelled.', false);
    }
    if (/timeout|timed out/i.test(error.message)) {
      return new TranslationError('timeout', 'Translation timed out.', true);
    }
    return new TranslationError('unknown', error.message, false);
  }
  return new TranslationError('unknown', String(error), false);
}

export const ERROR_MESSAGES: Record<TranslationErrorCode, string> = {
  not_configured: 'Translation is not configured.',
  auth: 'The provider rejected the API key.',
  rate_limit: 'The provider is rate limiting requests.',
  timeout: 'The translation request timed out.',
  network: 'The provider could not be reached.',
  invalid_output: 'The provider returned invalid output. The previous translation was kept.',
  too_large: 'This block is too large to translate in one request.',
  cancelled: 'Translation was cancelled.',
  unknown: 'Translation failed for an unknown reason.',
};
