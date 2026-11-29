import { create } from 'zustand';
import type { BlockNode, BlockStatus, BilingualDocument, TranslationErrorCode } from '../../../src/document/model';
import type {
  AckMessage,
  BlockUpdateMessage,
  ConfigMessage,
  HostMessage,
  InitMessage,
  InvalidMessage,
  ProviderState,
  QueueState,
  SettingsView,
  StateMessage,
  StatusMessage,
  StateReason,
} from '../bridge/messages';

export interface RebuildSignal {
  seq: number;
  reason: StateReason;
  skipLang?: string;
  focus?: { blockId: string; offset: number };
}

export interface PatchSignal {
  seq: number;
  blocks: BlockNode[];
  langs: string[];
  reason: BlockUpdateMessage['reason'];
}

interface DocumentState {
  document: BilingualDocument | null;
  fileName: string;
  docRevision: number;
  statuses: Record<string, BlockStatus>;
  errors: Record<string, TranslationErrorCode>;
  settings: SettingsView | null;
  provider: ProviderState | null;
  queue: QueueState;
  dirty: boolean;
  invalid: boolean;
  readOnly: boolean;
  readOnlyReason: string | undefined;
  canRevert: boolean;
  canUndo: boolean;
  rebuild: RebuildSignal;
  patch: PatchSignal;
  toast: { level: 'info' | 'warning' | 'error'; message: string } | null;
  testResult: { ok: boolean; message: string } | null;
  configVersion: number;
  applyHostMessage: (message: HostMessage) => void;
  bumpRevision: () => number;
  setToast: (toast: DocumentState['toast']) => void;
  clearTestResult: () => void;
}

function replaceBlocks(blocks: BlockNode[], updates: BlockNode[]): BlockNode[] {
  const byId = new Map(updates.map((block) => [block.id, block]));
  const visit = (nodes: BlockNode[]): BlockNode[] =>
    nodes.map((node) => {
      const replacement = byId.get(node.id);
      if (replacement) {
        return replacement;
      }
      if ('children' in node) {
        return { ...node, children: visit(node.children) };
      }
      return node;
    });
  return visit(blocks);
}

function baseFromInit(message: InitMessage): Partial<DocumentState> {
  return {
    document: message.document,
    fileName: message.fileName,
    docRevision: message.docRevision,
    statuses: message.statuses,
    errors: message.errors,
    settings: message.settings,
    provider: message.provider,
    queue: message.queue,
    dirty: message.dirty,
    invalid: message.invalid,
    readOnly: message.readOnly,
    readOnlyReason: message.readOnlyReason,
    canRevert: message.canRevert,
    canUndo: message.canUndo,
  };
}

export const useDocumentStore = create<DocumentState>((set, get) => ({
  document: null,
  fileName: '',
  docRevision: 1,
  statuses: {},
  errors: {},
  settings: null,
  provider: null,
  queue: { running: 0, maxConcurrency: 4, pending: 0 },
  dirty: false,
  invalid: false,
  readOnly: false,
  readOnlyReason: undefined,
  canRevert: false,
  canUndo: false,
  rebuild: { seq: 0, reason: 'init' },
  patch: { seq: 0, blocks: [], langs: [], reason: 'remote' },
  toast: null,
  testResult: null,
  configVersion: 0,

  applyHostMessage: (message) => {
    switch (message.type) {
      case 'init': {
        const current = get();
        set({
          ...baseFromInit(message),
          rebuild: {
            seq: current.rebuild.seq + 1,
            reason: 'init',
          },
        });
        return;
      }
      case 'state': {
        const state = message as StateMessage;
        const current = get();
        set({
          document: state.document,
          docRevision: state.docRevision,
          statuses: state.statuses,
          errors: state.errors,
          dirty: state.dirty,
          invalid: state.invalid,
          readOnly: state.readOnly,
          readOnlyReason: state.readOnlyReason,
          canRevert: state.canRevert,
          canUndo: state.canUndo,
          provider: state.provider,
          settings: state.settings,
          queue: state.queue,
          rebuild: {
            seq: current.rebuild.seq + 1,
            reason: state.reason,
            ...(state.skipLang ? { skipLang: state.skipLang } : {}),
            ...(state.focus ? { focus: state.focus } : {}),
          },
        });
        return;
      }
      case 'blockUpdate': {
        const update = message as BlockUpdateMessage;
        const current = get();
        const document = current.document
          ? { ...current.document, blocks: replaceBlocks(current.document.blocks, update.blocks) }
          : current.document;
        set({
          document,
          docRevision: Math.max(current.docRevision, update.docRevision),
          statuses: update.statuses,
          errors: update.errors,
          patch: {
            seq: current.patch.seq + 1,
            blocks: update.blocks,
            langs: update.langs,
            reason: update.reason,
          },
        });
        return;
      }
      case 'ack': {
        const ack = message as AckMessage;
        const current = get();
        set({ docRevision: Math.max(current.docRevision, ack.docRevision) });
        return;
      }
      case 'status': {
        const status = message as StatusMessage;
        set({
          statuses: status.statuses,
          errors: status.errors,
          dirty: status.dirty,
          provider: status.provider,
          queue: status.queue,
        });
        return;
      }
      case 'config': {
        const config = message as ConfigMessage;
        set({
          settings: config.settings,
          provider: config.provider,
          configVersion: get().configVersion + 1,
        });
        return;
      }
      case 'invalid': {
        const invalid = message as InvalidMessage;
        set({
          invalid: invalid.invalid,
          readOnly: invalid.invalid,
          readOnlyReason: invalid.invalid ? invalid.message : undefined,
          canRevert: invalid.canRevert,
          canUndo: invalid.canUndo,
        });
        return;
      }
      case 'toast':
        set({ toast: { level: message.level, message: message.message } });
        return;
      case 'testResult':
        set({ testResult: { ok: message.ok, message: message.message } });
        return;
      default:
        return;
    }
  },

  bumpRevision: () => {
    const next = get().docRevision + 1;
    set({ docRevision: next });
    return next;
  },

  setToast: (toast) => set({ toast }),
  clearTestResult: () => set({ testResult: null }),
}));
