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
}

export function LanguageSelect({ value, label, onChange, disabled }: LanguageSelectProps) {
  const [draft, setDraft] = useState(value);
  const listId = `languages-${label.replace(/\s+/g, '-').toLowerCase()}`;

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = () => {
    const next = draft.trim();
    if (next && next !== value) {
      onChange(next);
    } else {
      setDraft(value);
    }
  };

  return (
    <label className="language-select">
      <span className="language-label">{label}</span>
      <input
        type="text"
        value={draft}
        list={listId}
        disabled={disabled}
        spellCheck={false}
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
