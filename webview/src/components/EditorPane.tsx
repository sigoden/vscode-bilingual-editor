import { EditorContent, useEditor } from '@tiptap/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { BilingualDocument, BlockNode, BlockStatus, TranslationErrorCode } from '../../../src/document/model';
import { postMessage } from '../bridge/messages';
import { useDocumentStore } from '../stores/documentStore';
import { useUiStore } from '../stores/uiStore';
import { createExtensions } from '../editor/extensions';
import type { BlockHighlightState } from '../editor/blockHighlight';
import type { PMDocument } from '../editor/schema';
import {
  editorContentFromModel,
  logicalFromPmDocument,
  revisionMapFromBlocks,
  type LogicalNode,
} from '../editor/logical';
import { diffLogical } from '../editor/diff';
import { applyRemoteBlocks, captureScroll, captureSelection, getScrollContainer, normalizeScrollAnchor, restoreScroll, restoreSelection, scrollToAnchor, topVisibleAnchor } from '../editor/applyRemote';
import { BlockBadge } from './BlockBadge';
import { BlockAction } from './BlockAction';
import { getSavedState, saveState, type SavedViewState } from '../bridge/vscodeApi';

interface EditorPaneProps {
  side: 'primary' | 'secondary';
  lang: string;
  doc: BilingualDocument;
  readOnly: boolean;
  statuses: Record<string, BlockStatus>;
  errors: Record<string, TranslationErrorCode>;
  showBadges: boolean;
}

