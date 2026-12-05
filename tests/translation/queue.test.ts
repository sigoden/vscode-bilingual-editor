import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslationQueue, type QueueStatus } from '../../src/translation/queue';
import { TranslationError } from '../../src/translation/errors';
import { buildPreparedRequest, sha256 } from '../../src/translation/units';
import { documentWith, slot } from '../factories';
import type { BilingualDocument } from '../../src/document/model';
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
    onResult: (p, r) => {
      results.push({ prepared: p, result: r });
    },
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

  it('bypasses and then refreshes the response cache for fresh jobs', async () => {
    const translate = vi.fn(async () => result('fresh'));
    const translator: Translator = { id: 'test', translate };
    const { queue, results } = makeQueue(translator, { debounceMs: 0 });

    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(1);

    queue.enqueue({
      unitId: 'b_one',
      targetLang: 'zh-CN',
      bypassCache: true,
      build: () => prepared('Hello'),
    });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);

    // The fresh result replaces the cached value, so a normal job hits it.
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(3);
    queue.dispose();
  });

  it('does not cache a result the consumer rejects', async () => {
    let calls = 0;
    const translate = vi.fn(async () => {
      calls += 1;
      return result(`T${calls}`);
    });
    const translator: Translator = { id: 'test', translate };
    const { queue, results } = makeQueue(translator, {
      debounceMs: 0,
      onResult: (p, r) => {
        results.push({ prepared: p, result: r });
        return r.target !== 'T1';
      },
    });

    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(1);

    // The rejected result is not cached, so the same request reaches the provider again.
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(2);
    expect(results.map((entry) => entry.result.target)).toEqual(['T1', 'T2']);
    queue.dispose();
  });

  it('caches a result the consumer accepts', async () => {
    const translate = vi.fn(async () => result('translated'));
    const translator: Translator = { id: 'test', translate };
    const { queue, results } = makeQueue(translator, {
      debounceMs: 0,
      onResult: (p, r) => {
        results.push({ prepared: p, result: r });
        return true;
      },
    });

    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(1);

    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(2);
    queue.dispose();
  });

  it('runs different rows of one table concurrently but supersedes a row edit', async () => {
    const resolvers: Array<() => void> = [];
    const translate = vi.fn(
      (request: Parameters<Translator['translate']>[0]) =>
        new Promise<TranslationResult>((resolve) => {
          resolvers.push(() => resolve(result(`T:${request.source}`)));
        }),
    );
    const translator: Translator = { id: 'test', translate };
    const { queue, results } = makeQueue(translator, { maxConcurrency: 2, debounceMs: 0 });

    queue.enqueue({
      unitId: 'b_row_1',
      targetLang: 'zh-CN',
      build: () => prepared('row one', 'b_row_1'),
    });
    queue.enqueue({
      unitId: 'b_row_2',
      targetLang: 'zh-CN',
      build: () => prepared('row two', 'b_row_2'),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(translate).toHaveBeenCalledTimes(2);

    // A second edit to the same row replaces its in-flight task.
    queue.enqueue({
      unitId: 'b_row_1',
      targetLang: 'zh-CN',
      build: () => prepared('row one edited', 'b_row_1'),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(translate).toHaveBeenCalledTimes(2);

    resolvers[0]?.();
    resolvers[1]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toHaveLength(1);
    expect(results[0]?.result.target).toBe('T:row two');
    expect(translate).toHaveBeenCalledTimes(3);

    resolvers[2]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toHaveLength(2);
    expect(results[1]?.result.target).toBe('T:row one edited');
    queue.dispose();
  });

  it('misses the response cache when only the read-only header changes', async () => {
    const translate = vi.fn(async () => result('translated'));
    const translator: Translator = { id: 'test', translate };
    const { queue, results } = makeQueue(translator, { debounceMs: 0 });

    const tableWithHeader = (header: string): BilingualDocument =>
      documentWith([
        {
          id: 'b_table',
          type: 'table',
          children: [
            {
              id: 'b_row_head',
              type: 'tableRow',
              children: [{ id: 'b_head_1', type: 'tableCell', attrs: { header: true }, langs: { en: slot(header) } }],
            },
            {
              id: 'b_row_body',
              type: 'tableRow',
              children: [{ id: 'b_body_1', type: 'tableCell', langs: { en: slot('Create a new document.') } }],
            },
          ],
        },
      ]);

    const first = buildPreparedRequest(tableWithHeader('Command'), 'b_row_body', 'en', 'zh-CN', 0);
    const second = buildPreparedRequest(tableWithHeader('Instructions'), 'b_row_body', 'en', 'zh-CN', 0);
    if (!first || !second) {
      throw new Error('No prepared request');
    }
    expect(first.request.source).toBe(second.request.source);
    expect(first.contextHash).not.toBe(second.contextHash);

    queue.enqueue({ unitId: 'b_row_body', targetLang: 'zh-CN', build: () => first });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(1);
    queue.enqueue({ unitId: 'b_row_body', targetLang: 'zh-CN', build: () => second });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(2);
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

  it('returns punctuation-only sources verbatim without calling the provider', async () => {
    const translate = vi.fn(async (request: Parameters<Translator['translate']>[0]) => result(`T:${request.source}`));
    const translator: Translator = { id: 'test', translate };
    const { queue, results, statuses } = makeQueue(translator, { debounceMs: 0 });

    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('!!!') });
    await vi.runAllTimersAsync();
    expect(translate).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
    expect(results[0]?.result).toMatchObject({ target: '!!!', providerId: 'passthrough' });
    expect(results[0]?.prepared.passthrough).toBe(true);
    expect(statuses.at(-1)?.status).toBe('done');

    // A later normal source still reaches the provider; no cache entry was poisoned.
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('Hello') });
    await vi.runAllTimersAsync();
    expect(translate).toHaveBeenCalledTimes(1);
    expect(results[1]?.result.target).toBe('T:Hello');
    expect(results[1]?.prepared.passthrough).toBeUndefined();
    queue.dispose();
  });

  it('still calls the provider when punctuation is mixed with letters, digits or non-ASCII text', async () => {
    const translate = vi.fn(async (request: Parameters<Translator['translate']>[0]) => result(`T:${request.source}`));
    const translator: Translator = { id: 'test', translate };
    const { queue } = makeQueue(translator, { debounceMs: 0 });

    for (const source of ['hi!', '123', '你好', '!a!']) {
      queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared(source) });
      await vi.runAllTimersAsync();
    }
    expect(translate).toHaveBeenCalledTimes(4);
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

  it('tracks batch progress and reports an accurate idle snapshot', async () => {
    const translate = vi.fn(async () => result('translated'));
    const translator: Translator = { id: 'test', translate };
    const idle: Array<{ running: number; pending: number; completed: number; total: number }> = [];
    const { queue } = makeQueue(translator, {
      debounceMs: 0,
      maxConcurrency: 1,
      onIdle: () => {
        idle.push({
          running: queue.runningCount,
          pending: queue.pendingCount,
          completed: queue.completedCount,
          total: queue.totalCount,
        });
      },
    });

    for (const unitId of ['b_one', 'b_two', 'b_three']) {
      queue.enqueue({ unitId, targetLang: 'zh-CN', build: () => prepared('Hello', unitId) });
    }
    expect(queue.totalCount).toBe(3);
    expect(queue.completedCount).toBe(0);

    await vi.runAllTimersAsync();
    expect(queue.completedCount).toBe(3);
    expect(queue.totalCount).toBe(3);
    expect(queue.failedCount).toBe(0);
    expect(queue.runningCount).toBe(0);
    expect(queue.pendingCount).toBe(0);
    expect(idle.at(-1)).toEqual({ running: 0, pending: 0, completed: 3, total: 3 });
    queue.dispose();
  });

  it('counts exhausted retries as failed but not successful retries', async () => {
    let calls = 0;
    const translate = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        throw new TranslationError('rate_limit', 'slow down', true);
      }
      return result('ok');
    });
    const translator: Translator = { id: 'test', translate };
    const { queue: retrying } = makeQueue(translator, { debounceMs: 0, retryCount: 1 });
    retrying.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared() });
    await vi.runAllTimersAsync();
    expect(retrying.completedCount).toBe(1);
    expect(retrying.totalCount).toBe(1);
    expect(retrying.failedCount).toBe(0);
    retrying.dispose();

    const failing = vi.fn(async () => {
      throw new TranslationError('invalid_output', 'bad request', false);
    });
    const { queue } = makeQueue({ id: 'test', translate: failing }, { debounceMs: 0 });
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared() });
    await vi.runAllTimersAsync();
    expect(queue.completedCount).toBe(1);
    expect(queue.totalCount).toBe(1);
    expect(queue.failedCount).toBe(1);
    queue.dispose();
  });

  it('keeps totals stable when superseding and resets for the next batch', async () => {
    const translate = vi.fn(async () => result('translated'));
    const translator: Translator = { id: 'test', translate };
    const { queue } = makeQueue(translator, { debounceMs: 100 });

    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('one', 'b_one') });
    queue.enqueue({ unitId: 'b_one', targetLang: 'zh-CN', build: () => prepared('one edited', 'b_one') });
    expect(queue.totalCount).toBe(1);
    await vi.runAllTimersAsync();
    expect(queue.completedCount).toBe(1);

    queue.enqueue({ unitId: 'b_two', targetLang: 'zh-CN', build: () => prepared('two', 'b_two') });
    expect(queue.totalCount).toBe(1);
    expect(queue.completedCount).toBe(0);
    await vi.runAllTimersAsync();

    queue.enqueue({ unitId: 'b_three', targetLang: 'zh-CN', build: () => prepared('three', 'b_three') });
    queue.enqueue({ unitId: 'b_four', targetLang: 'zh-CN', build: () => prepared('four', 'b_four') });
    queue.cancelAll();
    expect(queue.totalCount).toBe(0);
    expect(queue.completedCount).toBe(0);
    expect(queue.failedCount).toBe(0);
    queue.dispose();
  });
});
