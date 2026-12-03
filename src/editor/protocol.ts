import type {
  BlockNode,
  BlockStatus,
  BilingualDocument,
  LangCode,
  TranslationErrorCode,
} from '../document/model';
import type { EditOp } from '../document/patch';

export interface ProviderForm {
  kind: 'openai-compatible' | 'mock';
  baseUrl: string;
  model: string;
  temperature: number;
  timeoutMs: number;
}

export interface TranslationSettingsView {
  autoTranslate: boolean;
  debounceMs: number;
  maxConcurrency: number;
  contextBlocks: number;
  retryCount: number;
  retranslateAfterUndo: boolean;
}

export interface LanguageSettingsView {
  /** Empty means the user is asked when creating a document or importing Markdown. */
  primaryLang: string;
  secondLang: string;
}

export interface SettingsView {
  provider: ProviderForm;
  translation: TranslationSettingsView;
  language: LanguageSettingsView;
  ui: { showBlockBadges: boolean };
}

export interface ProviderState {
  configured: boolean;
  kind: 'openai-compatible' | 'mock';
  paused: boolean;
  reason?: string;
  hasApiKey: boolean;
}

export interface QueueState {
  running: number;
  maxConcurrency: number;
  pending: number;
}

export interface FocusHint {
  blockId: string;
  offset: number;
}

export type StateReason =
  | 'init'
  | 'external'
  | 'undo'
  | 'redo'
  | 'structural'
  | 'language'
  | 'revert'
  | 'conflict';

export interface BaseState {
  docRevision: number;
  statuses: Record<string, BlockStatus>;
  errors: Record<string, TranslationErrorCode>;
  dirty: boolean;
  invalid: boolean;
  readOnly: boolean;
  readOnlyReason?: string;
  canRevert: boolean;
  canUndo: boolean;
  provider: ProviderState;
  settings: SettingsView;
  queue: QueueState;
}

export interface InitMessage extends BaseState {
  type: 'init';
  document: BilingualDocument;
  fileName: string;
}

export interface StateMessage extends BaseState {
  type: 'state';
  document: BilingualDocument;
  reason: StateReason;
  skipLang?: LangCode;
  focus?: FocusHint;
}

export interface BlockUpdateMessage {
  type: 'blockUpdate';
  blocks: BlockNode[];
  docRevision: number;
  langs: LangCode[];
  reason: 'translation' | 'remote' | 'conflict' | 'mirror';
  statuses: Record<string, BlockStatus>;
  errors: Record<string, TranslationErrorCode>;
}

export interface AckMessage {
  type: 'ack';
  docRevision: number;
  rejected: string[];
}

export interface StatusMessage {
  type: 'status';
  statuses: Record<string, BlockStatus>;
  errors: Record<string, TranslationErrorCode>;
  dirty: boolean;
  provider: ProviderState;
  queue: QueueState;
}

export interface ConfigMessage {
  type: 'config';
  settings: SettingsView;
  provider: ProviderState;
}

export interface InvalidMessage {
  type: 'invalid';
  invalid: boolean;
  message: string;
  canRevert: boolean;
  canUndo: boolean;
}

export interface ToastMessage {
  type: 'toast';
  level: 'info' | 'warning' | 'error';
  message: string;
}

export interface TestResultMessage {
  type: 'testResult';
  ok: boolean;
  message: string;
}

export interface OpenSettingsMessage {
  type: 'openSettings';
}

export type HostMessage =
  | InitMessage
  | StateMessage
  | BlockUpdateMessage
  | AckMessage
  | StatusMessage
  | ConfigMessage
  | InvalidMessage
  | ToastMessage
  | TestResultMessage
  | OpenSettingsMessage;

export interface ReadyMessage {
  type: 'ready';
}

export interface EditMessage {
  type: 'edit';
  ops: EditOp[];
  docRevision: number;
  lang: LangCode;
}

export interface CommandMessage {
  type: 'command';
  command: 'undo' | 'redo';
}

export interface RetranslateMessage {
  type: 'retranslate';
  unitIds?: string[];
  all?: boolean;
  sourceLang?: LangCode;
  /** Ignore the response cache so the provider is called again. */
  fresh?: boolean;
}

export interface SetLanguagesMessage {
  type: 'setLanguages';
  primaryLang?: LangCode;
  secondaryLang?: LangCode;
}

export interface SaveSettingsMessage {
  type: 'settings';
  provider?: Partial<ProviderForm>;
  apiKey?: string;
  translation?: Partial<TranslationSettingsView>;
  language?: Partial<Pick<LanguageSettingsView, 'primaryLang' | 'secondLang'>>;
  ui?: Partial<SettingsView['ui']>;
}

export interface TestProviderMessage {
  type: 'testProvider';
  provider: ProviderForm;
  apiKey?: string;
}

export interface ResumeMessage {
  type: 'resume';
}

export interface RevertMessage {
  type: 'revert';
}

/** Loads updates from the recorded source Markdown into the primary side. */
export interface SyncFromMarkdownMessage {
  type: 'syncFromMarkdown';
}

export interface OpenAsTextMessage {
  type: 'openAsText';
}

export interface FocusBlockMessage {
  type: 'focusBlock';
  unitId: string;
  targetLang: LangCode;
}

export interface RequestStateMessage {
  type: 'requestState';
}

export interface CopySourceMessage {
  type: 'copySource';
  unitId: string;
  lang: LangCode;
}

export interface DismissBannerMessage {
  type: 'dismissBanner';
  id: string;
}

export type WebviewMessage =
  | ReadyMessage
  | EditMessage
  | CommandMessage
  | RetranslateMessage
  | SetLanguagesMessage
  | SaveSettingsMessage
  | TestProviderMessage
  | ResumeMessage
  | RevertMessage
  | OpenAsTextMessage
  | FocusBlockMessage
  | RequestStateMessage
  | CopySourceMessage
  | DismissBannerMessage
  | SyncFromMarkdownMessage;

export const VIEW_TYPE = 'bilingualEditor.editor';
