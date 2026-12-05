import * as path from 'node:path';
import * as vscode from 'vscode';
import type {
  BlockNode,
  BlockStatus,
  BilingualDocument,
  LangCode,
  TranslationErrorCode,
} from '../document/model';
import { isLeafBlock, otherLang } from '../document/model';
import { findBlock } from '../document/ids';
import { isSlotEmpty, slotsForUnit, unitHasWritableCell } from '../document/units';
import { commentSyntaxFor, hasTranslatableComments } from '../document/code/comments';
import { applyEditBatch, type ApplyResult, type ContentChange, type EditOp } from '../document/patch';
import {
  createStarterDocument,
  InvalidDocumentError,
  migrate,
  parseText,
  UnsupportedVersionError,
  validateDocumentText,
} from '../document/migration';
import { serializeDocument } from '../document/serialize';
import { swapDocumentLanguages } from '../document/swap';
import { previewMarkdownSync, type MarkdownSyncResult } from '../document/sync/applyMarkdown';
import { deriveCodeBlockStatus, deriveImageStatus, deriveStatus, type RuntimeBlockState } from '../document/status';
import {
  readSettings,
  publicSettings,
  saveLanguageSettings,
  saveProviderSettings,
  saveSettingValues,
  type AllSettings,
} from '../config/settings';
import { getApiKey, setApiKey } from '../config/secrets';
import { LANGUAGE_TAG } from '../language/code';
import { createTranslator, isProviderConfigured } from '../translation/factory';
import type { Translator, TranslationUnit } from '../translation/translator';
import { TranslationQueue, type QueueStatus } from '../translation/queue';
import type { TranslationError } from '../translation/errors';
import {
  applyValidatedTranslation,
  checkGuard,
  sourceAsValidatedOutput,
  validateUnitOutput,
} from '../translation/guard';
import {
  buildPreparedRequest,
  collectUnits,
  findUnit,
  isPassthroughSource,
  isTooLarge,
  sha256,
  unitSourceText,
} from '../translation/units';
import type { TranslationResult } from '../translation/translator';
import type { PreparedRequest } from '../translation/translator';
import type {
  AckMessage,
  BaseState,
  BlockUpdateMessage,
  HostMessage,
  ProviderState,
  QueueState,
  SettingsView,
  StateReason,
  WebviewMessage,
} from './protocol';
import { Persistence } from './persistence';
import { markdownPickerUri } from './markdownSource';
import { exportMarkdown } from './markdownExport';
import { DocumentHistory } from './history';
import { TranslationState } from './translationState';
import { blockUpdateMessage, initMessage, stateMessageFrom } from './messages';
import { restoreSnapshot, revisionAfterBatch } from './sessionState';
import { adaptEol } from './persistenceText';
import { logError, logInfo } from '../utils/log';
import { forceForRetranslate, forceOnEdit } from './translationPolicy';

interface ViewInfo {
  id: number;
  webview: vscode.Webview;
}

/** Neutral placeholder for an empty or unreadable file opened without configured languages. */
const FALLBACK_LANGUAGE_PAIR = { primary: 'en', secondary: 'fr' } as const;

function rejectedBlockIds(result: ApplyResult): string[] {
  const ids = result.rejected
    .map((entry) => ('blockId' in entry.op ? entry.op.blockId : ''))
    .filter((id): id is string => id.length > 0);
  return [...new Set(ids)];
}

const STATUS_WORST: Record<BlockStatus, number> = {
  error: 0,
  translating: 1,
  pending: 2,
  manual: 3,
  outdated: 4,
  empty: 5,
  synced: 6,
};

export class DocumentSession implements vscode.Disposable {
  readonly uri: vscode.Uri;
  model: BilingualDocument;
  docRevision = 1;
  invalid = false;
  readOnly = false;
  readOnlyReason: string | undefined;

  private readonly context: vscode.ExtensionContext;
  private readonly document: vscode.TextDocument;
  private readonly persistence: Persistence;
  private readonly views = new Map<vscode.Webview, ViewInfo>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly translation = new TranslationState();
  private readonly statuses = new Map<string, BlockStatus>();
  private readonly errors = new Map<string, TranslationErrorCode>();
  private readonly history = new DocumentHistory();
  private readonly onActive: (session: DocumentSession) => void;
  private settings: AllSettings;
  private apiKey: string | undefined;
  private translator: Translator | null = null;
  private queue: TranslationQueue | null = null;
  private nextViewId = 1;
  private disposed = false;
  private lastValidText: string | undefined;
  private focusedUnitId: string | undefined;
  private warnedNotConfigured = false;
  private unsupportedVersion = false;
  private deferredExternalText: string | undefined;
  private rejectedWriteMessage: string | undefined;

