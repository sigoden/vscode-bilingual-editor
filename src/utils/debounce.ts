export class Debouncer {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending = false;

  constructor(
    private readonly delayMs: number,
    private readonly run: () => void | Promise<void>,
  ) {}

  schedule(): void {
    this.pending = true;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, this.delayMs);
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (!this.pending) {
      return;
    }
    this.pending = false;
    await this.run();
  }

  /** Cancels a pending run and reports whether one was scheduled. */
  consume(): boolean {
    const wasPending = this.pending;
    this.cancel();
    return wasPending;
  }

  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.pending = false;
  }

  dispose(): void {
    this.cancel();
  }
}
