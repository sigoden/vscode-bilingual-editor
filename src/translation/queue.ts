import { CircuitBreaker, type CircuitState } from './circuitBreaker';
import { toTranslationError, TranslationError } from './errors';
import type { PreparedRequest, TranslationResult, Translator } from './translator';
import { isPassthroughSource } from './units';

export type QueueStatus = 'pending' | 'translating' | 'done' | 'error';

export interface QueueJob {
  unitId: string;
  targetLang: string;
  priority?: number;
  debounceMs?: number;
  /** Skip the response cache, but still store the new result. */
  bypassCache?: boolean;
  build: () => PreparedRequest | null;
}

interface Task {
  key: string;
  seq: number;
  unitId: string;
  targetLang: string;
  priority: number;
  bypassCache: boolean;
  build: () => PreparedRequest | null;
  timer?: ReturnType<typeof setTimeout>;
  controller?: AbortController;
  running: boolean;
  attempt: number;
  queuedAt: number;
  superseded: boolean;
  timedOut: boolean;
}

export interface QueueOptions {
  translator: Translator;
  maxConcurrency: number;
  timeoutMs: number;
  debounceMs: number;
  retryCount: number;
  providerFingerprint?: string;
  cacheSize?: number;
  onStatus: (unitId: string, targetLang: string, status: QueueStatus, error?: TranslationError) => void;
  /**
   * Returns `false` when the result was not accepted, so it must not be cached;
   * `true` or `undefined` cache it so existing callers keep their behavior.
   */
  onResult: (prepared: PreparedRequest, result: TranslationResult, taskId: number) => boolean | void;
  onError?: (unitId: string, targetLang: string, error: TranslationError) => void;
  onCircuitChange?: (state: CircuitState) => void;
  /** Fired once whenever the queue settles back to no running or pending work. */
  onIdle?: () => void;
}

interface CachedResult {
  target: string;
  usage?: TranslationResult['usage'];
  providerId: string;
}

export class TranslationQueue {
  private readonly tasks = new Map<string, Task>();
  private readonly cache = new Map<string, CachedResult>();
  private readonly breaker: CircuitBreaker;
  private readonly cacheSize: number;
  private sequence = 0;
  private running = 0;
  private disposed = false;
  private paused = false;
  private pumpQueued = false;
  private circuitReason: string | undefined;
  private batchCompleted = 0;
  private batchTotal = 0;
  private batchFailed = 0;

  constructor(private readonly options: QueueOptions) {
    this.cacheSize = options.cacheSize ?? 500;
    this.breaker = new CircuitBreaker(3, (state) => {
      this.paused = state.paused;
      this.circuitReason = state.reason;
      options.onCircuitChange?.(state);
      if (!state.paused) {
        this.pump();
      }
    });
  }

  get circuitState(): CircuitState {
    return { paused: this.paused, ...(this.circuitReason ? { reason: this.circuitReason } : {}) };
  }

  get runningCount(): number {
    return this.running;
  }

  get maxConcurrency(): number {
    return this.options.maxConcurrency;
  }

  get pendingCount(): number {
    return [...this.tasks.values()].filter((task) => !task.running).length;
  }

  /** Work items finished in the current batch, including final failures. */
  get completedCount(): number {
    return this.batchCompleted;
  }

  /**
   * High-water mark of work items seen in the current batch. It may grow while
   * new work joins, but never drops mid-batch, so progress cannot exceed 100%.
   */
  get totalCount(): number {
    return this.batchTotal;
  }

  /** Work items that exhausted their retries in the current batch. */
  get failedCount(): number {
    return this.batchFailed;
  }

