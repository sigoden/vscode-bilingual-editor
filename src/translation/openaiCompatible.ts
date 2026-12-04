import { classifyHttpStatus, TranslationError } from './errors';
import { buildMessages } from './prompt';
import type { ProviderConfig, TranslationRequest, TranslationResult, Translator } from './translator';

interface ChatResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export interface OpenAICompatibleOptions {
  config: ProviderConfig;
  apiKey: string;
  fetchImpl?: typeof fetch;
}

function stripWholeFence(value: string, preserve: boolean): string {
  const trimmed = value.trim();
  const match = /^```[^\n]*\n([\s\S]*?)\n```$/.exec(trimmed);
  if (match?.[1] === undefined) {
    return value;
  }
  return preserve ? match[1] : match[1].trim();
}

function contentToString(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

export class OpenAICompatibleTranslator implements Translator {
  readonly id: string;

  constructor(private readonly options: OpenAICompatibleOptions) {
    const base = options.config.baseUrl.replace(/\/+$/, '');
    this.id = `openai-compatible:${base}:${options.config.model}`;
  }

  async translate(request: TranslationRequest, signal: AbortSignal): Promise<TranslationResult> {
    const started = Date.now();
    const baseUrl = this.options.config.baseUrl.replace(/\/+$/, '');
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const messages = buildMessages(request);

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.options.apiKey}`,
        },
        body: JSON.stringify({
          model: this.options.config.model,
          temperature: this.options.config.temperature,
          messages,
          stream: false,
        }),
        signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw error;
      }
      throw new TranslationError('network', 'Could not reach the translation provider.', true);
    }

    if (!response.ok) {
      throw classifyHttpStatus(response.status);
    }

    let payload: ChatResponse;
    try {
      payload = (await response.json()) as ChatResponse;
    } catch {
      throw new TranslationError('network', 'The provider returned malformed JSON.', true);
    }

    const content = contentToString(payload.choices?.[0]?.message?.content);
    if (!content.trim()) {
      throw new TranslationError('invalid_output', 'The provider returned an empty response.', false);
    }

    return {
      target: stripWholeFence(content, request.unit.kind === 'code-block'),
      usage: {
        inputTokens: payload.usage?.prompt_tokens,
        outputTokens: payload.usage?.completion_tokens,
      },
      latencyMs: Date.now() - started,
      providerId: this.id,
    };
  }
}