export function EditorPane({ side, lang, doc, readOnly, statuses, errors, showBadges }: EditorPaneProps) {
  const rebuild = useDocumentStore((state) => state.rebuild);
  const patch = useDocumentStore((state) => state.patch);
  const bumpRevision = useDocumentStore((state) => state.bumpRevision);
  const requestScroll = useUiStore((state) => state.requestScroll);
  const scrollRequest = useUiStore((state) => state.scrollRequest);
  const hoveredBlockId = useUiStore((state) => state.hoveredBlockId);
  const activeBlockId = useUiStore((state) => state.activeBlockId);
  const setActiveBlock = useUiStore((state) => state.setActiveBlock);

  const [actionBlockId, setActionBlockId] = useState<string | null>(null);
  const [composingState, setComposingState] = useState(false);

  const lastLogical = useRef<LogicalNode[]>([]);
  const revisionMap = useRef<Map<string, number>>(new Map());
  const applyingRemote = useRef(false);
  const composing = useRef(false);
  const pendingCompositionUpdate = useRef(false);
  const pendingRebuild = useRef(false);
  const lastRebuildSeq = useRef(-1);
  const lastPatchSeq = useRef(-1);
  const programmaticScrollUntil = useRef(0);
  const savedStateApplied = useRef(false);
  const highlight = useRef<BlockHighlightState>({ hovered: null, active: null });
  const langRef = useRef(lang);
  const docRef = useRef(doc);
  langRef.current = lang;
  docRef.current = doc;
  const timers = useRef<number[]>([]);
  const frames = useRef<number[]>([]);
  const mounted = useRef(true);

  const later = useCallback((run: () => void, delay = 0) => {
    timers.current.push(
      window.setTimeout(() => {
        if (mounted.current) {
          run();
        }
      }, delay),
    );
  }, []);

  const frame = useCallback((run: () => void) => {
    frames.current.push(
      requestAnimationFrame(() => {
        if (mounted.current) {
          run();
        }
      }),
    );
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const timer of timers.current) {
        window.clearTimeout(timer);
      }
      for (const handle of frames.current) {
        cancelAnimationFrame(handle);
      }
    };
  }, []);

  const refreshSnapshot = useCallback((editor: Editor, blocks?: BlockNode[]) => {
    lastLogical.current = logicalFromPmDocument(editor.getJSON() as unknown as PMDocument);
    if (blocks) {
      const updates = revisionMapFromBlocks(blocks, langRef.current);
      for (const [blockId, revision] of updates) {
        revisionMap.current.set(blockId, revision);
      }
    }
  }, []);

  const sendUpdate = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || readOnlyRef.current) {
      return;
    }
    const next = logicalFromPmDocument(editor.getJSON() as unknown as PMDocument);
    const diff = diffLogical(lastLogical.current, next, revisionMap.current, langRef.current);
    lastLogical.current = next;
    if (diff.ops.length === 0) {
      return;
    }
    for (const [blockId, revision] of diff.revisionUpdates) {
      revisionMap.current.set(blockId, revision);
    }
    const store = useDocumentStore.getState();
    const baseRevision = store.docRevision;
    bumpRevision();
    postMessage({
      type: 'edit',
      ops: diff.ops,
      docRevision: baseRevision,
      lang: langRef.current,
    });
  }, [bumpRevision]);

  const editorRef = useRef<Editor | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  const editor = useEditor(
    {
      extensions: createExtensions(
        side === 'primary' ? `Start writing in ${lang}…` : `Start writing in ${lang}, or wait for translation…`,
        highlight.current,
      ),
      content: editorContentFromModel(doc, lang),
      editable: !readOnly,
      editorProps: {
        attributes: {
          class: 'bilingual-prose',
          lang,
          dir: 'auto',
          spellcheck: 'true',
        },
        handleKeyDown: (_view, event) => {
          if (composing.current || !(event.ctrlKey || event.metaKey) || event.altKey) {
            return false;
          }
          const key = event.key.toLowerCase();
          if (key === 'z' && !event.shiftKey) {
            event.preventDefault();
            postMessage({ type: 'command', command: 'undo' });
            return true;
          }
          if ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)) {
            event.preventDefault();
            postMessage({ type: 'command', command: 'redo' });
            return true;
          }
          return false;
        },
        handleDOMEvents: {
          compositionstart: () => {
            composing.current = true;
            setComposingState(true);
            return false;
          },
          compositionend: () => {
            composing.current = false;
            later(() => {
              if (pendingCompositionUpdate.current) {
                pendingCompositionUpdate.current = false;
                sendUpdate();
              }
              applyLatestPatch();
              if (pendingRebuild.current) {
                pendingRebuild.current = false;
                const state = useDocumentStore.getState();
                rebuildEditor(state.rebuild.skipLang);
              }
              setComposingState(false);
            }, 0);
            return false;
          },
        },
      },
      onSelectionUpdate: ({ editor: current }) => {
        const selection = captureSelection(current);
        setActiveBlock(selection?.blockId ?? null);
        setActionBlockId(selection?.blockId ?? null);
        if (selection?.blockId) {
          const targetLang =
            docRef.current.meta.primaryLang === langRef.current
              ? docRef.current.meta.secondaryLang
              : docRef.current.meta.primaryLang;
          postMessage({ type: 'focusBlock', unitId: selection.blockId, targetLang });
        }
      },
      onUpdate: ({ transaction }) => {
        if (transaction.getMeta('bilingualRemote') || applyingRemote.current) {
          return;
        }
        if (!transaction.docChanged) {
          return;
        }
        if (composing.current) {
          pendingCompositionUpdate.current = true;
          return;
        }
        sendUpdate();
      },
    },
    [lang],
  );

  editorRef.current = editor ?? null;

  useEffect(() => {
    if (editor) {
      refreshSnapshot(editor, doc.blocks);
    }
    // Initial snapshot only. Later updates are driven by host signals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, refreshSnapshot]);

  const rebuildEditor = useCallback(
    (skipLang?: string) => {
      const current = editorRef.current;
      if (!current || skipLang === langRef.current) {
        return;
      }
      const selection = captureSelection(current);
      const scroll = captureScroll(current);
      const wasFocused = current.isFocused;
      applyingRemote.current = true;
      try {
        current.commands.setContent(editorContentFromModel(docRef.current, langRef.current), false);
      } finally {
        applyingRemote.current = false;
      }
      refreshSnapshot(current, docRef.current.blocks);
      if (wasFocused) {
        restoreSelection(current, selection);
      }
      frame(() => {
        restoreScroll(current, scroll);
        if (!savedStateApplied.current) {
          savedStateApplied.current = true;
          const saved = getSavedState<SavedViewState>();
          const anchor = normalizeScrollAnchor(saved?.scroll?.[langRef.current]);
          if (anchor) {
            scrollToAnchor(current, anchor);
          }
        }
      });
    },
    [frame, refreshSnapshot],
  );

  const applyLatestPatch = useCallback(() => {
    const current = editorRef.current;
    if (!current) {
      return;
    }
    const state = useDocumentStore.getState();
    if (state.patch.seq === lastPatchSeq.current) {
      return;
    }
    if (!state.patch.langs.includes(langRef.current)) {
      lastPatchSeq.current = state.patch.seq;
      return;
    }
    if (composing.current) {
      return;
    }
    lastPatchSeq.current = state.patch.seq;
    const selection = captureSelection(current);
    const scroll = captureScroll(current);
    const wasFocused = current.isFocused;
    applyingRemote.current = true;
    let appliedIds: string[];
    try {
      appliedIds = applyRemoteBlocks(current, state.patch.blocks, langRef.current);
    } finally {
      applyingRemote.current = false;
    }
    if (wasFocused) {
      restoreSelection(current, selection);
    }
    frame(() => restoreScroll(current, scroll));
    if (appliedIds.length === state.patch.blocks.length) {
      refreshSnapshot(current, state.patch.blocks);
    } else {
      // A block that cannot be patched means this pane's structure is stale.
      // Rebuild from the authoritative document instead of advancing its revision.
      rebuildEditor();
    }
  }, [frame, rebuildEditor, refreshSnapshot]);

  useEffect(() => {
    const current = editorRef.current;
    if (!current) {
      return;
    }
    if (rebuild.seq === lastRebuildSeq.current) {
      return;
    }
    if (composing.current) {
      pendingRebuild.current = true;
      return;
    }
    lastRebuildSeq.current = rebuild.seq;
    rebuildEditor(rebuild.skipLang);
  }, [rebuild.seq, rebuild.skipLang, rebuildEditor]);

  useEffect(() => {
    if (!editor) {
      return;
    }
    applyLatestPatch();
  }, [patch.seq, editor, applyLatestPatch]);

  useEffect(() => {
    if (!editor) {
      return;
    }
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  useEffect(() => {
    if (!editor) {
      return;
    }
    const container = getScrollContainer(editor);
    if (!container) {
      return;
    }
    const handler = () => {
      if (Date.now() < programmaticScrollUntil.current) {
        return;
      }
      const anchor = topVisibleAnchor(editor);
      if (anchor) {
        requestScroll(anchor, langRef.current);
        const saved = getSavedState<SavedViewState>() ?? {};
        saveState({ ...saved, scroll: { ...(saved.scroll ?? {}), [langRef.current]: anchor } });
      }
    };
    container.addEventListener('scroll', handler, { passive: true });
    return () => container.removeEventListener('scroll', handler);
  }, [editor, requestScroll]);

  useEffect(() => {
    if (!editor || !scrollRequest || scrollRequest.fromLang === langRef.current) {
      return;
    }
    programmaticScrollUntil.current = Date.now() + 150;
    scrollToAnchor(editor, scrollRequest.anchor);
  }, [scrollRequest?.seq, editor]);

  useEffect(() => {
    if (!editor) {
      return;
    }
    if (highlight.current.hovered === hoveredBlockId && highlight.current.active === activeBlockId) {
      return;
    }
    highlight.current.hovered = hoveredBlockId;
    highlight.current.active = activeBlockId;
    editor.view.dispatch(editor.state.tr);
  }, [editor, hoveredBlockId, activeBlockId]);

  return (
    <section className={`pane pane-${side}`} aria-label={`${lang} pane`}>
      <div className="pane-scroll">
        <EditorContent editor={editor} />
        {showBadges && editor ? (
          <BlockBadge
            editor={editor}
            lang={lang}
            doc={doc}
            statuses={statuses}
            errors={errors}
          />
        ) : null}
        {side === 'secondary' && editor ? (
          <BlockAction
            editor={editor}
            doc={doc}
            lang={lang}
            activeBlockId={actionBlockId}
            composing={composingState}
            readOnly={readOnly}
          />
        ) : null}
      </div>
    </section>
  );
}

export type { SavedViewState };
