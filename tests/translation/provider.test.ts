import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAICompatibleTranslator } from '../../src/translation/openaiCompatible';
import type { ProviderConfig, TranslationRequest } from '../../src/translation/translator';

const config: ProviderConfig = {
  kind: 'openai-compatible',
  baseUrl: 'https://example.com/v1/',
  model: 'test-model',
  temperature: 0,
  timeoutMs: 5000,
  mockLatencyMs: 0,
  mockFailureRate: 0,
};

const request: TranslationRequest = {
  unit: { id: 'b_one', kind: 'leaf', blockIds: ['b_one'], blockType: 'paragraph' },
  sourceLang: 'en',
  targetLang: 'zh-CN',
  source: 'Hello',
  sourceRevision: 1,
  sourceHash: 'hash',
  context: { title: 'T', before: [], after: [] },
};

function translatorWith(fetchImpl: typeof fetch) {
  return new OpenAICompatibleTranslator({ config, apiKey: 'secret', fetchImpl });
}

describe('openai compatible provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends a chat completion and accepts array content', async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [{ type: 'text', text: '```\n你好\n```' }],
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 4 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const translator = translatorWith(fetchImpl);
    const result = await translator.translate(request, new AbortController().signal);
    expect(result.target).toBe('你好');
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 4 });

    const call = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call?.[0]).toBe('https://example.com/v1/chat/completions');
    const body = JSON.parse(String((call?.[1] as RequestInit).body));
    expect(body.model).toBe('test-model');
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[1].content).toContain('<source>');
  });

  it('maps authentication and rate limit errors', async () => {
    const auth = translatorWith(
      (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch,
    );
    await expect(auth.translate(request, new AbortController().signal)).rejects.toMatchObject({
      code: 'auth',
    });
    const rate = translatorWith(
      (async () => new Response('slow', { status: 429 })) as unknown as typeof fetch,
    );
    await expect(rate.translate(request, new AbortController().signal)).rejects.toMatchObject({
      code: 'rate_limit',
      retryable: true,
    });
    const server = translatorWith(
      (async () => new Response('boom', { status: 503 })) as unknown as typeof fetch,
    );
    await expect(server.translate(request, new AbortController().signal)).rejects.toMatchObject({
      code: 'network',
      retryable: true,
    });
  });

  it('maps malformed JSON to a network error', async () => {
    const translator = translatorWith(
      (async () =>
        new Response('not json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch,
    );
    await expect(translator.translate(request, new AbortController().signal)).rejects.toMatchObject({
      code: 'network',
    });
  });
});