  private constructor(
    context: vscode.ExtensionContext,
    document: vscode.TextDocument,
    settings: AllSettings,
    apiKey: string | undefined,
    onActive: (session: DocumentSession) => void,
  ) {
    this.context = context;
    this.document = document;
    this.uri = document.uri;
    this.settings = settings;
    this.apiKey = apiKey;
    this.onActive = onActive;

    const { primaryLang, secondLang } = settings.language;
    const starterPrimary = primaryLang || FALLBACK_LANGUAGE_PAIR.primary;
    const starterSecondary =
      secondLang && secondLang !== starterPrimary ? secondLang : FALLBACK_LANGUAGE_PAIR.secondary;
    const text = document.getText();
    if (text.trim().length === 0) {
      this.model = createStarterDocument(starterPrimary, starterSecondary);
    } else {
      try {
        this.model = migrate(JSON.parse(text));
        this.lastValidText = text;
      } catch (error) {
        this.model = createStarterDocument(starterPrimary, starterSecondary);
        this.invalid = true;
        this.readOnly = true;
        if (error instanceof UnsupportedVersionError) {
          this.unsupportedVersion = true;
          this.readOnlyReason =
            'This document uses a newer format than this extension supports. It was opened read-only.';
          this.invalid = true;
        } else {
          this.readOnlyReason = 'The document contains invalid JSON. It was opened read-only.';
          this.lastValidText = undefined;
        }
      }
    }

    this.persistence = new Persistence(document, () => serializeDocument(this.model), {
      onCommitted: (previousText) => this.recordHistory(previousText),
      onSettled: () => this.drainDeferredExternalText(),
      onRejected: (message) => this.onWriteRejected(message),
    });
    if (this.invalid) {
      this.persistence.setSuspended(true);
    }
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((event) => this.onDocumentChanged(event)),
      vscode.workspace.onDidSaveTextDocument((saved) => {
        if (saved.uri.toString() === this.uri.toString()) {
          this.broadcastStatuses();
        }
      }),
    );
    this.rebuildStatuses();
    this.rebuildQueue();
    logInfo(
      `Session opened ${this.uri.fsPath}: ${this.model.blocks.length} top-level block(s), ${this.model.meta.primaryLang}->${this.model.meta.secondaryLang}, eol=${document.eol === vscode.EndOfLine.CRLF ? 'CRLF' : 'LF'}${this.invalid ? ', read-only' : ''}.`,
    );
  }

  static async create(
    context: vscode.ExtensionContext,
    document: vscode.TextDocument,
    onActive: (session: DocumentSession) => void,
  ): Promise<DocumentSession> {
    const settings = readSettings();
    const apiKey = await getApiKey(context.secrets);
    const session = new DocumentSession(context, document, settings, apiKey, onActive);
    if (session.model.blocks.length > 0 && document.getText().trim().length === 0) {
      session.persistence.schedule();
    }
    return session;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get isDocumentOpen(): boolean {
    return !this.disposed && !this.document.isClosed;
  }

  /** True when this session still owns the TextDocument passed by the provider. */
  matchesDocument(document: vscode.TextDocument): boolean {
    return this.isDocumentOpen && this.document.uri.toString() === document.uri.toString();
  }

  get fileName(): string {
    return path.basename(this.uri.fsPath);
  }

  private get documentName(): string {
    return this.fileName.replace(/\.bilingual\.json$/i, '');
  }

  get providerState(): ProviderState {
    const configured = isProviderConfigured(this.settings.provider, this.apiKey);
    const circuit = this.queue?.circuitState;
    return {
      configured,
      kind: this.settings.provider.kind,
      paused: circuit?.paused ?? false,
      ...(circuit?.reason ? { reason: circuit.reason } : {}),
      hasApiKey: !!this.apiKey,
    };
  }

  get settingsView(): SettingsView {
    const value = publicSettings(this.settings);
    return {
      provider: value.provider,
      translation: value.translation,
      language: value.language,
      ui: value.ui,
    };
  }

  setActive(): void {
    this.onActive(this);
  }

  addWebview(webview: vscode.Webview): void {
    this.views.set(webview, { id: this.nextViewId++, webview });
    logInfo(`Webview attached to ${this.uri.fsPath} (${this.views.size} view(s)).`);
    this.sendInit(webview);
    this.setActive();
  }

  removeWebview(webview: vscode.Webview): void {
    this.views.delete(webview);
    logInfo(`Webview detached from ${this.uri.fsPath} (${this.views.size} view(s) left).`);
  }

  get hasViews(): boolean {
    return this.views.size > 0;
  }

  async flush(): Promise<void> {
    if (this.invalid || this.readOnly) {
      return;
    }
    await this.persistence.flush();
  }

  async undo(): Promise<void> {
    if (!validateDocumentText(serializeDocument(this.model)).ok) {
      if (this.lastValidText) {
        await this.restoreFromHistory(this.lastValidText, 'undo');
        return;
      }
    } else if (!this.invalid && !this.readOnly) {
      await this.persistence.flush();
    }
    const current = this.snapshotText();
    let target = this.history.undo(current);
    if (target === undefined && this.invalid && this.lastValidText) {
      target = this.lastValidText;
    }
    if (target === undefined) {
      this.toastToAll('info', 'Nothing to undo.');
      return;
    }
    await this.restoreFromHistory(target, 'undo');
  }

  async redo(): Promise<void> {
    if (!this.invalid && !this.readOnly) {
      await this.persistence.flush();
    }
    const target = this.history.redo(this.snapshotText());
    if (target === undefined) {
      this.toastToAll('info', 'Nothing to redo.');
      return;
    }
    await this.restoreFromHistory(target, 'redo');
  }

  /** Current model text, or the document text when the model is not writable. */
  private snapshotText(): string {
    const text = serializeDocument(this.model);
    return validateDocumentText(text).ok ? text : this.document.getText();
  }

  private adaptedText(text: string): string {
    return adaptEol(text, this.document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n');
  }

  private recordHistory(previousText: string): void {
    if (this.disposed || previousText.trim().length === 0) {
      return;
    }
    if (!validateDocumentText(previousText).ok) {
      return;
    }
    this.rejectedWriteMessage = undefined;
    this.history.record(previousText);
  }

  private async restoreFromHistory(text: string, reason: 'undo' | 'redo'): Promise<void> {
    if (this.unsupportedVersion) {
      this.toastToAll('warning', 'This document uses a newer format and cannot be modified.');
      return;
    }
    let restored: ReturnType<typeof restoreSnapshot>;
    try {
      restored = restoreSnapshot(text, this.docRevision);
    } catch (error) {
      logError(`Cannot ${reason}: the stored state is not a valid document.`, error);
      this.toastToAll('error', `Cannot ${reason}: the stored state is not a valid document.`);
      return;
    }
    this.clearTranslationState();
    await this.persistence.forceApply(text);
    if (this.document.getText() !== this.adaptedText(text)) {
      this.toastToAll('error', `Could not ${reason}: the document could not be written.`);
      return;
    }
    this.persistence.setSuspended(false);
    this.model = restored.model;
    this.invalid = false;
    this.readOnly = false;
    this.readOnlyReason = undefined;
    this.docRevision = restored.docRevision;
    this.lastValidText = text;
    this.rejectedWriteMessage = undefined;
    this.rebuildStatuses();
    logInfo(`Restored ${this.uri.fsPath} (${reason}).`);
    for (const view of this.views.values()) {
      this.post(view.webview, this.stateMessage(reason));
    }
    this.broadcastStatuses();
  }

  /** Clears all in-flight translation state before a model-wide rebuild. */
  private clearTranslationState(): void {
    this.queue?.cancelAll();
    this.translation.clear();
  }

  private onWriteRejected(message: string): void {
    if (this.disposed || this.rejectedWriteMessage === message) {
      return;
    }
    this.rejectedWriteMessage = message;
    logError(`The last edit was not written safely: ${message}`);
    this.toastToAll(
      'error',
      'The last edit was not written safely. Undo it or revert to the last valid state, then continue editing.',
    );
  }

  /** Shared guard for both post-import translation paths. */
  private canTranslateImported(): boolean {
    if (this.disposed || this.readOnly || this.invalid) {
      return false;
    }
    const primary = this.model.meta.primaryLang;
    const secondary = this.model.meta.secondaryLang;
    const hasSource = collectUnits(this.model).some((unit) => {
      const primarySource = unitSourceText(this.model, unit, primary);
      const secondarySource = unitSourceText(this.model, unit, secondary);
      return (
        (primarySource !== null && primarySource.trim().length > 0) ||
        (secondarySource !== null && secondarySource.trim().length > 0)
      );
    });
    if (!hasSource) {
      return false;
    }
    if (!this.providerState.configured) {
      if (!this.warnedNotConfigured) {
        this.warnedNotConfigured = true;
        this.toastToAll(
          'warning',
          'Translation is not configured. Open Settings to choose a provider.',
        );
      }
      return false;
    }
    return true;
  }

  /**
   * Asks once, after an import opens, whether the imported document should be
   * translated. Import itself never calls the provider; only an explicit
   * confirmation from this prompt queues the empty target side.
   */
  promptTranslateImported(): void {
    if (!this.canTranslateImported()) {
      return;
    }
    void vscode.window
      .showInformationMessage(
        `Imported ${this.fileName}. Translate the document now?`,
        'Translate',
        'Not Now',
      )
      .then((choice) => {
        if (choice === 'Translate' && !this.disposed) {
          this.translateMissing();
        }
      });
  }

  /** Translates a newly imported document immediately, without the confirmation prompt. */
  translateImported(): void {
    if (!this.canTranslateImported()) {
      return;
    }
    this.translateMissing();
  }

  /** Queues only empty targets or targets that are stale for the current pair. */
  translateMissing(): void {
    if (this.readOnly || this.invalid) {
      return;
    }
    this.retranslateOutdated();
  }

  /**
   * Retries units whose last translation attempt failed. This is driven by the
   * runtime failure map instead of target emptiness, so a failed refresh of an
   * otherwise current target is retried too. The user asked for a retry, so the
   * request may replace a manual target that the failed attempt targeted.
   */
  private retryFailed(): void {
    if (this.readOnly || this.invalid) {
      return;
    }
    const failures = this.translation.failedTasks();
    if (failures.length === 0) {
      return;
    }
    const languages = new Set([this.model.meta.primaryLang, this.model.meta.secondaryLang]);
    let requested = 0;
    let cleared = 0;
    for (const failure of failures) {
      const key = this.runtimeKey(failure.unitId, failure.targetLang);
      const unit = findUnit(this.model, failure.unitId);
      const sourceLang = otherLang(this.model, failure.targetLang);
      const source = unit ? unitSourceText(this.model, unit, sourceLang) : null;
      if (!languages.has(failure.targetLang) || !unit || !source || source.trim().length === 0) {
        this.translation.runtime.delete(key);
        cleared += 1;
        continue;
      }
      this.enqueueTranslation(failure.unitId, sourceLang, true, undefined, true);
      requested += 1;
    }
    if (cleared > 0) {
      this.rebuildStatuses();
      this.broadcastStatuses();
    }
    if (requested > 0) {
      logInfo(`Retrying ${requested} failed translation unit(s) for ${this.uri.fsPath}.`);
    }
  }

  /**
   * Asks the user for a Markdown source on every sync, then applies it to the
   * primary side. The chosen file is not recorded in the document.
   */
  async syncFromSourceMarkdown(): Promise<void> {
    if (this.disposed || this.readOnly || this.invalid) {
      this.toastToAll('warning', 'This document is read-only and cannot sync Markdown.');
      return;
    }

    const selected = await vscode.window.showOpenDialog({
      canSelectMany: false,
      filters: { Markdown: ['md', 'markdown'] },
      title: 'Select Source Markdown',
      defaultUri: markdownPickerUri(this.uri),
    });
    const chosen = selected?.[0];
    if (!chosen || this.disposed) {
      return;
    }

    await this.syncFromMarkdown(chosen);
  }

  /**
   * Reads a known Markdown source and applies it to the primary side. Unlike
   * syncFromSourceMarkdown this never opens a file picker, so imports can reuse
   * an existing document and sync it from the file the user just picked.
   */
  async syncFromMarkdown(sourceUri: vscode.Uri): Promise<void> {
    if (this.disposed || this.readOnly || this.invalid) {
      this.toastToAll('warning', 'This document is read-only and cannot sync Markdown.');
      return;
    }

    let markdown: string;
    try {
      const bytes = await vscode.workspace.fs.readFile(sourceUri);
      markdown = new TextDecoder().decode(bytes);
    } catch (error) {
      logError('Reading source Markdown failed.', error);
      this.toastToAll('error', 'Could not read the source Markdown file.');
      return;
    }

    if (this.disposed || this.readOnly || this.invalid) {
      return;
    }
    await this.applyMarkdownSource(markdown, path.basename(sourceUri.fsPath));
    logInfo(`Loaded source Markdown for ${this.uri.fsPath} from ${sourceUri.fsPath}.`);
  }

  /**
   * Applies a Markdown source to the primary side. The user confirms the
   * summary, unchanged blocks keep their ids and translations, and changed
   * blocks are marked outdated. Changed and added units are queued for
   * translation after the write.
   */
  async applyMarkdownSource(markdown: string, sourceName: string): Promise<void> {
    if (this.disposed) {
      return;
    }
    if (this.readOnly || this.invalid) {
      this.toastToAll('warning', 'This document is read-only and cannot be synced.');
      return;
    }

    await this.flush();
    if (this.disposed || this.readOnly || this.invalid) {
      return;
    }

    const baseRevision = this.docRevision;
    let preview: MarkdownSyncResult;
    try {
      preview = previewMarkdownSync(this.model, markdown, {
        sourceLang: this.model.meta.primaryLang,
      });
    } catch (error) {
      logError('Markdown sync preview failed.', error);
      this.toastToAll(
        'error',
        error instanceof Error ? error.message : 'Could not apply the Markdown source.',
      );
      return;
    }

    if (!preview.changed) {
      this.toastToAll('info', `No source changes found in ${sourceName}.`);
      return;
    }

    const { summary } = preview;
    const plural = (count: number): string => (count === 1 ? '' : 's');
    const translateCount = preview.translationUnitIds.length;
    const message = [
      `Apply ${sourceName} to the ${this.model.meta.primaryLang} side of ${this.fileName}?`,
      '',
      `${summary.unchanged} unchanged, ${summary.updated} updated, ${summary.added} added, ${summary.removed} removed.`,
      ...(summary.outdated > 0
        ? [`${summary.outdated} translation${plural(summary.outdated)} will be out of date.`]
        : []),
      ...(translateCount > 0
        ? [`${translateCount} changed or added block${plural(translateCount)} will be translated automatically.`]
        : []),
      'Source-side edits made in this editor will be overwritten.',
    ].join('\n');
    const choice = await vscode.window.showWarningMessage(message, { modal: true }, 'Apply');
    if (choice !== 'Apply' || this.disposed) {
      return;
    }
    if (baseRevision !== this.docRevision) {
      this.toastToAll('warning', 'The document changed while syncing. Try loading again.');
      return;
    }

    const nextText = serializeDocument(preview.model);
    const validation = validateDocumentText(nextText);
    if (!validation.ok) {
      this.toastToAll('error', `The synced document is invalid: ${validation.error}`);
      return;
    }

    const previousText = serializeDocument(this.model);
    this.clearTranslationState();

    const applied = await this.persistence.forceApply(nextText);
    if (!applied.ok || this.document.getText() !== this.adaptedText(nextText)) {
      logError(
        `Could not write the synced document for ${this.uri.fsPath}.`,
        applied.ok ? 'The document text did not match the synced model.' : applied.message,
      );
      this.toastToAll('error', 'Could not write the synced document.');
      return;
    }

    this.history.record(previousText);
    this.model = preview.model;
    this.docRevision += 1;
    this.lastValidText = nextText;
    this.rejectedWriteMessage = undefined;
    this.rebuildStatuses();
    for (const view of this.views.values()) {
      this.post(view.webview, this.stateMessage('external'));
    }
    this.broadcastStatuses();

    for (const unitId of preview.translationUnitIds) {
      this.enqueueUnit(unitId, this.model.meta.primaryLang, false);
    }

    logInfo(
      `Synced ${this.uri.fsPath} from ${sourceName}: ${summary.updated} updated, ${summary.added} added, ${summary.removed} removed, ${summary.outdated} outdated, ${preview.translationUnitIds.length} queued.`,
    );
    this.toastToAll(
      'info',
      `Synced ${sourceName}: ${summary.updated} updated, ${summary.added} added, ${summary.removed} removed.` +
        (summary.outdated > 0
          ? ` ${summary.outdated} translation${plural(summary.outdated)} out of date.`
          : ''),
    );
  }

  openSettingsPanel(): void {
    for (const view of this.views.values()) {
      this.post(view.webview, { type: 'openSettings' });
    }
  }

  async reloadSettings(): Promise<void> {
    this.settings = readSettings();
    this.apiKey = await getApiKey(this.context.secrets);
    this.translation.invalidRetries.clear();
    this.warnedNotConfigured = false;
    this.rebuildQueue();
    this.rebuildStatuses();
    this.broadcastConfig();
    this.broadcastStatuses();
    logInfo(
      `Settings reloaded for ${this.uri.fsPath}: kind=${this.settings.provider.kind}, baseUrl=${this.settings.provider.baseUrl || '(none)'}, model=${this.settings.provider.model || '(none)'}, apiKey=${this.apiKey ? 'set' : 'missing'}, configured=${this.providerState.configured}.`,
    );
  }

  handleMessage(webview: vscode.Webview, message: WebviewMessage): void {
    this.setActive();
    switch (message.type) {
      case 'ready':
        this.sendInit(webview);
        return;
      case 'edit':
        this.applyEdits(webview, message.ops, message.docRevision, message.lang);
        return;
      case 'command':
        if (message.command === 'undo') {
          void this.undo().catch((error) => logError('Undo failed.', error));
        } else {
          void this.redo().catch((error) => logError('Redo failed.', error));
        }
        return;
      case 'retranslate': {
        const force = forceForRetranslate(message);
        if (message.all) {
          this.retranslateAll(force);
        } else if (message.unitIds) {
          for (const unitId of message.unitIds) {
            this.retranslateUnit(unitId, message.sourceLang, force, message.fresh);
          }
        }
        return;
      }
      case 'translateMissing':
        this.translateMissing();
        return;
      case 'retryFailed':
        this.retryFailed();
        return;
      case 'setLanguages':
        void this.setLanguages(message.primaryLang, message.secondaryLang);
        return;
      case 'swapLanguages':
        void this.swapLanguages();
        return;
      case 'settings':
        void this.saveSettings(
          message.provider,
          message.apiKey,
          message.translation,
          message.language,
          message.ui,
        );
        return;
      case 'testProvider':
        void this.testProvider(webview, message.provider, message.apiKey);
        return;
      case 'resume':
        this.queue?.resume();
        this.broadcastStatuses();
        return;
      case 'revert':
        void this.revert();
        return;
      case 'syncFromMarkdown':
        void this.syncFromSourceMarkdown();
        return;
      case 'exportMarkdown':
        void exportMarkdown(this, message.which);
        return;
      case 'openAsText':
        void vscode.commands.executeCommand('vscode.openWith', this.uri, 'default');
        return;
      case 'focusBlock': {
        const resolved = this.unitIdForBlock(message.unitId);
        if (resolved) {
          this.focusedUnitId = resolved;
          this.queue?.setPriority(resolved, message.targetLang, 10);
        }
        return;
      }
      case 'copySource':
        void this.copySource(webview, message.unitId, message.lang);
        return;
      default:
        return;
    }
  }

  private rebuildQueue(): void {
    this.queue?.dispose();
    this.translation.runtime.clear();
    this.translation.latestTask.clear();
    this.translator = createTranslator(this.settings.provider, this.apiKey);
    if (!this.translator) {
      this.queue = null;
      return;
    }
    this.queue = new TranslationQueue({
      translator: this.translator,
      maxConcurrency: this.settings.translation.maxConcurrency,
      timeoutMs: this.settings.provider.timeoutMs,
      debounceMs: this.settings.translation.debounceMs,
      retryCount: this.settings.translation.retryCount,
      providerFingerprint: this.translator.id,
      onStatus: (unitId, targetLang, status, error) => {
        this.onQueueStatus(unitId, targetLang, status, error);
      },
      onResult: (prepared, result, taskId) =>
        this.applyTranslationResult(prepared, result, taskId),
      onError: (unitId, targetLang, error) => {
        logError(`Translation failed for ${unitId} -> ${targetLang}`, error);
      },
      onCircuitChange: (state) => {
        logInfo(
          state.paused
            ? `Translation queue paused: ${state.reason ?? 'too many provider failures'}.`
            : 'Translation queue resumed.',
        );
        this.broadcastStatuses();
      },
      onIdle: () => {
        this.broadcastStatuses();
      },
    });
  }

  private onQueueStatus(
    unitId: string,
    targetLang: string,
    status: QueueStatus,
    error?: TranslationError,
  ): void {
    const key = this.runtimeKey(unitId, targetLang);
    if (status === 'done') {
      this.translation.runtime.delete(key);
    } else if (status === 'error') {
      this.translation.runtime.set(key, { status: 'error', ...(error ? { error: error.code } : {}) });
    } else {
      this.translation.runtime.set(key, { status });
    }
    this.rebuildStatuses();
    this.broadcastStatuses();
  }

  private runtimeKey(unitId: string, targetLang: string): string {
    return this.translation.key(unitId, targetLang);
  }

  private runtimeForUnit(unitId: string): RuntimeBlockState | undefined {
    const { primaryLang, secondaryLang } = this.model.meta;
    return this.translation.statusForUnit(unitId, [primaryLang, secondaryLang]);
  }

  private rebuildStatuses(): void {
    this.statuses.clear();
    this.errors.clear();
    const primary = this.model.meta.primaryLang;
    const secondary = this.model.meta.secondaryLang;
    const units = collectUnits(this.model);
    const tableWorst = new Map<string, BlockStatus>();

    for (const unit of units) {
      const runtime = this.runtimeForUnit(unit.id);
      if (runtime?.status === 'error' && runtime.error) {
        this.errors.set(unit.id, runtime.error);
      }
      if (unit.kind === 'table-row' || unit.kind === 'table') {
        let worst: BlockStatus = 'synced';
        for (const blockId of unit.blockIds) {
          const node = this.findBlock(blockId);
          if (!node || !isLeafBlock(node)) {
            continue;
          }
          const status = deriveStatus(node, primary, secondary, runtime);
          this.statuses.set(blockId, status);
          if (STATUS_WORST[status] < STATUS_WORST[worst]) {
            worst = status;
          }
        }
        this.statuses.set(unit.id, worst);
        const tableId = unit.kind === 'table-row' ? this.findRowAndTable(unit.id).tableId : unit.id;
        if (tableId) {
          const previous = tableWorst.get(tableId);
          if (!previous || STATUS_WORST[worst] < STATUS_WORST[previous]) {
            tableWorst.set(tableId, worst);
          }
        }
        continue;
      }
      if (unit.kind === 'image-alt') {
        const node = this.findBlock(unit.id);
        if (node?.type === 'image') {
          this.statuses.set(unit.id, deriveImageStatus(node, primary, secondary, runtime));
          if (runtime?.status === 'error' && runtime.error) {
            this.errors.set(unit.id, runtime.error);
          }
        }
        continue;
      }
      if (unit.kind === 'code-block') {
        const node = this.findBlock(unit.id);
        if (node?.type === 'codeBlock') {
          this.statuses.set(unit.id, deriveCodeBlockStatus(node, primary, secondary, runtime));
          if (runtime?.status === 'error' && runtime.error) {
            this.errors.set(unit.id, runtime.error);
          }
        }
        continue;
      }
      const node = this.findBlock(unit.id);
      if (node && isLeafBlock(node)) {
        this.statuses.set(unit.id, deriveStatus(node, primary, secondary, runtime));
        if (runtime?.status === 'error' && runtime.error) {
          this.errors.set(unit.id, runtime.error);
        }
      }
    }
    for (const [tableId, status] of tableWorst) {
      this.statuses.set(tableId, status);
    }
  }

  private findBlock(id: string): BlockNode | undefined {
    return findBlock(this.model.blocks, id);
  }

  /** Resolves a cell or row id to the enclosing row and table. */
  private findRowAndTable(blockId: string): { rowId?: string; tableId?: string } {
    let rowId: string | undefined;
    let tableId: string | undefined;
    const visit = (nodes: BlockNode[]) => {
      for (const node of nodes) {
        if (node.type === 'table') {
          for (const row of node.children) {
            if (row.type !== 'tableRow') {
              continue;
            }
            if (row.id === blockId || row.children.some((cell) => cell.id === blockId)) {
              rowId = row.id;
              tableId = node.id;
            }
          }
        }
        if ('children' in node) {
          visit(node.children);
        }
      }
    };
    visit(this.model.blocks);
    return { ...(rowId ? { rowId } : {}), ...(tableId ? { tableId } : {}) };
  }

  private findRowIdForCell(blockId: string): string | undefined {
    return this.findRowAndTable(blockId).rowId;
  }

  /** Only used for translation enqueueing: a cell is translated with its row. */
  private unitIdForBlock(blockId: string): string {
    return this.findRowIdForCell(blockId) ?? blockId;
  }

  private applyEdits(webview: vscode.Webview, ops: EditOp[], docRevision: number, lang: LangCode): void {
    if (this.readOnly || this.invalid) {
      this.sendInit(webview);
      return;
    }
    const hasStructural = ops.some((op) => op.kind !== 'content' && op.kind !== 'codeBlockText');
    if (hasStructural && docRevision !== this.docRevision) {
      this.sendStateTo(webview, 'conflict');
      return;
    }
    for (const op of ops) {
      if (
        (op.kind === 'content' || op.kind === 'codeBlockText') &&
        'lang' in op &&
        op.lang !== this.model.meta.primaryLang &&
        op.lang !== this.model.meta.secondaryLang
      ) {
        this.toast(webview, 'error', 'Edit targets a language that is not configured for this document.');
        this.sendInit(webview);
        return;
      }
    }

    let result: ApplyResult;
    try {
      result = applyEditBatch(this.model, ops, {
        primaryLang: this.model.meta.primaryLang,
        secondaryLang: this.model.meta.secondaryLang,
      });
    } catch (error) {
      logError('Applying webview edit batch failed.', error);
      this.sendInit(webview);
      return;
    }

    if (result.accepted === 0) {
      const rejectedIds = rejectedBlockIds(result);
      this.post(webview, { type: 'ack', docRevision: this.docRevision } satisfies AckMessage);
      const structuralRejection = result.rejected.some(
        (entry) => entry.op.kind !== 'content' && entry.op.kind !== 'codeBlockText',
      );
      if (structuralRejection) {
        this.sendStateTo(webview, 'conflict');
      } else {
        const blocks = rejectedIds
          .map((id) => this.findBlock(id))
          .filter((node): node is BlockNode => node !== undefined);
        if (blocks.length > 0) {
          this.post(webview, this.blockUpdate(blocks, [lang], 'conflict'));
        }
      }
      this.broadcastStatuses();
      return;
    }

    this.model = result.model;
    this.model.meta.updatedAt = new Date().toISOString();
    this.docRevision = revisionAfterBatch(this.docRevision, result.accepted);
    this.persistence.schedule();
    // A user edit on one side invalidates that side's last runtime failure.
    // Without this, a retry could act on an error the user already replaced.
    for (const change of result.contentChanges) {
      this.translation.runtime.delete(
        this.runtimeKey(this.unitIdForBlock(change.blockId), change.lang),
      );
    }
    this.rebuildStatuses();

    const rejectedIds = rejectedBlockIds(result);
    const rejectedLangs = [
      ...new Set(
        result.rejected
          .map((entry) =>
            entry.op.kind === 'content' || entry.op.kind === 'codeBlockText' ? entry.op.lang : undefined,
          )
          .filter((value): value is LangCode => value !== undefined),
      ),
    ];

    if (result.structural) {
      for (const view of this.views.values()) {
        if (view.webview === webview) {
          this.post(view.webview, this.stateMessage('structural', rejectedIds.length > 0 ? undefined : lang));
        } else {
          this.post(view.webview, this.stateMessage('structural'));
        }
      }
    } else {
      const blocks = this.blocksForContentChanges(result.contentChanges);
      const langs = [...new Set(result.contentChanges.flatMap((change) => change.changedLangs))];
      const mirrorLangs = [...new Set(result.contentChanges.filter((change) => change.mirrored).map((change) => change.targetLang))];
      for (const view of this.views.values()) {
        if (view.webview === webview) {
          if (mirrorLangs.length > 0) {
            this.post(view.webview, this.blockUpdate(blocks, mirrorLangs, 'mirror'));
          }
        } else {
          this.post(view.webview, this.blockUpdate(blocks, langs, 'remote'));
        }
      }
    }

    if (rejectedIds.length > 0 && !result.structural) {
      const correctionBlocks = rejectedIds
        .map((id) => this.findBlock(id))
        .filter((node): node is BlockNode => node !== undefined);
      if (correctionBlocks.length > 0) {
        this.post(
          webview,
          this.blockUpdate(correctionBlocks, rejectedLangs.length > 0 ? rejectedLangs : [lang], 'conflict'),
        );
      }
    }

    this.post(webview, { type: 'ack', docRevision: this.docRevision } satisfies AckMessage);
    this.broadcastStatuses();

    if (this.settings.translation.autoTranslateOnEdit) {
      // Every cell of an edited table row maps to the same translation unit;
      // scheduling it once avoids duplicate queue tasks and passthrough writes.
      const scheduled = new Set<string>();
      for (const change of result.contentChanges) {
        const key = `${this.unitIdForBlock(change.blockId)}|${change.lang}`;
        if (scheduled.has(key)) {
          continue;
        }
        scheduled.add(key);
        this.enqueueForContentChange(change);
      }
      if (result.structural) {
        this.retranslateOutdated(this.affectedTableIds(ops, result.changedBlocks));
      }
    }
  }

  /** Tables touched by a structural edit, used to scope the follow-up enqueue. */
  private affectedTableIds(ops: EditOp[], changedBlocks: string[]): ReadonlySet<string> {
    const ids = new Set<string>();
    const consider = (id: string | null | undefined) => {
      if (!id) {
        return;
      }
      const tableId = this.findRowAndTable(id).tableId;
      if (tableId) {
        ids.add(tableId);
      } else if (this.findBlock(id)?.type === 'table') {
        ids.add(id);
      }
    };
    for (const op of ops) {
      if (op.kind === 'content' || op.kind === 'codeBlockText') {
        continue;
      }
      consider('blockId' in op ? op.blockId : undefined);
      consider('parentId' in op ? op.parentId : undefined);
      if (op.kind === 'insert') {
        consider(op.node.id);
      }
    }
    for (const id of changedBlocks) {
      consider(id);
    }
    return ids;
  }

  private blocksForContentChanges(changes: ContentChange[]): BlockNode[] {
    const ids = [...new Set(changes.map((change) => change.blockId))];
    return ids
      .map((id) => this.findBlock(id))
      .filter((node): node is BlockNode => node !== undefined);
  }

  private enqueueForContentChange(change: ContentChange): void {
    const unitId = this.unitIdForBlock(change.blockId);
    if (change.sourceEmpty) {
      for (const lang of [this.model.meta.primaryLang, this.model.meta.secondaryLang]) {
        const key = this.runtimeKey(unitId, lang);
        this.translation.runtime.delete(key);
        this.translation.latestTask.set(key, -1);
        this.translation.invalidRetries.delete(key);
      }
      this.rebuildStatuses();
      this.broadcastStatuses();
      return;
    }
    const editedKey = this.runtimeKey(unitId, change.lang);
    this.queue?.cancel(unitId, change.lang);
    this.translation.latestTask.set(editedKey, -1);
    this.translation.invalidRetries.delete(editedKey);
    this.translation.invalidRetries.delete(this.runtimeKey(unitId, otherLang(this.model, change.lang)));
    // Editing the primary (source) side explicitly unlocks the opposite side,
    // so an AI result may overwrite even a manually edited target. Secondary
    // edits stay non-forcing and keep manual source content protected.
    const force = forceOnEdit(change.lang, this.model.meta.primaryLang);
    this.enqueueTranslation(unitId, change.lang, force);
  }

  /**
   * Text that needs no translation (ASCII punctuation-only units, code blocks
   * with no comments) is mirrored locally without a provider so it stays in sync.
   * Manual targets are still left alone unless the request is forced.
   * Returns true when the unit was mirrored or intentionally skipped without
   * a queue task.
   */
  private mirrorPassthroughUnit(
    unitId: string,
    sourceLang: LangCode,
    targetLang: LangCode,
    source: string,
    force: boolean,
  ): boolean {
    const unit = findUnit(this.model, unitId);
    const language =
      typeof unit?.attrs?.language === 'string' ? unit.attrs.language : undefined;
    const commentFreeCode =
      unit?.kind === 'code-block' && !hasTranslatableComments(source, commentSyntaxFor(language));
    if (!isPassthroughSource(source) && !commentFreeCode) {
      return false;
    }
    if (!force && !unitHasWritableCell(this.model.blocks, unitId, targetLang)) {
      logInfo(`Passthrough skipped for ${unitId}: ${targetLang} holds manual content.`);
      return true;
    }
    const prepared = buildPreparedRequest(
      this.model,
      unitId,
      sourceLang,
      targetLang,
      this.settings.translation.contextBlocks,
      undefined,
      this.documentName,
      force,
    );
    if (!prepared) {
      return false;
    }
    const validation = sourceAsValidatedOutput(this.model, prepared);
    if (!validation.ok || !validation.value) {
      logInfo(`Passthrough skipped for ${unitId}: ${validation.reason ?? 'invalid source'}`);
      return true;
    }
    const applied = applyValidatedTranslation(this.model, prepared, validation.value);
    this.model = applied.model;
    this.model.meta.updatedAt = new Date().toISOString();
    this.docRevision += 1;
    this.persistence.schedule();
    const key = this.runtimeKey(unitId, targetLang);
    this.translation.runtime.delete(key);
    this.rebuildStatuses();
    const update = this.blockUpdate(applied.changedBlocks, [targetLang], 'mirror');
    for (const view of this.views.values()) {
      this.post(view.webview, update);
    }
    this.broadcastStatuses();
    logInfo(`Mirrored passthrough unit ${unitId} ${sourceLang}->${targetLang}.`);
    return true;
  }

  private enqueueTranslation(
    unitId: string,
    sourceLang: LangCode,
    force: boolean,
    correction?: string,
    fresh = false,
  ): void {
    if (this.readOnly || this.invalid) {
      return;
    }
    const unit = findUnit(this.model, unitId);
    if (!unit) {
      return;
    }
    const targetLang = otherLang(this.model, sourceLang);
    const source = unitSourceText(this.model, unit, sourceLang);
    if (!source || source.trim().length === 0) {
      return;
    }
    if (this.mirrorPassthroughUnit(unitId, sourceLang, targetLang, source, force)) {
      return;
    }
    if (!this.translator || !this.queue) {
      if (!this.warnedNotConfigured && !this.readOnly && !this.invalid) {
        this.warnedNotConfigured = true;
        logInfo(`Translation skipped for ${unitId}: provider is not configured.`);
        this.toastToAll('warning', 'Translation is not configured. Open Settings to choose a provider.');
      }
      return;
    }
    if (!force && !unitHasWritableCell(this.model.blocks, unitId, targetLang)) {
      logInfo(`Automatic translation skipped for ${unitId}: ${targetLang} holds manual content.`);
      return;
    }
    if (isTooLarge(source)) {
      this.translation.runtime.set(this.runtimeKey(unitId, targetLang), { status: 'error', error: 'too_large' });
      logInfo(`Translation skipped for ${unitId}: unit is too large.`);
      this.rebuildStatuses();
      this.broadcastStatuses();
      return;
    }
    const key = this.runtimeKey(unitId, targetLang);
    const seq = this.queue.enqueue({
      unitId,
      targetLang,
      priority: this.focusedUnitId === unitId ? 10 : 0,
      bypassCache: fresh,
      build: () =>
        buildPreparedRequest(
          this.model,
          unitId,
          sourceLang,
          targetLang,
          this.settings.translation.contextBlocks,
          correction,
          this.documentName,
          force,
        ),
    });
    this.translation.latestTask.set(key, seq);
    logInfo(
      `Queued ${unitId} ${sourceLang}->${targetLang} (task ${seq}${correction ? ', correction' : ''}${fresh ? ', fresh' : ''}).`,
    );
  }

  private applyTranslationResult(
    prepared: PreparedRequest,
    result: TranslationResult,
    taskId: number,
  ): boolean {
    if (this.disposed || this.readOnly || this.invalid) {
      return false;
    }
    const targetLang = prepared.request.targetLang;
    const key = this.runtimeKey(prepared.unit.id, targetLang);
    const failure = checkGuard({
      model: this.model,
      prepared,
      alive: !this.disposed,
      currentTaskId: taskId,
      latestTaskId: this.translation.latestTask.get(key) ?? -1,
    });
    if (failure) {
      logInfo(`Translation result dropped for ${key}: ${failure}`);
      return false;
    }

    const validation = prepared.passthrough
      ? sourceAsValidatedOutput(this.model, prepared)
      : validateUnitOutput(this.model, prepared, result.target);
    if (!validation.ok || !validation.value) {
      const retries = this.translation.invalidRetries.get(key) ?? 0;
      if (retries < 1) {
        this.translation.invalidRetries.set(key, retries + 1);
        logInfo(`Retrying ${key} after invalid output: ${validation.reason ?? 'unknown'}`);
        this.enqueueTranslation(
          prepared.unit.id,
          prepared.request.sourceLang,
          true,
          validation.reason ?? 'structure mismatch',
          true, // fresh: a correction retry must query the provider again
        );
      } else {
        this.translation.invalidRetries.delete(key);
        this.translation.runtime.set(key, { status: 'error', error: 'invalid_output' });
        this.rebuildStatuses();
        this.broadcastStatuses();
      }
      return false;
    }

    this.translation.invalidRetries.delete(key);
    logInfo(
      `Translated ${prepared.unit.id} ${prepared.request.sourceLang}->${prepared.request.targetLang} in ${result.latencyMs}ms`,
    );
    const applied = applyValidatedTranslation(this.model, prepared, validation.value);
    this.model = applied.model;
    this.model.meta.updatedAt = new Date().toISOString();
    this.docRevision += 1;
    this.persistence.schedule();
    this.rebuildStatuses();
    const update = this.blockUpdate(applied.changedBlocks, [targetLang], 'translation');
    for (const view of this.views.values()) {
      this.post(view.webview, update);
    }
    this.broadcastStatuses();
    return true;
  }

  private chooseSourceLang(unitId: string, preferred?: LangCode): LangCode {
    const primary = this.model.meta.primaryLang;
    const secondary = this.model.meta.secondaryLang;
    if (preferred === primary || preferred === secondary) {
      return preferred;
    }
    const unit = findUnit(this.model, unitId);
    if (!unit) {
      return primary;
    }
    const primarySource = unitSourceText(this.model, unit, primary);
    const secondarySource = unitSourceText(this.model, unit, secondary);
    if (primarySource && primarySource.trim() && (!secondarySource || !secondarySource.trim())) {
      return primary;
    }
    if (secondarySource && secondarySource.trim() && (!primarySource || !primarySource.trim())) {
      return secondary;
    }
    return primary;
  }

  /** Accepts a row id, a cell id, or a table id and enqueues the matching row units. */
  private enqueueUnit(
    unitId: string,
    sourceLang: LangCode,
    force: boolean,
    correction?: string,
    fresh = false,
  ): void {
    if (findUnit(this.model, unitId)) {
      this.enqueueTranslation(unitId, sourceLang, force, correction, fresh);
      return;
    }
    const rowId = this.findRowIdForCell(unitId);
    if (rowId) {
      this.enqueueTranslation(rowId, sourceLang, force, correction, fresh);
      return;
    }
    const node = this.findBlock(unitId);
    if (node?.type === 'table') {
      for (const row of node.children) {
        if (row.type === 'tableRow' && findUnit(this.model, row.id)) {
          this.enqueueTranslation(row.id, sourceLang, force, correction, fresh);
        }
      }
    }
  }

  private retranslateUnit(
    unitId: string,
    sourceLang?: LangCode,
    force = true,
    fresh = false,
  ): void {
    const resolved = findUnit(this.model, unitId) ? unitId : this.findRowIdForCell(unitId);
    const lang = this.chooseSourceLang(resolved ?? unitId, sourceLang);
    this.enqueueUnit(unitId, lang, force, undefined, fresh);
  }

  private retranslateAll(force: boolean): void {
    if (this.readOnly || this.invalid) {
      return;
    }
    const primary = this.model.meta.primaryLang;
    const secondary = this.model.meta.secondaryLang;
    for (const unit of collectUnits(this.model)) {
      const primarySource = unitSourceText(this.model, unit, primary);
      const secondarySource = unitSourceText(this.model, unit, secondary);
      if (primarySource && primarySource.trim()) {
        this.enqueueTranslation(unit.id, primary, force);
      } else if (secondarySource && secondarySource.trim()) {
        this.enqueueTranslation(unit.id, secondary, force);
      }
    }
  }

  private unitNeedsTranslation(
    unitId: string,
    sourceLang: LangCode,
    targetLang: LangCode,
    units?: TranslationUnit[],
  ): boolean {
    const unit = findUnit(this.model, unitId, units);
    if (!unit) {
      return false;
    }
    let needs = false;
    for (const blockId of unit.blockIds) {
      const node = this.findBlock(blockId);
      const slots = node ? slotsForUnit(node) : undefined;
      if (!slots) {
        return false;
      }
      const source = slots[sourceLang];
      const target = slots[targetLang];
      if (isSlotEmpty(target)) {
        needs = true;
        continue;
      }
      if (!target?.derivedFrom) {
        if (target?.origin === 'user') {
          continue;
        }
        needs = true;
        continue;
      }
      if (
        target.derivedFrom.lang !== sourceLang ||
        target.derivedFrom.revision !== (source?.revision ?? 0)
      ) {
        needs = true;
      }
    }
    return needs;
  }

  /** Retranslates only units that are empty or stale for the current pair. */
  private retranslateOutdated(affectedTableIds?: ReadonlySet<string>): void {
    if (this.readOnly || this.invalid) {
      return;
    }
    const primary = this.model.meta.primaryLang;
    const secondary = this.model.meta.secondaryLang;
    const units = collectUnits(this.model);
    for (const unit of units) {
      if (affectedTableIds) {
        const tableId = unit.kind === 'table-row' ? this.findRowAndTable(unit.id).tableId : undefined;
        if (!tableId || !affectedTableIds.has(tableId)) {
          continue;
        }
      }
      const primarySource = unitSourceText(this.model, unit, primary);
      const secondarySource = unitSourceText(this.model, unit, secondary);
      if (primarySource && primarySource.trim()) {
        if (
          this.unitNeedsTranslation(unit.id, primary, secondary, units) &&
          unitHasWritableCell(this.model.blocks, unit.id, secondary)
        ) {
          this.enqueueTranslation(unit.id, primary, false);
        }
      } else if (secondarySource && secondarySource.trim()) {
        if (
          this.unitNeedsTranslation(unit.id, secondary, primary, units) &&
          unitHasWritableCell(this.model.blocks, unit.id, primary)
        ) {
          this.enqueueTranslation(unit.id, secondary, false);
        }
      }
    }
  }

  /**
   * Exchanges the two language roles as one undoable write. In-flight
   * translations are dropped so a late result cannot land on the new source.
   */
  private async swapLanguages(): Promise<void> {
    if (this.readOnly || this.invalid) {
      this.toastToAll('warning', 'This document is read-only and cannot swap languages.');
      return;
    }
    if (this.model.meta.primaryLang === this.model.meta.secondaryLang) {
      return;
    }

    // Persist pending edits first so the swap is a standalone history step.
    await this.persistence.flush();
    if (this.disposed || this.readOnly || this.invalid) {
      return;
    }

    this.clearTranslationState();
    this.model = swapDocumentLanguages(this.model);
    this.docRevision += 1;
    this.persistence.schedule();
    await this.persistence.flush();

    const expected = serializeDocument(this.model);
    if (this.document.getText() !== this.adaptedText(expected)) {
      this.toastToAll('error', 'Could not write the swapped languages.');
      return;
    }

    this.rebuildStatuses();
    logInfo(
      `Languages swapped for ${this.uri.fsPath}: ${this.model.meta.primaryLang}->${this.model.meta.secondaryLang}.`,
    );
    for (const view of this.views.values()) {
      this.post(view.webview, this.stateMessage('language'));
    }
    this.retranslateOutdated();
  }

  private async setLanguages(primaryLang?: LangCode, secondaryLang?: LangCode): Promise<void> {
    if (this.readOnly || this.invalid) {
      return;
    }
    const nextPrimary = primaryLang?.trim() || this.model.meta.primaryLang;
    const nextSecondary = secondaryLang?.trim() || this.model.meta.secondaryLang;
    if (!LANGUAGE_TAG.test(nextPrimary) || !LANGUAGE_TAG.test(nextSecondary)) {
      this.toastToAll('warning', 'Use BCP-47 language codes such as en, zh-CN or ja.');
      for (const view of this.views.values()) {
        this.post(view.webview, this.stateMessage('language'));
      }
      return;
    }
    if (nextPrimary === nextSecondary) {
      this.toastToAll('warning', 'The two panes must use different languages.');
      for (const view of this.views.values()) {
        this.post(view.webview, this.stateMessage('language'));
      }
      return;
    }
    if (nextPrimary === this.model.meta.primaryLang && nextSecondary === this.model.meta.secondaryLang) {
      return;
    }
    this.clearTranslationState();
    this.model.meta.primaryLang = nextPrimary;
    this.model.meta.secondaryLang = nextSecondary;
    this.model.meta.updatedAt = new Date().toISOString();
    this.docRevision += 1;
    this.persistence.schedule();
    this.rebuildStatuses();
    logInfo(`Languages changed for ${this.uri.fsPath}: ${nextPrimary}->${nextSecondary}.`);
    for (const view of this.views.values()) {
      this.post(view.webview, this.stateMessage('language'));
    }
    this.retranslateOutdated();
  }

  private async saveSettings(
    provider?: Partial<import('./protocol').ProviderForm>,
    apiKey?: string,
    translation?: Partial<import('./protocol').TranslationSettingsView>,
    language?: import('./protocol').SaveSettingsMessage['language'],
    ui?: Partial<SettingsView['ui']>,
  ): Promise<void> {
    try {
      if (provider) {
        await saveProviderSettings(provider);
      }
      if (apiKey !== undefined) {
        await setApiKey(this.context.secrets, apiKey);
      }
      if (language) {
        await saveLanguageSettings(language);
      }
      const values: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(ui ?? {})) {
        values[`ui.${key}`] = value;
      }
      if (translation) {
        for (const [key, value] of Object.entries(translation)) {
          values[`translation.${key}`] = value;
        }
      }
      if (Object.keys(values).length > 0) {
        await saveSettingValues(values);
      }
      await this.reloadSettings();
      logInfo('Settings saved from the webview.');
      this.toastToAll('info', 'Bilingual Editor settings saved.');
    } catch (error) {
      logError('Saving settings failed.', error);
      this.toastToAll('error', 'Failed to save Bilingual Editor settings.');
    }
  }

  private async testProvider(
    webview: vscode.Webview,
    provider: import('./protocol').ProviderForm,
    apiKeyInput?: string,
  ): Promise<void> {
    const key = apiKeyInput !== undefined ? apiKeyInput : this.apiKey;
    const config = {
      ...this.settings.provider,
      ...provider,
    };
    const translator = createTranslator(config, key || undefined);
    if (!translator) {
      this.post(webview, { type: 'testResult', ok: false, message: 'Provider is not configured.' });
      return;
    }
    const source = 'Hello, world.';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(5000, config.timeoutMs));
    try {
      const result = await translator.translate(
        {
          unit: { id: 'connection-test', kind: 'leaf', blockIds: ['connection-test'], blockType: 'paragraph' },
          sourceLang: this.model.meta.primaryLang,
          targetLang: this.model.meta.secondaryLang,
          source,
          sourceRevision: 1,
          sourceHash: sha256(source),
          context: { title: 'Connection test', before: [], after: [] },
        },
        controller.signal,
      );
      this.post(webview, {
        type: 'testResult',
        ok: true,
        message: `Connection OK in ${result.latencyMs} ms.`,
      });
      logInfo(`Provider connection test succeeded in ${result.latencyMs} ms.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.post(webview, { type: 'testResult', ok: false, message });
      logError('Provider connection test failed.', error);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async revert(): Promise<void> {
    if (this.unsupportedVersion) {
      this.toastToAll('warning', 'This document uses a newer format and cannot be modified.');
      return;
    }
    if (!this.lastValidText) {
      this.toastToAll('warning', 'There is no last valid state to restore.');
      return;
    }
    const target = this.lastValidText;
    await this.persistence.forceApply(target);
    if (this.document.getText() !== this.adaptedText(target)) {
      this.toastToAll('error', 'Could not restore the last valid state.');
      return;
    }
    try {
      this.model = parseText(target);
      this.invalid = false;
      this.readOnly = false;
      this.readOnlyReason = undefined;
      this.persistence.setSuspended(false);
      this.docRevision += 1;
      this.history.reset();
      this.rejectedWriteMessage = undefined;
      this.rebuildStatuses();
      logInfo(`Reverted ${this.uri.fsPath} to its last valid state.`);
      for (const view of this.views.values()) {
        this.post(view.webview, this.stateMessage('revert'));
      }
      this.broadcastStatuses();
    } catch (error) {
      logError('Reverting to last valid state failed.', error);
    }
  }

  private async copySource(webview: vscode.Webview, unitId: string, lang: LangCode): Promise<void> {
    const resolved = findUnit(this.model, unitId)
      ? unitId
      : this.findRowIdForCell(unitId) ??
        (this.findBlock(unitId)?.type === 'table' ? unitId : undefined);
    if (!resolved) {
      return;
    }
    const unit = findUnit(this.model, resolved);
    let source: string | null = null;
    if (unit) {
      source = unitSourceText(this.model, unit, lang);
    } else {
      const table = this.findBlock(resolved);
      if (table?.type === 'table') {
        const lines: string[] = [];
        for (const row of table.children) {
          if (row.type !== 'tableRow') {
            continue;
          }
          const rowUnit = findUnit(this.model, row.id);
          const text = rowUnit ? unitSourceText(this.model, rowUnit, lang) : null;
          if (text) {
            lines.push(text);
          }
        }
        source = lines.join('\n');
      }
    }
    if (!source) {
      return;
    }
    await vscode.env.clipboard.writeText(source);
    this.toast(webview, 'info', 'Source text copied.');
  }

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    if (this.disposed || event.document.uri.toString() !== this.uri.toString()) {
      return;
    }
    const text = event.document.getText();
    if (this.persistence.isOwnChange(text)) {
      this.rememberValidText(text);
      this.broadcastStatuses();
      return;
    }
    if (this.persistence.isApplying) {
      this.deferredExternalText = text;
      return;
    }
    this.adoptExternalText(text);
  }

  /** Reconciles a genuine external edit that arrived while a write was running. */
  private drainDeferredExternalText(): void {
    if (this.disposed || this.deferredExternalText === undefined) {
      return;
    }
    this.deferredExternalText = undefined;
    const text = this.document.getText();
    if (this.persistence.isOwnChange(text)) {
      return;
    }
    this.adoptExternalText(text);
  }

  private rememberValidText(text: string): void {
    if (text.trim().length === 0) {
      return;
    }
    const validation = validateDocumentText(text);
    if (!validation.ok) {
      logError(`A persisted bilingual document failed validation: ${validation.error}`);
      this.setInvalid(
        'The last write produced an invalid document. Undo it or revert to the last valid state.',
        !!this.lastValidText,
      );
      return;
    }
    this.lastValidText = text;
  }

  private adoptExternalText(text: string): void {
    if (text.trim().length === 0) {
      this.setInvalid('The document is empty.', !!this.lastValidText);
      return;
    }
    try {
      const next = migrate(JSON.parse(text));
      const previousPrimary = this.model.meta.primaryLang;
      const previousSecondary = this.model.meta.secondaryLang;
      const reason: StateReason = 'external';
      this.model = next;
      if (
        previousPrimary !== next.meta.primaryLang ||
        previousSecondary !== next.meta.secondaryLang
      ) {
        this.clearTranslationState();
      }
      this.lastValidText = text;
      this.persistence.acceptExternalText(text);
      this.persistence.setSuspended(false);
      this.history.reset();
      this.rejectedWriteMessage = undefined;
      this.unsupportedVersion = false;
      const wasInvalid = this.invalid;
      this.invalid = false;
      this.readOnly = false;
      this.readOnlyReason = undefined;
      this.docRevision += 1;
      this.rebuildStatuses();
      for (const view of this.views.values()) {
        this.post(view.webview, this.stateMessage(reason));
      }
      this.broadcastStatuses();
      if (wasInvalid) {
        this.toastToAll('info', 'The document is valid again.');
      }
      logInfo(`Adopted external update for ${this.uri.fsPath}.`);
    } catch (error) {
      if (error instanceof UnsupportedVersionError) {
        this.unsupportedVersion = true;
        this.setInvalid(error.message, false);
      } else if (error instanceof SyntaxError) {
        this.setInvalid(
          'The document is not valid JSON. Undo the last write or revert to the last valid state.',
          !!this.lastValidText,
        );
      } else if (error instanceof InvalidDocumentError) {
        this.setInvalid(error.message, !!this.lastValidText);
      } else {
        this.setInvalid(error instanceof Error ? error.message : 'Invalid document.', !!this.lastValidText);
      }
    }
  }

  private setInvalid(message: string, canRevert: boolean): void {
    this.invalid = true;
    this.readOnly = true;
    this.readOnlyReason = message;
    this.persistence.setSuspended(true);
    logInfo(`Document ${this.uri.fsPath} became invalid: ${message}`);
    for (const view of this.views.values()) {
      this.post(view.webview, {
        type: 'invalid',
        invalid: true,
        message,
        canRevert,
        canUndo: this.history.canUndo && !this.unsupportedVersion,
      });
    }
  }

  private baseState(): BaseState {
    return {
      docRevision: this.docRevision,
      statuses: Object.fromEntries(this.statuses),
      errors: Object.fromEntries(this.errors),
      invalid: this.invalid,
      readOnly: this.readOnly,
      ...(this.readOnlyReason ? { readOnlyReason: this.readOnlyReason } : {}),
      canRevert: !!this.lastValidText,
      canUndo: this.history.canUndo,
      provider: this.providerState,
      settings: this.settingsView,
      queue: this.queueState(),
    };
  }

  private sendInit(webview: vscode.Webview): void {
    this.post(webview, initMessage(this.model, this.baseState()));
  }

  private sendStateTo(webview: vscode.Webview, reason: StateReason, skipLang?: LangCode): void {
    this.post(webview, this.stateMessage(reason, skipLang));
  }

  private stateMessage(reason: StateReason, skipLang?: LangCode): HostMessage {
    return stateMessageFrom(this.model, this.baseState(), reason, skipLang);
  }

  private blockUpdate(
    blocks: BlockNode[],
    langs: LangCode[],
    reason: BlockUpdateMessage['reason'],
  ): BlockUpdateMessage {
    return blockUpdateMessage(this.baseState(), blocks, langs, reason);
  }

  private queueState(): QueueState {
    return {
      running: this.queue?.runningCount ?? 0,
      maxConcurrency: this.settings.translation.maxConcurrency,
      pending: this.queue?.pendingCount ?? 0,
      completed: this.queue?.completedCount ?? 0,
      total: this.queue?.totalCount ?? 0,
      failed: this.queue?.failedCount ?? 0,
    };
  }

  private broadcastStatuses(): void {
    const message: HostMessage = {
      type: 'status',
      statuses: Object.fromEntries(this.statuses),
      errors: Object.fromEntries(this.errors),
      provider: this.providerState,
      queue: this.queueState(),
    };
    for (const view of this.views.values()) {
      this.post(view.webview, message);
    }
  }

  private broadcastConfig(): void {
    for (const view of this.views.values()) {
      this.post(view.webview, {
        type: 'config',
        settings: this.settingsView,
        provider: this.providerState,
      });
    }
  }

  private post(webview: vscode.Webview, message: HostMessage): void {
    if (this.disposed) {
      return;
    }
    void webview.postMessage(message);
  }

  private toast(webview: vscode.Webview, level: 'info' | 'warning' | 'error', message: string): void {
    this.post(webview, { type: 'toast', level, message });
  }

  private toastToAll(level: 'info' | 'warning' | 'error', message: string): void {
    for (const view of this.views.values()) {
      this.toast(view.webview, level, message);
    }
  }

  dispose(options: { flush?: boolean } = {}): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    logInfo(`Session closed ${this.uri.fsPath}.`);
    this.queue?.dispose();
    const persistence = this.persistence;
    if (options.flush === false || this.invalid || this.readOnly) {
      persistence.dispose();
    } else {
      void persistence.flush().finally(() => persistence.dispose());
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.views.clear();
  }
}