  enqueue(job: QueueJob): number {
    if (this.disposed) {
      return -1;
    }
    if (this.running === 0 && this.tasks.size === 0) {
      this.resetProgress();
    }
    const key = this.key(job.unitId, job.targetLang);
    const existing = this.tasks.get(key);
    if (existing) {
      existing.superseded = true;
      if (existing.timer) {
        clearTimeout(existing.timer);
      }
      existing.controller?.abort();
    }
    this.sequence += 1;
    const task: Task = {
      key,
      seq: this.sequence,
      unitId: job.unitId,
      targetLang: job.targetLang,
      priority: job.priority ?? 0,
      bypassCache: job.bypassCache ?? false,
      build: job.build,
      running: false,
      attempt: 0,
      queuedAt: Date.now(),
      superseded: false,
      timedOut: false,
    };
    this.tasks.set(key, task);
    this.raiseTotal();
    this.options.onStatus(job.unitId, job.targetLang, 'pending');
    const debounce = job.debounceMs ?? this.options.debounceMs;
    task.timer = setTimeout(() => {
      task.timer = undefined;
      this.pump();
    }, Math.max(0, debounce));
    return task.seq;
  }

  setPriority(unitId: string, targetLang: string, priority: number): void {
    const task = this.tasks.get(this.key(unitId, targetLang));
    if (task) {
      task.priority = priority;
    }
  }

  cancel(unitId: string, targetLang: string): void {
    const key = this.key(unitId, targetLang);
    const task = this.tasks.get(key);
    if (!task) {
      return;
    }
    task.superseded = true;
    if (task.timer) {
      clearTimeout(task.timer);
    }
    task.controller?.abort();
    this.tasks.delete(key);
    this.batchCompleted += 1;
    this.options.onStatus(unitId, targetLang, 'done');
    this.settle();
  }

  cancelAll(): void {
    for (const task of this.tasks.values()) {
      task.superseded = true;
      if (task.timer) {
        clearTimeout(task.timer);
      }
      task.controller?.abort();
    }
    this.tasks.clear();
    this.resetProgress();
    if (!this.disposed) {
      this.options.onIdle?.();
    }
  }

  resume(): void {
    this.breaker.resume();
    this.paused = false;
    this.circuitReason = undefined;
    this.pump();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelAll();
  }

  private key(unitId: string, targetLang: string): string {
    return `${unitId}|${targetLang}`;
  }

  private pump(): void {
    if (this.disposed || this.paused || this.pumpQueued) {
      return;
    }
    this.pumpQueued = true;
    queueMicrotask(() => {
      this.pumpQueued = false;
      if (this.disposed || this.paused) {
        return;
      }
      const ready = [...this.tasks.values()]
        .filter((task) => !task.running && !task.timer && !task.superseded)
        .sort((a, b) => b.priority - a.priority || a.queuedAt - b.queuedAt);
      while (this.running < this.options.maxConcurrency && ready.length > 0) {
        const task = ready.shift();
        if (task) {
          void this.run(task);
        }
      }
    });
  }

