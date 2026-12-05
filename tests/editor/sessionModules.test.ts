import { describe, expect, it } from 'vitest';
import type { BaseState } from '../../src/editor/protocol';
import { blockUpdateMessage, initMessage, stateMessageFrom } from '../../src/editor/messages';
import { TranslationState } from '../../src/editor/translationState';
import { documentWith, paragraph, slot } from '../factories';

function baseState(): BaseState {
  return {
    docRevision: 7,
    statuses: { b_one: 'synced' },
    errors: {},
    invalid: false,
    readOnly: false,
    canRevert: false,
    canUndo: true,
    provider: { configured: true, kind: 'mock', paused: false, hasApiKey: false },
    settings: {
      provider: { kind: 'mock', baseUrl: '', model: '', temperature: 0, timeoutMs: 30000 },
      translation: {
        autoTranslateOnEdit: true,
        debounceMs: 300,
        maxConcurrency: 4,
        contextBlocks: 2,
        retryCount: 2,
      },
      language: { primaryLang: 'en', secondLang: 'zh-CN' },
      ui: { showBlockBadges: true },
    },
    queue: { running: 0, maxConcurrency: 4, pending: 0, completed: 0, total: 0, failed: 0 },
  };
}

describe('session message factory', () => {
  const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);

  it('builds init, state and block updates from one base state', () => {
    const state = baseState();
    expect(initMessage(doc, state)).toMatchObject({
      type: 'init',
      document: doc,
      docRevision: 7,
      statuses: { b_one: 'synced' },
    });
    expect(stateMessageFrom(doc, state, 'language', 'zh-CN')).toMatchObject({
      type: 'state',
      reason: 'language',
      skipLang: 'zh-CN',
      canUndo: true,
    });
    expect(blockUpdateMessage(state, doc.blocks, ['zh-CN'], 'translation')).toMatchObject({
      type: 'blockUpdate',
      docRevision: 7,
      langs: ['zh-CN'],
      reason: 'translation',
    });
  });
});

describe('translation state', () => {
  it('prefixes task keys and reports the worst runtime status for a unit', () => {
    const state = new TranslationState();
    expect(state.key('b_one', 'zh-CN')).toBe('b_one|zh-CN');
    expect(state.statusForUnit('b_one', ['en', 'zh-CN'])).toBeUndefined();
    state.runtime.set('b_one|en', { status: 'pending' });
    state.runtime.set('b_one|zh-CN', { status: 'translating' });
    expect(state.statusForUnit('b_one', ['en', 'zh-CN'])).toEqual({ status: 'translating' });
    state.runtime.set('b_one|en', { status: 'error', error: 'timeout' });
    expect(state.statusForUnit('b_one', ['en', 'zh-CN'])).toEqual({ status: 'error', error: 'timeout' });
    expect(state.failedTasks()).toEqual([
      { unitId: 'b_one', targetLang: 'en', error: 'timeout' },
    ]);

    state.latestTask.set('b_one|en', 3);
    state.invalidRetries.set('b_one|en', 1);
    state.clear();
    expect(state.runtime.size).toBe(0);
    expect(state.latestTask.size).toBe(0);
    expect(state.invalidRetries.size).toBe(0);
  });
});
