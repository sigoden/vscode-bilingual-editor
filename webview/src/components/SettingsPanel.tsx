import { useEffect, useRef, useState } from 'react';
import type { LanguageSettingsView, ProviderForm, TranslationSettingsView } from '../bridge/messages';
import { postMessage } from '../bridge/messages';
import { sameLanguage } from '../../../src/language/code';
import { useDocumentStore } from '../stores/documentStore';
import { useUiStore } from '../stores/uiStore';
import { COMMON_LANGUAGES } from './LanguageSelect';
import { diffFields, isEmptyPatch } from './settingsDiff';

const LANGUAGE_TAG = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;

interface SettingsSnapshot {
  provider: ProviderForm;
  translation: TranslationSettingsView;
  primaryLang: string;
  secondLang: string;
  showBlockBadges: boolean;
}

export function SettingsPanel() {
  const open = useUiStore((state) => state.settingsOpen);
  const close = useUiStore((state) => state.closeSettings);
  const settings = useDocumentStore((state) => state.settings);
  const providerState = useDocumentStore((state) => state.provider);
  const testResult = useDocumentStore((state) => state.testResult);
  const clearTestResult = useDocumentStore((state) => state.clearTestResult);

  const [provider, setProvider] = useState<ProviderForm | null>(null);
  const [translation, setTranslation] = useState<TranslationSettingsView | null>(null);
  const [language, setLanguage] = useState<LanguageSettingsView | null>(null);
  const [showBadges, setShowBadges] = useState(true);
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const initialized = useRef(false);
  const snapshot = useRef<SettingsSnapshot | null>(null);

  useEffect(() => {
    if (!open) {
      initialized.current = false;
      snapshot.current = null;
      return;
    }
    const current = useDocumentStore.getState().settings;
    if (!initialized.current && current) {
      initialized.current = true;
      snapshot.current = {
        provider: { ...current.provider },
        translation: { ...current.translation },
        primaryLang: current.language.primaryLang,
        secondLang: current.language.secondLang,
        showBlockBadges: current.ui.showBlockBadges,
      };
      setProvider({ ...current.provider });
      setTranslation({ ...current.translation });
      setLanguage({ ...current.language });
      setShowBadges(current.ui.showBlockBadges);
      setApiKey(null);
      clearTestResult();
    }
  }, [open, settings, clearTestResult]);

  if (!open || !provider || !translation || !language) {
    return null;
  }

  const updateProvider = (patch: Partial<ProviderForm>) => {
    setProvider((current) => (current ? { ...current, ...patch } : current));
  };

  const updateTranslation = (patch: Partial<TranslationSettingsView>) => {
    setTranslation((current) => (current ? { ...current, ...patch } : current));
  };

  const primaryLang = language.primaryLang.trim();
  const secondLang = language.secondLang.trim();
  const languageValid =
    (primaryLang.length === 0 || LANGUAGE_TAG.test(primaryLang)) &&
    (secondLang.length === 0 || LANGUAGE_TAG.test(secondLang)) &&
    (primaryLang.length === 0 || secondLang.length === 0 || !sameLanguage(primaryLang, secondLang));
  const baseUrlValid =
    provider.kind === 'mock' ||
    provider.baseUrl.trim().length === 0 ||
    /^https?:\/\/\S+$/i.test(provider.baseUrl.trim());
  const valid =
    languageValid &&
    baseUrlValid &&
    (provider.kind === 'mock' || (provider.model.trim().length > 0 && provider.baseUrl.trim().length > 0));

  const save = () => {
    if (!valid) {
      return;
    }
    const initial = snapshot.current;
    if (initial) {
      const providerPatch = diffFields(initial.provider, provider);
      const translationPatch = diffFields(initial.translation, translation);
      const languagePatch: Partial<Pick<LanguageSettingsView, 'primaryLang' | 'secondLang'>> = {};
      if (language.primaryLang !== initial.primaryLang) {
        languagePatch.primaryLang = primaryLang;
      }
      if (language.secondLang !== initial.secondLang) {
        languagePatch.secondLang = secondLang;
      }
      const uiPatch =
        showBadges === initial.showBlockBadges ? {} : { showBlockBadges: showBadges };
      if (
        !isEmptyPatch(providerPatch) ||
        !isEmptyPatch(translationPatch) ||
        !isEmptyPatch(languagePatch) ||
        !isEmptyPatch(uiPatch) ||
        apiKey !== null
      ) {
        postMessage({
          type: 'settings',
          ...(isEmptyPatch(providerPatch) ? {} : { provider: providerPatch }),
          ...(apiKey !== null ? { apiKey } : {}),
          ...(isEmptyPatch(translationPatch) ? {} : { translation: translationPatch }),
          ...(isEmptyPatch(languagePatch) ? {} : { language: languagePatch }),
          ...(isEmptyPatch(uiPatch) ? {} : { ui: uiPatch }),
        });
      }
    }
    close();
  };

  const test = () => {
    postMessage({
      type: 'testProvider',
      provider,
      ...(apiKey !== null && apiKey.length > 0 ? { apiKey } : {}),
    });
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal settings-modal">
        <h2>Bilingual Editor Settings</h2>

        <section className="settings-section">
          <h3>Languages</h3>
          <label className="field">
            <span>Primary language</span>
            <input
              type="text"
              value={language.primaryLang}
              placeholder="Leave empty to ask when creating a document"
              list="settings-languages"
              spellCheck={false}
              onChange={(event) =>
                setLanguage((current) =>
                  current ? { ...current, primaryLang: event.target.value } : current,
                )
              }
            />
          </label>
          <label className="field">
            <span>Second language</span>
            <input
              type="text"
              value={language.secondLang}
              list="settings-languages"
              spellCheck={false}
              onChange={(event) =>
                setLanguage((current) =>
                  current ? { ...current, secondLang: event.target.value } : current,
                )
              }
            />
          </label>
          <datalist id="settings-languages">
            {COMMON_LANGUAGES.map((lang) => (
              <option key={lang} value={lang} />
            ))}
          </datalist>
          <p className="settings-hint">
            Leave a field empty to be asked for it when creating a document or importing Markdown. On
            import, the source language is detected automatically and pre-filled in the prompt; that
            detection never fills these settings.
          </p>
          {!languageValid ? (
            <div className="field-error">
              Enter valid BCP-47 language codes. If both are set, they must differ.
            </div>
          ) : null}
        </section>

        <section className="settings-section">
          <h3>Translation provider</h3>
          <label className="field">
            <span>Provider</span>
            <select
              value={provider.kind}
              onChange={(event) => updateProvider({ kind: event.target.value as ProviderForm['kind'] })}
            >
              <option value="openai-compatible">OpenAI-compatible</option>
              <option value="mock">Mock (no API key)</option>
            </select>
          </label>
          <label className="field">
            <span>Base URL</span>
            <input
              type="text"
              value={provider.baseUrl}
              placeholder="https://api.openai.com/v1"
              spellCheck={false}
              onChange={(event) => updateProvider({ baseUrl: event.target.value })}
              disabled={provider.kind === 'mock'}
            />
          </label>
          <label className="field">
            <span>Model</span>
            <input
              type="text"
              value={provider.model}
              placeholder="model name"
              spellCheck={false}
              onChange={(event) => updateProvider({ model: event.target.value })}
              disabled={provider.kind === 'mock'}
            />
          </label>
          <div className="field-row">
            <label className="field">
              <span>Temperature</span>
              <input
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={provider.temperature}
                onChange={(event) => updateProvider({ temperature: Number(event.target.value) })}
              />
            </label>
            <label className="field">
              <span>Timeout (ms)</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={provider.timeoutMs}
                onChange={(event) => updateProvider({ timeoutMs: Number(event.target.value) })}
              />
            </label>
          </div>
          <label className="field">
            <span>API key</span>
            <input
              type="password"
              value={apiKey ?? ''}
              placeholder={providerState?.hasApiKey ? '•••••• stored securely' : 'not set'}
              onChange={(event) => setApiKey(event.target.value)}
              disabled={provider.kind === 'mock'}
            />
          </label>
          <p className="settings-hint">
            The API key is stored in VS Code SecretStorage. It is never written to settings or logs, and the
            stored value is never sent back to this panel.
          </p>
          <div className="settings-inline-actions">
            <button type="button" onClick={test}>
              Test connection
            </button>
            {providerState?.hasApiKey ? (
              <button
                type="button"
                className="danger"
                onClick={() => {
                  postMessage({ type: 'settings', apiKey: '' });
                }}
              >
                Clear stored key
              </button>
            ) : null}
          </div>
          {testResult ? (
            <div className={testResult.ok ? 'test-ok' : 'test-fail'}>{testResult.message}</div>
          ) : null}
          {!baseUrlValid ? <div className="field-error">Base URL must start with http:// or https://.</div> : null}
        </section>

        <section className="settings-section">
          <h3>Translation</h3>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={translation.autoTranslate}
              onChange={(event) => updateTranslation({ autoTranslate: event.target.checked })}
            />
            <span>Translate edited blocks automatically</span>
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={translation.retranslateAfterUndo}
              onChange={(event) => updateTranslation({ retranslateAfterUndo: event.target.checked })}
            />
            <span>Retranslate blocks after undo</span>
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={showBadges} onChange={(event) => setShowBadges(event.target.checked)} />
            <span>Show block status badges</span>
          </label>
          <button type="button" className="link-button" onClick={() => setAdvanced((value) => !value)}>
            {advanced ? 'Hide advanced settings' : 'Advanced settings'}
          </button>
          {advanced ? (
            <div className="advanced-grid">
              <label className="field">
                <span>Debounce (ms)</span>
                <input
                  type="number"
                  min={0}
                  step={50}
                  value={translation.debounceMs}
                  onChange={(event) => updateTranslation({ debounceMs: Number(event.target.value) })}
                />
              </label>
              <label className="field">
                <span>Max concurrency</span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={translation.maxConcurrency}
                  onChange={(event) => updateTranslation({ maxConcurrency: Number(event.target.value) })}
                />
              </label>
              <label className="field">
                <span>Context blocks</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={translation.contextBlocks}
                  onChange={(event) => updateTranslation({ contextBlocks: Number(event.target.value) })}
                />
              </label>
              <label className="field">
                <span>Retries</span>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={translation.retryCount}
                  onChange={(event) => updateTranslation({ retryCount: Number(event.target.value) })}
                />
              </label>
            </div>
          ) : null}
        </section>

        <div className="modal-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={save} disabled={!valid}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
