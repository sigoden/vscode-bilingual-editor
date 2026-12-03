import { beforeEach, describe, expect, it, vi } from 'vitest';

const { showInputBox } = vi.hoisted(() => ({ showInputBox: vi.fn() }));

vi.mock('vscode', () => ({
  window: { showInputBox },
}));

import { resolveDocumentLanguages, validateLang } from '../../src/config/languagePrompt';

describe('language resolution', () => {
  beforeEach(() => {
    showInputBox.mockReset();
  });

  function queueAnswers(...answers: Array<string | undefined>): void {
    for (const answer of answers) {
      showInputBox.mockResolvedValueOnce(answer);
    }
  }

  function optionsAt(index: number): Record<string, any> {
    return showInputBox.mock.calls[index]?.[0] as Record<string, any>;
  }

  it('uses both configured languages for a new document without prompting', async () => {
    await expect(
      resolveDocumentLanguages({ primaryLang: 'en', secondLang: 'zh-CN' }),
    ).resolves.toEqual({ primary: 'en', secondary: 'zh-CN' });
    expect(showInputBox).not.toHaveBeenCalled();
  });

  it('asks only for the missing primary language', async () => {
    queueAnswers('ja');

    await expect(
      resolveDocumentLanguages({ primaryLang: '', secondLang: 'zh-CN' }),
    ).resolves.toEqual({ primary: 'ja', secondary: 'zh-CN' });
    expect(showInputBox).toHaveBeenCalledTimes(1);
    expect(optionsAt(0)).toMatchObject({
      prompt: 'Primary language (BCP-47)',
      value: '',
    });
  });

  it('asks only for the missing secondary language', async () => {
    queueAnswers('ja');

    await expect(
      resolveDocumentLanguages({ primaryLang: 'en', secondLang: '' }),
    ).resolves.toEqual({ primary: 'en', secondary: 'ja' });
    expect(showInputBox).toHaveBeenCalledTimes(1);
    expect(optionsAt(0)).toMatchObject({
      prompt: 'Secondary language (BCP-47)',
      value: '',
    });
  });

  it('asks for both languages when neither is configured, without prefill', async () => {
    queueAnswers('en', 'fr');

    await expect(resolveDocumentLanguages({ primaryLang: '', secondLang: '' })).resolves.toEqual({
      primary: 'en',
      secondary: 'fr',
    });
    expect(showInputBox).toHaveBeenCalledTimes(2);
    expect(optionsAt(0).value).toBe('');
    expect(optionsAt(1).value).toBe('');
  });

  it('treats equal configured languages as a missing secondary', async () => {
    queueAnswers('ja');

    await expect(
      resolveDocumentLanguages({ primaryLang: 'en', secondLang: 'en' }),
    ).resolves.toEqual({ primary: 'en', secondary: 'ja' });
    expect(showInputBox).toHaveBeenCalledTimes(1);
    expect(optionsAt(0).validateInput('en')).toBe('Must differ from the primary language.');
    expect(optionsAt(0).validateInput('ja')).toBeUndefined();
  });

  it('returns null when the user cancels a prompt', async () => {
    queueAnswers(undefined);

    await expect(
      resolveDocumentLanguages({ primaryLang: '', secondLang: 'zh-CN' }),
    ).resolves.toBeNull();
  });

  it('uses confident franc detection for the import source without prompting', async () => {
    await expect(
      resolveDocumentLanguages({
        primaryLang: 'en',
        secondLang: 'zh-CN',
        detection: { code: 'ja', confident: true },
      }),
    ).resolves.toEqual({ primary: 'ja', secondary: 'en' });
    expect(showInputBox).not.toHaveBeenCalled();
  });

  it('pre-fills an unconfident franc result for the source prompt', async () => {
    queueAnswers('fr');

    await expect(
      resolveDocumentLanguages({
        primaryLang: 'en',
        secondLang: 'zh-CN',
        detection: { code: 'fr', confident: false },
      }),
    ).resolves.toEqual({ primary: 'fr', secondary: 'en' });
    expect(showInputBox).toHaveBeenCalledTimes(1);
    expect(optionsAt(0)).toMatchObject({
      prompt: 'Language of this Markdown file (BCP-47)',
      value: 'fr',
    });
  });

  it('leaves the source prompt empty when franc cannot detect a language', async () => {
    queueAnswers('de');

    await expect(
      resolveDocumentLanguages({
        primaryLang: 'en',
        secondLang: 'zh-CN',
        detection: { code: null, confident: false },
      }),
    ).resolves.toEqual({ primary: 'de', secondary: 'en' });
    expect(optionsAt(0).value).toBe('');
  });

  it('asks only for the missing secondary when the source is the configured primary', async () => {
    queueAnswers('ja');

    await expect(
      resolveDocumentLanguages({
        primaryLang: 'en',
        secondLang: '',
        detection: { code: 'en', confident: true },
      }),
    ).resolves.toEqual({ primary: 'en', secondary: 'ja' });
    expect(showInputBox).toHaveBeenCalledTimes(1);
    expect(optionsAt(0).prompt).toBe('Secondary language (BCP-47)');
  });

  it('uses the configured primary as the target for a foreign source', async () => {
    await expect(
      resolveDocumentLanguages({
        primaryLang: 'en',
        secondLang: '',
        detection: { code: 'ja', confident: true },
      }),
    ).resolves.toEqual({ primary: 'ja', secondary: 'en' });
    expect(showInputBox).not.toHaveBeenCalled();
  });

  it('uses the configured secondary when only it is set', async () => {
    await expect(
      resolveDocumentLanguages({
        primaryLang: '',
        secondLang: 'zh-CN',
        detection: { code: 'ja', confident: true },
      }),
    ).resolves.toEqual({ primary: 'ja', secondary: 'zh-CN' });
    expect(showInputBox).not.toHaveBeenCalled();
  });

  it('asks for the target when no languages are configured', async () => {
    queueAnswers('fr');

    await expect(
      resolveDocumentLanguages({
        primaryLang: '',
        secondLang: '',
        detection: { code: 'ja', confident: true },
      }),
    ).resolves.toEqual({ primary: 'ja', secondary: 'fr' });
    expect(showInputBox).toHaveBeenCalledTimes(1);
    expect(optionsAt(0).value).toBe('');
  });

  it('validates BCP-47 codes', () => {
    expect(validateLang('en')).toBeUndefined();
    expect(validateLang(' zh-CN ')).toBeUndefined();
    expect(validateLang('not a tag')).toMatch(/BCP-47/);
  });
});
