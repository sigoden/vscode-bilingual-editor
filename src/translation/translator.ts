import type { BlockType, LangCode } from '../document/model';

export interface TranslationUnitRequest {
  id: string;
  kind: 'leaf' | 'table' | 'image-alt';
  blockIds: string[];
  blockType: BlockType;
  attrs?: Record<string, unknown>;
}

export interface TranslationRequest {
  unit: TranslationUnitRequest;
  sourceLang: LangCode;
  targetLang: LangCode;
  source: string;
  sourceRevision: number;
  sourceHash: string;
  context: { title?: string; before: string[]; after: string[] };
  correction?: string;
}

export interface TranslationResult {
  target: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  latencyMs: number;
  providerId: string;
}

export interface Translator {
  readonly id: string;
  translate(request: TranslationRequest, signal: AbortSignal): Promise<TranslationResult>;
}

export interface ProviderConfig {
  kind: 'openai-compatible' | 'mock';
  baseUrl: string;
  model: string;
  temperature: number;
  timeoutMs: number;
  mockLatencyMs: number;
  mockFailureRate: number;
}

export interface TranslationUnit {
  id: string;
  kind: 'leaf' | 'table' | 'image-alt';
  blockIds: string[];
  blockType: BlockType;
  attrs?: Record<string, unknown>;
  order: number;
}

export interface PreparedRequest {
  request: TranslationRequest;
  unit: TranslationUnit;
  sourceRevisions: number[];
  targetRevisions: number[];
}
