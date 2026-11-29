import { MockTranslator } from './mock';
import { OpenAICompatibleTranslator } from './openaiCompatible';
import type { ProviderConfig, Translator } from './translator';

export function isProviderConfigured(config: ProviderConfig, apiKey: string | undefined): boolean {
  if (config.kind === 'mock') {
    return true;
  }
  return !!(config.baseUrl.trim() && config.model.trim() && apiKey);
}

export function createTranslator(config: ProviderConfig, apiKey: string | undefined): Translator | null {
  if (!isProviderConfigured(config, apiKey)) {
    return null;
  }
  if (config.kind === 'mock') {
    return new MockTranslator({
      latencyMs: config.mockLatencyMs,
      failureRate: config.mockFailureRate,
    });
  }
  return new OpenAICompatibleTranslator({
    config,
    apiKey: apiKey ?? '',
  });
}
