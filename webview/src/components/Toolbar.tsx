import type { BilingualDocument } from '../../../src/document/model';
import type { ProviderState } from '../bridge/messages';
import { useUiStore } from '../stores/uiStore';
import { LanguageSelect } from './LanguageSelect';

interface ToolbarProps {
  doc: BilingualDocument;
  fileName: string;
  provider: ProviderState | null;
  dirty: boolean;
  onSetLanguages: (primary?: string, secondary?: string) => void;
  onRetranslateAll: () => void;
}

function providerLabel(provider: ProviderState | null): string {
  if (!provider) {
    return 'Provider: unknown';
  }
  if (provider.paused) {
    return 'Provider: paused';
  }
  if (provider.kind === 'mock') {
    return 'Provider: mock';
  }
  if (!provider.configured) {
    return 'Provider: not configured';
  }
  return 'Provider: ready';
}

export function Toolbar({ doc, fileName, provider, dirty, onSetLanguages, onRetranslateAll }: ToolbarProps) {
  const openSettings = useUiStore((state) => state.openSettings);
  const chipClass = !provider?.configured
    ? 'chip chip-warning'
    : provider.paused
      ? 'chip chip-error'
      : 'chip chip-ready';

  return (
    <header className="toolbar">
      <div className="toolbar-languages">
        <LanguageSelect
          label="Primary"
          value={doc.meta.primaryLang}
          otherValue={doc.meta.secondaryLang}
          onChange={(value) => onSetLanguages(value, undefined)}
        />
        <span className="direction" aria-label="translation direction">
          →
        </span>
        <LanguageSelect
          label="Secondary"
          value={doc.meta.secondaryLang}
          otherValue={doc.meta.primaryLang}
          onChange={(value) => onSetLanguages(undefined, value)}
        />
      </div>
      <span className="toolbar-title" title={fileName}>
        {fileName}
      </span>
      <div className={`${chipClass} provider-chip`} title={provider?.reason ?? providerLabel(provider)}>
        {providerLabel(provider)}
      </div>
      <div className="toolbar-actions">
        <button type="button" onClick={onRetranslateAll}>
          Retranslate
        </button>
        <button type="button" onClick={openSettings}>
          Settings
        </button>
        <span className={`save-chip ${dirty ? 'is-dirty' : ''}`}>{dirty ? 'Unsaved' : 'Saved'}</span>
      </div>
    </header>
  );
}
