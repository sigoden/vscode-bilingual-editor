import { useEffect } from 'react';
import type { BilingualDocument, BlockStatus } from '../../src/document/model';
import { onHostMessage, postMessage } from './bridge/messages';
import { useDocumentStore } from './stores/documentStore';
import { useUiStore } from './stores/uiStore';
import { EditorPane } from './components/EditorPane';
import { Toolbar } from './components/Toolbar';
import { StatusBar } from './components/StatusBar';
import { Banner } from './components/Banner';
import { SettingsPanel } from './components/SettingsPanel';
import { ConfirmDialog } from './components/ConfirmDialog';

function countNeedingLanguage(doc: BilingualDocument, lang: string): number {
  const sourceLang = doc.meta.primaryLang;
  let count = 0;
  const leafNeeds = (sourceRevision: number | undefined, target: { content?: unknown[]; text?: string; derivedFrom?: { lang: string; revision: number } | null; origin?: string } | undefined): boolean => {
    if (!target) {
      return true;
    }
    const empty = target.text !== undefined ? target.text.trim().length === 0 : (target.content ?? []).length === 0;
    if (empty) {
      return true;
    }
    if (!target.derivedFrom) {
      return false;
    }
    return !(target.derivedFrom.lang === sourceLang && target.derivedFrom.revision === (sourceRevision ?? 0));
  };
  const visit = (nodes: BilingualDocument['blocks']) => {
    for (const node of nodes) {
      if (node.type === 'table') {
        for (const row of node.children) {
          if (row.type !== 'tableRow') {
            continue;
          }
          let missing = false;
          for (const cell of row.children) {
            if (cell.type === 'tableCell' && leafNeeds(cell.langs[sourceLang]?.revision, cell.langs[lang])) {
              missing = true;
            }
          }
          if (missing) {
            count += 1;
          }
        }
        continue;
      }
      if (node.type === 'image') {
        if (leafNeeds(node.alt[sourceLang]?.revision, node.alt[lang])) {
          count += 1;
        }
        continue;
      }
      if (node.type === 'heading' || node.type === 'paragraph') {
        if (leafNeeds(node.langs[sourceLang]?.revision, node.langs[lang])) {
          count += 1;
        }
        continue;
      }
      if ('children' in node) {
        visit(node.children);
      }
    }
  };
  visit(doc.blocks);
  return count;
}

function unitIds(doc: BilingualDocument): string[] {
  const ids: string[] = [];
  const visit = (nodes: BilingualDocument['blocks']) => {
    for (const node of nodes) {
      if (node.type === 'table') {
        for (const row of node.children) {
          if (row.type === 'tableRow') {
            ids.push(row.id);
          }
        }
        continue;
      }
      if (node.type === 'image') {
        ids.push(node.id);
        continue;
      }
      if (node.type === 'heading' || node.type === 'paragraph') {
        ids.push(node.id);
        continue;
      }
      if ('children' in node) {
        visit(node.children);
      }
    }
  };
  visit(doc.blocks);
  return ids;
}

