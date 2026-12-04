import type { BlockNode, BilingualDocument, LangCode } from '../document/model';
import type {
  BaseState,
  BlockUpdateMessage,
  InitMessage,
  StateMessage,
  StateReason,
} from './protocol';

export function initMessage(document: BilingualDocument, state: BaseState): InitMessage {
  return { type: 'init', document, ...state };
}

export function stateMessageFrom(
  document: BilingualDocument,
  state: BaseState,
  reason: StateReason,
  skipLang?: LangCode,
): StateMessage {
  return {
    type: 'state',
    document,
    reason,
    ...(skipLang ? { skipLang } : {}),
    ...state,
  };
}

export function blockUpdateMessage(
  state: BaseState,
  blocks: BlockNode[],
  langs: LangCode[],
  reason: BlockUpdateMessage['reason'],
): BlockUpdateMessage {
  return {
    type: 'blockUpdate',
    blocks,
    docRevision: state.docRevision,
    langs,
    reason,
    statuses: state.statuses,
    errors: state.errors,
  };
}
