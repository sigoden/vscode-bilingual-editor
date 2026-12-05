import { useEffect, useRef, useState } from 'react';
import type { BilingualDocument } from '../../../src/document/model';
import type { ProviderState } from '../bridge/messages';
import { LanguageSelect } from './LanguageSelect';

interface ToolbarProps {
  doc: BilingualDocument;
  provider: ProviderState | null;
  readOnly?: boolean;
  onSetLanguages: (primary?: string, secondary?: string) => void;
  onSwapLanguages: () => void;
  onSyncFromMarkdown: () => void;
  onRetranslateAll: () => void;
  onExportMarkdown: (which: 'primary' | 'secondary') => void;
}

const TRANSLATE_ICON =
  'M12.87,15.07L10.33,12.56L10.36,12.53C12.1,10.59 13.34,8.36 14.07,6H17V4H10V2H8V4H1V6H12.17C11.5,7.92 10.44,9.75 9,11.35C8.07,10.32 7.3,9.19 6.69,8H4.69C5.42,9.63 6.42,11.17 7.67,12.56L2.58,17.58L4,19L9,14L12.11,17.11L12.87,15.07M18.5,10H16.5L12,22H14L15.12,19H19.87L21,22H23L18.5,10M15.88,17L17.5,12.67L19.12,17H15.88Z';
const ELLIPSIS_ICON =
  'M4 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm5 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm5 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0z';
const SWAP_ICON =
  'M6.99,11L3,15l3.99,4v-3H14v-2H6.99v-3zM21,9l-3.99-4v3H10v2h7.01v3L21,9z';

function ToolbarIcon({ path, viewBox = '0 0 16 16' }: { path: string; viewBox?: string }) {
  return (
    <svg width="16" height="16" viewBox={viewBox} aria-hidden="true" focusable="false" fill="currentColor">
      <path d={path} />
    </svg>
  );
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
  readOnly = false,
  onSetLanguages,
  onSwapLanguages,
  onSyncFromMarkdown,
  onRetranslateAll,
  onExportMarkdown,
}: ToolbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!moreRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        moreButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const chipClass = !provider?.configured
    ? 'chip chip-warning'
    : provider.paused
      ? 'chip chip-error'
      : 'chip chip-ready';

  const exportMarkdown = (which: 'primary' | 'secondary') => {
    setMenuOpen(false);
    onExportMarkdown(which);
  };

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
          className="toolbar-icon toolbar-swap"
          aria-label="Swap languages"
          title="Swap source and target languages (undoable)"
          disabled={readOnly}
          onClick={onSwapLanguages}
        >
          <ToolbarIcon path={SWAP_ICON} viewBox="0 0 24 24" />
        </button>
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
          className="toolbar-icon"
          aria-label="Retranslate"
          onClick={onRetranslateAll}
          disabled={readOnly}
          title="Retranslate: send every translation unit to the configured provider again. This may incur API costs."
        >
          <ToolbarIcon path={TRANSLATE_ICON} viewBox="0 0 24 24" />
        </button>
        <div className="toolbar-more" ref={moreRef}>
          <button
            type="button"
            className="toolbar-icon"
            aria-label="More"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="More actions"
            onClick={() => setMenuOpen((open) => !open)}
            ref={moreButtonRef}
          >
            <ToolbarIcon path={ELLIPSIS_ICON} />
          </button>
          {menuOpen ? (
            <div className="toolbar-menu" role="menu" aria-label="More actions">
              <button
                type="button"
                role="menuitem"
                className="toolbar-menu-item"
                disabled={readOnly}
                title="Choose a Markdown file and apply its updates to the primary column."
                onClick={() => {
                  setMenuOpen(false);
                  onSyncFromMarkdown();
                }}
              >
                Sync from source
              </button>
              <button
                type="button"
                role="menuitem"
                className="toolbar-menu-item"
                onClick={() => exportMarkdown('primary')}
              >
                Export source markdown
              </button>
              <button
                type="button"
                role="menuitem"
                className="toolbar-menu-item"
                onClick={() => exportMarkdown('secondary')}
              >
                Export target markdown
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
