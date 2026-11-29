import type { BilingualDocument } from '../../../src/document/model';
import type { ProviderState } from '../bridge/messages';
import { useUiStore } from '../stores/uiStore';
import { LanguageSelect } from './LanguageSelect';

interface ToolbarProps {
  doc: BilingualDocument;
  provider: ProviderState | null;
  dirty: boolean;
  readOnly?: boolean;
  onSetLanguages: (primary?: string, secondary?: string) => void;
  onSwapLanguages: () => void;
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

export function Toolbar({
  doc,
  provider,
  dirty,
  readOnly = false,
  onSetLanguages,
  onSwapLanguages,
  onRetranslateAll,
}: ToolbarProps) {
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
          label="Primary language"
          value={doc.meta.primaryLang}
          otherValue={doc.meta.secondaryLang}
          disabled={readOnly}
          onChange={(value) => onSetLanguages(value, undefined)}
        />
        <button
          type="button"
          className="swap-languages"
          onClick={onSwapLanguages}
          disabled={readOnly}
          aria-label="Swap primary and secondary languages"
          title="Swap primary and secondary languages (the left side becomes the source)"
        >
          ⇆
        </button>
        <LanguageSelect
          label="Secondary language"
          value={doc.meta.secondaryLang}
          otherValue={doc.meta.primaryLang}
          disabled={readOnly}
          onChange={(value) => onSetLanguages(undefined, value)}
        />
      </div>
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
