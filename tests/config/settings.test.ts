import * as vscode from 'vscode';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { update, getConfiguration } = vi.hoisted(() => ({
  update: vi.fn(async () => undefined),
  getConfiguration: vi.fn(),
}));

vi.mock('vscode', () => ({
  workspace: {
    getConfiguration,
    workspaceFolders: [{ uri: {} }],
  },
  ConfigurationTarget: {
    Global: 1,
    Workspace: 2,
  },
}));

import {
  readSettings,
  saveLanguageSettings,
  saveProviderKind,
  saveProviderSettings,
  saveSettingValues,
} from '../../src/config/settings';

describe('settings persistence', () => {
  beforeEach(() => {
    update.mockClear();
    getConfiguration.mockReturnValue({ update });
    (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [{ uri: {} }];
  });

  it('only updates the provider fields that were provided', async () => {
    await saveProviderSettings({ model: 'gpt-test' });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('provider.model', 'gpt-test', 2);
  });

  it('normalizes the base URL and writes only that key', async () => {
    await saveProviderSettings({ baseUrl: 'https://example.test/v1///' });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('provider.baseUrl', 'https://example.test/v1', 2);
  });

  it('does nothing when the provider patch is empty', async () => {
    await saveProviderSettings({});

    expect(update).not.toHaveBeenCalled();
  });

  it('writes translation and ui values as given, including defaults', async () => {
    await saveSettingValues({
      'translation.maxConcurrency': 4,
      'ui.showBlockBadges': false,
    });

    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenNthCalledWith(1, 'translation.maxConcurrency', 4, 2);
    expect(update).toHaveBeenNthCalledWith(2, 'ui.showBlockBadges', false, 2);
  });

  it('skips undefined values', async () => {
    await saveSettingValues({
      'translation.debounceMs': undefined,
      'translation.retryCount': 1,
    });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('translation.retryCount', 1, 2);
  });

  it('saves provider kind through the shared helper', async () => {
    await saveProviderKind('mock');

    expect(update).toHaveBeenCalledWith('provider.kind', 'mock', 2);
  });

  it('falls back to the global target without a workspace folder', async () => {
    (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [];

    await saveSettingValues({ 'ui.showBlockBadges': true });

    expect(update).toHaveBeenCalledWith('ui.showBlockBadges', true, 1);
  });

  it('leaves unset languages empty without inferring defaults', () => {
    getConfiguration.mockReturnValue({
      get: (_key: string, fallback: unknown) => fallback,
    });

    const settings = readSettings();

    expect(settings.language).toEqual({ primaryLang: '', secondLang: '' });
  });

  it('treats undefined configuration values as unset', () => {
    getConfiguration.mockReturnValue({
      get: (key: string, fallback: unknown) =>
        key === 'language.primaryLang' || key === 'language.secondLang' ? undefined : fallback,
    });

    expect(readSettings().language).toEqual({ primaryLang: '', secondLang: '' });
  });

  it('defaults autoTranslateOnEdit to true when unset', () => {
    getConfiguration.mockReturnValue({
      get: (_key: string, fallback: unknown) => fallback,
    });

    expect(readSettings().translation.autoTranslateOnEdit).toBe(true);
  });

  it('reads autoTranslateOnEdit from its own configuration key', () => {
    getConfiguration.mockReturnValue({
      get: (key: string, fallback: unknown) =>
        key === 'translation.autoTranslateOnEdit' ? false : fallback,
    });

    expect(readSettings().translation.autoTranslateOnEdit).toBe(false);
  });

  it('normalizes stored language codes', () => {
    getConfiguration.mockReturnValue({
      get: (key: string, fallback: unknown) => {
        if (key === 'language.primaryLang') {
          return 'zh-cn';
        }
        if (key === 'language.secondLang') {
          return ' ja ';
        }
        return fallback;
      },
    });

    const settings = readSettings();

    expect(settings.language).toEqual({ primaryLang: 'zh-CN', secondLang: 'ja' });
  });

  it('saves an empty primary language to restore prompt mode', async () => {
    await saveLanguageSettings({ primaryLang: '', secondLang: 'ja' });

    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenNthCalledWith(1, 'language.primaryLang', '', 2);
    expect(update).toHaveBeenNthCalledWith(2, 'language.secondLang', 'ja', 2);
  });

  it('saves an empty second language to restore prompt mode', async () => {
    await saveLanguageSettings({ secondLang: '' });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('language.secondLang', '', 2);
  });
});