export function App() {
  const doc = useDocumentStore((state) => state.document);
  const statuses = useDocumentStore((state) => state.statuses);
  const errors = useDocumentStore((state) => state.errors);
  const provider = useDocumentStore((state) => state.provider);
  const settings = useDocumentStore((state) => state.settings);
  const queue = useDocumentStore((state) => state.queue);
  const dirty = useDocumentStore((state) => state.dirty);
  const readOnly = useDocumentStore((state) => state.readOnly);
  const invalid = useDocumentStore((state) => state.invalid);
  const readOnlyReason = useDocumentStore((state) => state.readOnlyReason);
  const canRevert = useDocumentStore((state) => state.canRevert);
  const canUndo = useDocumentStore((state) => state.canUndo);
  const toast = useDocumentStore((state) => state.toast);
  const setToast = useDocumentStore((state) => state.setToast);

  const openSettings = useUiStore((state) => state.openSettings);
  const requestConfirm = useUiStore((state) => state.requestConfirm);
  const dismissed = useUiStore((state) => state.dismissedBanners);
  const dismissBanner = useUiStore((state) => state.dismissBanner);

  useEffect(() => {
    const unsubscribe = onHostMessage((message) => {
      if (message.type === 'openSettings') {
        openSettings();
        return;
      }
      useDocumentStore.getState().applyHostMessage(message);
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, [openSettings]);

  useEffect(() => {
    if (!toast || toast.level === 'error') {
      return;
    }
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast, setToast]);

  if (!doc || !settings) {
    return (
      <div className="loading">
        <div className="spinner" />
        <p>Loading Bilingual Editor…</p>
      </div>
    );
  }

  const showBadges = settings.ui.showBlockBadges;

  const handleSetLanguages = async (primaryLang?: string, secondaryLang?: string) => {
    if (secondaryLang && secondaryLang !== doc.meta.secondaryLang) {
      const count = countNeedingLanguage(doc, secondaryLang);
      if (count > 0) {
        const confirmed = await requestConfirm({
          title: 'Change secondary language?',
          message: `${count} translation unit${count === 1 ? '' : 's'} will need translation into ${secondaryLang}. Existing translations are kept in the document.`,
          confirmLabel: 'Change language',
        });
        if (!confirmed) {
          return;
        }
      }
    }
    postMessage({
      type: 'setLanguages',
      ...(primaryLang ? { primaryLang } : {}),
      ...(secondaryLang ? { secondaryLang } : {}),
    });
  };

  const handleRetranslateAll = async () => {
    const ids = unitIds(doc);
    const stale = ids.filter((id) => {
      const status = statuses[id] as BlockStatus | undefined;
      return status && status !== 'synced';
    }).length;
    if (stale > 0) {
      const confirmed = await requestConfirm({
        title: 'Retranslate document?',
        message: `${stale} of ${ids.length} translation units are not synced. Every unit will be sent to the configured provider again, which may incur API costs.`,
        confirmLabel: 'Retranslate',
      });
      if (!confirmed) {
        return;
      }
    }
    postMessage({ type: 'retranslate', all: true });
  };

  return (
    <div className="app">
      <Toolbar
        doc={doc}
        provider={provider}
        dirty={dirty}
        readOnly={readOnly || invalid}
        onSetLanguages={(primary, secondary) => void handleSetLanguages(primary, secondary)}
        onSyncFromMarkdown={() => postMessage({ type: 'syncFromMarkdown' })}
        onRetranslateAll={() => void handleRetranslateAll()}
      />
      <div className="banners">
        {invalid ? (
          <Banner
            kind="error"
            message={readOnlyReason ?? 'The document is invalid and was opened read-only.'}
            actions={[
              ...(canUndo
                ? [
                    {
                      label: 'Undo last write',
                      title: 'Undo the last write to this document and restore its previous content',
                      onClick: () => postMessage({ type: 'command', command: 'undo' }),
                      primary: true,
                    },
                  ]
                : []),
              ...(canRevert
                ? [
                    {
                      label: 'Revert to last valid state',
                      title: 'Replace the document with the last known valid content',
                      onClick: () => postMessage({ type: 'revert' }),
                    },
                  ]
                : []),
              {
                label: 'Open as Text',
                title: 'Open the raw document in the default text editor',
                onClick: () => postMessage({ type: 'openAsText' }),
              },
            ]}
          />
        ) : null}
        {!invalid && provider && !provider.configured && !dismissed['provider'] ? (
          <Banner
            kind="warning"
            message="Translation is not configured. Add a provider, model and API key to start translating."
            actions={[
              { label: 'Configure', title: 'Open settings and choose a translation provider', onClick: openSettings, primary: true },
            ]}
            onDismiss={() => dismissBanner('provider')}
          />
        ) : null}
        {!invalid && provider?.configured && !dismissed['privacy'] ? (
          <Banner
            kind="info"
            message="Document content is sent only to your configured translation provider when a block needs translation."
            onDismiss={() => dismissBanner('privacy')}
          />
        ) : null}
        {provider?.paused ? (
          <Banner
            kind="error"
            message={`Translation is paused: ${provider.reason ?? 'too many provider failures'}.`}
            actions={[
              {
                label: 'Resume',
                title: 'Clear the failure counter and resume automatic translation',
                onClick: () => postMessage({ type: 'resume' }),
                primary: true,
              },
            ]}
          />
        ) : null}
      </div>
      <main className="panes">
        <EditorPane
          key={`primary-${doc.meta.primaryLang}`}
          side="primary"
          lang={doc.meta.primaryLang}
          doc={doc}
          readOnly={readOnly || invalid}
          statuses={statuses}
          errors={errors}
          showBadges={showBadges}
        />
        <div className="pane-divider" />
        <EditorPane
          key={`secondary-${doc.meta.secondaryLang}`}
          side="secondary"
          lang={doc.meta.secondaryLang}
          doc={doc}
          readOnly={readOnly || invalid}
          statuses={statuses}
          errors={errors}
          showBadges={showBadges}
        />
      </main>
      <StatusBar doc={doc} statuses={statuses} queue={queue} readOnly={readOnly || invalid} />
      <SettingsPanel />
      <ConfirmDialog />
      {toast ? (
        <div
          className={`toast toast-${toast.level}`}
          role={toast.level === 'error' ? 'alert' : 'status'}
          aria-live={toast.level === 'error' ? 'assertive' : 'polite'}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            className="icon-button toast-close"
            aria-label="Dismiss notification"
            title="Dismiss notification"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
}
