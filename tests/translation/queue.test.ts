import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslationQueue, type QueueStatus } from '../../src/translation/queue';
import { TranslationError } from '../../src/translation/errors';
import { sha256 } from '../../src/translation/units';
import type { PreparedRequest, TranslationResult, Translator } from '../../src/translation/translator';

function prepared(source = 'Hello', unitId = 'b_one'): PreparedRequest {
  return {
    request: {
      unit: { id: unitId, kind: 'leaf', blockIds: [unitId], blockType: 'paragraph' },
      sourceLang: 'en',
      targetLang: 'zh-CN',
      source,
      sourceRevision: 1,
      sourceHash: sha256(source),
      context: { title: 'T', before: [], after: [] },
    },
    unit: { id: unitId, kind: 'leaf', blockIds: [unitId], blockType: 'paragraph', order: 0 },
    sourceRevisions: [1],
    targetRevisions: [0],
  };
}

function result(target: string): TranslationResult {
  return { target, latencyMs: 0, providerId: 'test' };
}

function makeQueue(
  translator: Translator,
  overrides: Partial<ConstructorParameters<typeof TranslationQueue>[0]> = {},
) {
  const statuses: Array<{ unitId: string; targetLang: string; status: QueueStatus }> = [];
  const results: Array<{ prepared: PreparedRequest; result: TranslationResult }> = [];
  const queue = new TranslationQueue({
    translator,
    maxConcurrency: 2,
    timeoutMs: 5000,
    debounceMs: 300,
    retryCount: 0,
    providerFingerprint: 'test',
    onStatus: (unitId, targetLang, status) => statuses.push({ unitId, targetLang, status }),
    onResult: (p, r) => results.push({ prepared: p, result: r }),
    ...overrides,
  });
  return { queue, statuses, results };
}

describe('translation queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces and applies the latest request only', async () => {
    const translate = vi.fn(async (request: Parameters<Translator['translate']>[0]) => result(`T:${request.source}`));
    const translator: Translator = { id: 'test', translate };
    const first = prepared('one');
    const second = prepared('two');
    const { queue, results } = makeQueue(translator);

    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => first });
    await vi.advanceTimersByTimeAsync(100);
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => second });
    await vi.advanceTimersByTimeAsync(299);
    expect(translate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate.mock.calls[0]?.[0].source).toBe('two');
    await vi.runAllTimersAsync();
    expect(results).toHaveLength(1);
    expect(results[0]?.result.target).toBe('T:two');
    queue.dispose();
  });

  it('enforces the concurrency limit', async () => {
    const resolvers: Array<(value: TranslationResult) => void> = [];
    const translate = vi.fn(
      () =>
        new Promise<TranslationResult>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const translator: Translator = { id: 'test', translate };
    const { queue } = makeQueue(translator, { maxConcurrency: 1, debounceMs: 0 });

    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('one', 'b_one') });
    queue.enqueue({ unitId: 'b_two', targetLang: 'zh-CN', build: () => prepared('two', 'b_two') });
    await vi.advanceTimersByTimeAsync(0);
    expect(translate).toHaveBeenCalledTimes(1);
    resolvers[0]?.(result('a'));
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(translate).toHaveBeenCalledTimes(2);
    resolvers[1]?.(result('b'));
    await Promise.resolve();
    queue.dispose();
  });

  it('serves duplicate requests from the response cache', async () => {
    const translate = vi.fn(async () => result('translated'));
    const translator: Translator = { id: 'test', translate };
    const { queue, results } = makeQueue(translator, { debounceMs: 0 });
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(1);
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(2);
    expect(results[1]?.result.target).toBe('translated');
    queue.dispose();
  });

  it('retries retryable failures with backoff', async () => {
    let calls = 0;
    const translate = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        throw new TranslationError('rate_limit', 'slow down', true, 429);
      }
      return result('ok');
    });
    const translator: Translator = { id: 'test', translate };
    const { queue, results } = makeQueue(translator, { debounceMs: 0, retryCount: 1 });
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared() });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(2);
    expect(results[0]?.result.target).toBe('ok');
    queue.dispose();
  });

  it('pauses the queue after an authentication failure', async () => {
    const translate = vi.fn(async () => {
      throw new TranslationError('auth', 'bad key', false, 401);
    });
    const translator: Translator = { id: 'test', translate };
    const states: boolean[] = [];
    const { queue } = makeQueue(translator, {
      debounceMs: 0,
      onCircuitChange: (state) => states.push(state.paused),
    });
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared() });
    await vi.runAllTimersAsync();
    expect(queue.circuitState.paused).toBe(true);
    expect(states).toContain(true);
    queue.resume();
    expect(queue.circuitState.paused).toBe(false);
    queue.dispose();
  });
});
