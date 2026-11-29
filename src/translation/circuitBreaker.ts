import type { TranslationErrorCode } from '../document/model';

export interface CircuitState {
  paused: boolean;
  reason?: string;
}

export class CircuitBreaker {
  private paused = false;
  private reason: string | undefined;
  private lastCode: TranslationErrorCode | undefined;
  private consecutive = 0;

  constructor(
    private readonly threshold = 3,
    private readonly onChange: (state: CircuitState) => void = () => undefined,
  ) {}

  get state(): CircuitState {
    return this.reason === undefined ? { paused: this.paused } : { paused: this.paused, reason: this.reason };
  }

  recordSuccess(): void {
    this.consecutive = 0;
    this.lastCode = undefined;
  }

  recordFailure(code: TranslationErrorCode): boolean {
    if (code === 'auth') {
      this.trip('Authentication failed. Check the API key and provider settings.');
      return true;
    }
    if (this.lastCode === code) {
      this.consecutive += 1;
    } else {
      this.lastCode = code;
      this.consecutive = 1;
    }
    if (this.consecutive >= this.threshold) {
      this.trip(`${this.threshold} consecutive ${code} failures.`);
      return true;
    }
    return false;
  }

  private trip(reason: string): void {
    if (this.paused) {
      return;
    }
    this.paused = true;
    this.reason = reason;
    this.onChange(this.state);
  }

  resume(): void {
    if (!this.paused) {
      return;
    }
    this.paused = false;
    this.reason = undefined;
    this.consecutive = 0;
    this.lastCode = undefined;
    this.onChange(this.state);
  }

  reset(): void {
    this.paused = false;
    this.reason = undefined;
    this.consecutive = 0;
    this.lastCode = undefined;
  }
}
