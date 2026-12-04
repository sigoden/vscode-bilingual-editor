import type { BlockType, LangCode } from '../document/model';

export type TranslationUnitKind = 'leaf' | 'table' | 'table-row' | 'image-alt' | 'code-block';

export interface TableUnitMetadata {
  rowIndex: number;
  isHeader: boolean;
  headerBlockIds: string[];
}

export interface TranslationUnitRequest {
  id: string;
  kind: TranslationUnitKind;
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
  context: {
    title?: string;
    before: string[];
    after: string[];
    table?: { header: string; rowIndex: number; isHeader: boolean; columns: number };
  };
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

export type ProviderKind = 'openai-compatible' | 'mock';

export interface ProviderConfig {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  temperature: number;
  timeoutMs: number;
}

export interface TranslationUnit {
  id: string;
  kind: TranslationUnitKind;
  blockIds: string[];
  blockType: BlockType;
  attrs?: Record<string, unknown>;
  order: number;
  /** Host-only metadata used by the guard; it is never sent to providers. */
  table?: TableUnitMetadata;
}

export interface PreparedRequest {
  request: TranslationRequest;
  unit: TranslationUnit;
  sourceRevisions: number[];
  targetRevisions: number[];
  /** Explicit retranslation may overwrite manual target cells. */
  force?: boolean;
  /** Hash of read-only context; a header change misses the response cache. */
  contextHash?: string;
  /** The source needs no linguistic translation; the source text is the result. */
  passthrough?: boolean;
}
