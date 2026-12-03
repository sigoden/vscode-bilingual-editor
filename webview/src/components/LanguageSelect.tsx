import { useEffect, useState } from 'react';

export const COMMON_LANGUAGES = [
  'en',
  'zh-CN',
  'zh-TW',
  'ja',
  'ko',
  'fr',
  'de',
  'es',
  'pt-BR',
  'ru',
  'ar',
  'hi',
  'it',
  'nl',
  'pl',
  'tr',
  'vi',
  'th',
  'id',
  'uk',
];

interface LanguageSelectProps {
  value: string;
  label: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  otherValue?: string;
}

const LANGUAGE_TAG = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;

export function LanguageSelect({ value, label, onChange, disabled, otherValue }: LanguageSelectProps) {
  const [draft, setDraft] = useState(value);
  const listId = `languages-${label.replace(/\s+/g, '-').toLowerCase()}`;

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = () => {
    const next = draft.trim();
    if (!next || next === otherValue || !LANGUAGE_TAG.test(next)) {
      setDraft(value);
      return;
    }
    if (next !== value) {
      onChange(next);
    }
  };

  const trimmed = draft.trim();
  const invalidReason = !trimmed
    ? 'Enter a language tag, for example en or zh-CN.'
    : trimmed === otherValue
      ? 'The two panes must use different languages.'
      : !LANGUAGE_TAG.test(trimmed)
        ? 'Use a BCP-47 language tag, for example en or zh-CN.'
        : undefined;

  return (
    <label className="language-select">
      <input
        type="text"
        value={draft}
        list={listId}
        disabled={disabled}
        spellCheck={false}
        aria-invalid={invalidReason ? true : undefined}
        title={invalidReason ?? 'Enter a BCP-47 language tag (e.g. en, zh-CN)'}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            (event.target as HTMLInputElement).blur();
          }
          if (event.key === 'Escape') {
            setDraft(value);
            (event.target as HTMLInputElement).blur();
          }
        }}
        aria-label={label}
      />
      <datalist id={listId}>
        {COMMON_LANGUAGES.map((lang) => (
          <option key={lang} value={lang} />
        ))}
      </datalist>
    </label>
  );
}