  private async run(task: Task): Promise<void> {
    if (this.disposed || task.superseded) {
      return;
    }
    task.running = true;
    this.running += 1;
    this.options.onStatus(task.unitId, task.targetLang, 'translating');
    try {
      let prepared: PreparedRequest | null;
      try {
        prepared = task.build();
      } catch (error) {
        this.finishTask(task, toTranslationError(error));
        return;
      }
      if (!prepared) {
        this.completeTask(task, true);
        return;
      }

      if (isPassthroughSource(prepared.request.source)) {
        const passthrough: PreparedRequest = { ...prepared, passthrough: true };
        const result: TranslationResult = {
          target: prepared.request.source,
          latencyMs: 0,
          providerId: 'passthrough',
        };
        this.options.onResult(passthrough, result, task.seq);
        this.completeTask(task, true);
        return;
      }

      const cacheKey = this.cacheKey(prepared);
      const cached = task.bypassCache ? undefined : this.getCached(cacheKey);
      if (cached) {
        const result: TranslationResult = {
          target: cached.target,
          usage: cached.usage,
          latencyMs: 0,
          providerId: cached.providerId,
        };
        this.options.onResult(prepared, result, task.seq);
        this.completeTask(task, true);
        return;
      }

      const controller = new AbortController();
      task.controller = controller;
      const timeout = setTimeout(() => {
        task.timedOut = true;
        controller.abort();
      }, this.options.timeoutMs);

      try {
        const result = await this.options.translator.translate(prepared.request, controller.signal);
        if (this.isLatest(task) && !task.superseded && !this.disposed) {
          const accepted = this.options.onResult(prepared, result, task.seq);
          if (accepted !== false) {
            this.setCached(cacheKey, result);
          }
          this.breaker.recordSuccess();
          this.completeTask(task, true);
        }
      } catch (error) {
        if (!this.isLatest(task) || task.superseded || this.disposed) {
          this.completeTask(task, false);
        } else {
          let translated = toTranslationError(error);
          if (task.timedOut && (translated.code === 'cancelled' || translated.code === 'timeout')) {
            translated = new TranslationError('timeout', 'Translation timed out.', true);
          }
          if (translated.retryable && task.attempt < this.options.retryCount) {
            task.attempt += 1;
            task.running = false;
            task.controller = undefined;
            this.options.onStatus(task.unitId, task.targetLang, 'pending');
            const backoff = Math.min(8000, 250 * 2 ** task.attempt) + Math.floor(Math.random() * 100);
            task.timer = setTimeout(() => {
              task.timer = undefined;
              this.pump();
            }, backoff);
          } else {
            this.finishTask(task, translated);
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } finally {
      this.running -= 1;
      this.pump();
      this.settle();
    }
  }

  private isLatest(task: Task): boolean {
    return this.tasks.get(task.key) === task;
  }

  private completeTask(task: Task, success: boolean): void {
    if (this.tasks.get(task.key) === task) {
      this.tasks.delete(task.key);
      if (success) {
        this.batchCompleted += 1;
        this.options.onStatus(task.unitId, task.targetLang, 'done');
      }
    }
    task.running = false;
    task.controller = undefined;
  }

  private finishTask(task: Task, error: TranslationError): void {
    task.running = false;
    task.controller = undefined;
    const latest = this.tasks.get(task.key) === task;
    if (latest) {
      this.tasks.delete(task.key);
    }
    if (error.code !== 'cancelled') {
      if (latest) {
        this.batchCompleted += 1;
        this.batchFailed += 1;
      }
      this.options.onStatus(task.unitId, task.targetLang, 'error', error);
      this.options.onError?.(task.unitId, task.targetLang, error);
      this.breaker.recordFailure(error.code);
    } else {
      this.options.onStatus(task.unitId, task.targetLang, 'done');
    }
  }

  private raiseTotal(): void {
    const active = this.batchCompleted + this.tasks.size;
    if (active > this.batchTotal) {
      this.batchTotal = active;
    }
  }

  private resetProgress(): void {
    this.batchCompleted = 0;
    this.batchTotal = 0;
    this.batchFailed = 0;
  }

  /** Notifies once no work remains, leaving the final batch counts for the UI. */
  private settle(): void {
    if (this.disposed || this.running > 0 || this.tasks.size > 0) {
      return;
    }
    this.options.onIdle?.();
  }

  private cacheKey(prepared: PreparedRequest): string {
    const fingerprint = this.options.providerFingerprint ?? this.options.translator.id;
    return `${prepared.unit.kind}|${prepared.request.sourceHash}|${prepared.contextHash ?? ''}|${prepared.request.sourceLang}|${prepared.request.targetLang}|${fingerprint}`;
  }

  private getCached(key: string): CachedResult | undefined {
    const value = this.cache.get(key);
    if (!value) {
      return undefined;
    }
    this.cache.delete(key);
    this.cache.set(key, value);
    return value;
  }

  private setCached(key: string, result: TranslationResult): void {
    this.cache.delete(key);
    this.cache.set(key, {
      target: result.target,
      ...(result.usage ? { usage: result.usage } : {}),
      providerId: result.providerId,
    });
    while (this.cache.size > this.cacheSize) {
      const first = this.cache.keys().next();
      if (first.done) {
        break;
      }
      this.cache.delete(first.value);
    }
  }
}
