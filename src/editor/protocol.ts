import type {
  BlockNode,
  BlockStatus,
  BilingualDocument,
  LangCode,
  TranslationErrorCode,
} from '../document/model';
import type { EditOp } from '../document/patch';
import type { ProviderConfig, ProviderKind } from '../translation/translator';

export type ProviderForm = ProviderConfig;

export interface TranslationSettingsView {
  autoTranslateOnEdit: boolean;
  debounceMs: number;
  maxConcurrency: number;
  contextBlocks: number;
  retryCount: number;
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
  kind: ProviderKind;
  paused: boolean;
  reason?: string;
  hasApiKey: boolean;
}

export interface QueueState {
  running: number;
  maxConcurrency: number;
  pending: number;
  /** Work items finished in the current translation batch, including failures. */
  completed: number;
  /** High-water mark of work items seen in the current batch. Zero means no batch. */
  total: number;
  /** Work items that exhausted their retries in the current batch. */
  failed: number;
}

export type StateReason =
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
}

export interface StateMessage extends BaseState {
  type: 'state';
  document: BilingualDocument;
  reason: StateReason;
  skipLang?: LangCode;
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
}

export interface StatusMessage {
  type: 'status';
  statuses: Record<string, BlockStatus>;
  errors: Record<string, TranslationErrorCode>;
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

/**
 * The host decides whether a request may overwrite a manual target:
 * `all` is non-forcing (manual translations are preserved), while `unitIds`
 * requests (block menu, write-back, badge) are explicit and forcing.
 */
export interface RetranslateMessage {
  type: 'retranslate';
  unitIds?: string[];
  all?: boolean;
  sourceLang?: LangCode;
  /** Ignore the response cache so the provider is called again. */
  fresh?: boolean;
}

/**
 * Re-queues units whose target is empty or stale for the current language pair.
 * Unlike `retranslate` with unitIds, this is non-forcing: manually edited
 * targets are preserved.
 */
export interface TranslateMissingMessage {
  type: 'translateMissing';
}

/**
 * Retries units whose last translation attempt failed in this session.
 * Unlike `translateMissing`, this is driven by runtime failures, so a failed
 * refresh of an otherwise current target is retried too. The action is explicit,
 * so it may replace the target that the failed request was asked to write.
 */
export interface RetryFailedMessage {
  type: 'retryFailed';
}

export interface SetLanguagesMessage {
  type: 'setLanguages';
  primaryLang?: LangCode;
  secondaryLang?: LangCode;
}

export interface SwapLanguagesMessage {
  type: 'swapLanguages';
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

/** Saves one side of the document as Markdown through the host save dialog. */
export interface ExportMarkdownMessage {
  type: 'exportMarkdown';
  which: 'primary' | 'secondary';
}

export interface OpenAsTextMessage {
  type: 'openAsText';
}

export interface FocusBlockMessage {
  type: 'focusBlock';
  unitId: string;
  targetLang: LangCode;
}

export interface CopySourceMessage {
  type: 'copySource';
  unitId: string;
  lang: LangCode;
}

export type WebviewMessage =
  | ReadyMessage
  | EditMessage
  | CommandMessage
  | RetranslateMessage
  | TranslateMissingMessage
  | RetryFailedMessage
  | SetLanguagesMessage
  | SwapLanguagesMessage
  | SaveSettingsMessage
  | TestProviderMessage
  | ResumeMessage
  | RevertMessage
  | OpenAsTextMessage
  | FocusBlockMessage
  | CopySourceMessage
  | SyncFromMarkdownMessage
  | ExportMarkdownMessage;

export const VIEW_TYPE = 'bilingualEditor.editor';
