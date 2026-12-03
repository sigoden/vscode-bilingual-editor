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
  onSyncFromMarkdown: () => void;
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
  onSyncFromMarkdown,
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
        <LanguageSelect
          label="Secondary language"
          value={doc.meta.secondaryLang}
          otherValue={doc.meta.primaryLang}
          disabled={readOnly}
          onChange={(value) => onSetLanguages(undefined, value)}
        />
      </div>
      <div
        className={`${chipClass} provider-chip`}
        title={provider?.reason || providerLabel(provider)}
      >
        {providerLabel(provider)}
      </div>
      <div className="toolbar-actions">
        <button
          type="button"
          onClick={onRetranslateAll}
          disabled={readOnly}
          title="Send every translation unit to the configured provider again. This may incur API costs."
        >
          Retranslate
        </button>
        <button
          type="button"
          onClick={onSyncFromMarkdown}
          disabled={readOnly}
          title="Apply updates from the source Markdown file to the primary column. Existing translations are kept."
        >
          Sync from Source
        </button>
        <button type="button" onClick={openSettings} title="Open editor settings">
          Settings
        </button>
        <span
          className={`save-chip ${dirty ? 'is-dirty' : ''}`}
          title={
            dirty
              ? 'Changes are queued for write-back to the document.'
              : 'All changes have been written to the document.'
          }
        >
          {dirty ? 'Unsaved' : 'Saved'}
        </span>
      </div>
    </header>
  );
}
