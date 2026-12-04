import type { Editor } from '@tiptap/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BlockNode, BlockStatus, BilingualDocument, TranslationErrorCode } from '../../../src/document/model';
import { ERROR_MESSAGES } from '../../../src/translation/errors';
import { postMessage } from '../bridge/messages';
import { useUiStore } from '../stores/uiStore';

interface DotPosition {
  blockId: string;
  top: number;
  status: BlockStatus;
  error?: TranslationErrorCode;
}

interface BlockBadgeProps {
  editor: Editor;
  lang: string;
  doc: BilingualDocument;
  statuses: Record<string, BlockStatus>;
  errors: Record<string, TranslationErrorCode>;
}

function findBlock(blocks: BlockNode[], id: string): BlockNode | undefined {
  for (const block of blocks) {
    if (block.id === id) {
      return block;
    }
    if ('children' in block) {
      const found = findBlock(block.children, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

function revisionOf(block: BlockNode | undefined, lang: string): number | undefined {
  if (!block) {
    return undefined;
  }
  if (block.type === 'heading' || block.type === 'paragraph' || block.type === 'tableCell') {
    return block.langs[lang]?.revision;
  }
  if (block.type === 'image') {
    return block.alt[lang]?.revision;
  }
  if (block.type === 'codeBlock') {
    return block.langs[lang]?.revision;
  }
  return undefined;
}

const STATUS_LABELS: Record<BlockStatus, string> = {
  synced: 'Synced',
  outdated: 'Outdated',
  manual: 'Manually edited',
  empty: 'Empty',
  pending: 'Queued',
  translating: 'Translating',
  error: 'Error',
};

export function BlockBadge({ editor, lang, doc, statuses, errors }: BlockBadgeProps) {
  const [dots, setDots] = useState<DotPosition[]>([]);
  const [selected, setSelected] = useState<DotPosition | null>(null);
  const setHovered = useUiStore((state) => state.setHoveredBlock);

  const recompute = useCallback(() => {
    const container = editor.view.dom.closest('.pane-scroll') as HTMLElement | null;
    if (!container) {
      return;
    }
    const next: DotPosition[] = [];
    const containerRect = container.getBoundingClientRect();
    const elements = editor.view.dom.querySelectorAll<HTMLElement>('[data-block-id]');
    elements.forEach((element) => {
      const blockId = element.getAttribute('data-block-id');
      if (!blockId) {
        return;
      }
      const status = statuses[blockId];
      if (!status) {
        return;
      }
      // One dot per table row; cells (and the table itself) are not units.
      if (element.closest('table') && element.tagName !== 'TR') {
        return;
      }
      const rect = element.getBoundingClientRect();
      const top = rect.top - containerRect.top + container.scrollTop;
      if (top < -20 || top > container.scrollHeight + 20) {
        return;
      }
      next.push({
        blockId,
        top,
        status,
        ...(errors[blockId] ? { error: errors[blockId] } : {}),
      });
    });
    next.sort((a, b) => a.top - b.top);
    setDots(next);
  }, [editor, statuses, errors]);

  useEffect(() => {
    recompute();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(recompute);
    };
    const container = editor.view.dom.closest('.pane-scroll') as HTMLElement | null;
    const observer = new ResizeObserver(schedule);
    if (container) {
      container.addEventListener('scroll', schedule, { passive: true });
      observer.observe(container);
    }
    editor.on('update', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      if (container) {
        container.removeEventListener('scroll', schedule);
      }
      editor.off('update', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [editor, recompute]);

  const selectedBlock = selected ? findBlock(doc.blocks, selected.blockId) : undefined;

  return (
    <div className="block-badges" aria-hidden={false}>
      {dots.map((dot) => (
        <button
          key={dot.blockId}
          type="button"
          className={`block-dot status-${dot.status}`}
          style={{ top: `${dot.top}px` }}
          title={`${STATUS_LABELS[dot.status]}${dot.error ? `: ${ERROR_MESSAGES[dot.error]}` : ''}`}
          onMouseEnter={() => setHovered(dot.blockId)}
          onMouseLeave={() => setHovered(null)}
          onClick={(event) => {
            event.stopPropagation();
            setSelected(dot);
          }}
        />
      ))}
      {selected ? (
        <div
          className="block-popover"
          style={{ top: `${selected.top + 10}px` }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="block-popover-header">
            <strong>{STATUS_LABELS[selected.status]}</strong>
            <button type="button" className="icon-button" onClick={() => setSelected(null)} aria-label="Close">
              ×
            </button>
          </div>
          <div className="block-popover-meta">
            <span>{lang}</span>
            {revisionOf(selectedBlock, lang) !== undefined ? (
              <span>revision {revisionOf(selectedBlock, lang)}</span>
            ) : null}
            {selected.error ? <span className="error-text">{ERROR_MESSAGES[selected.error]}</span> : null}
          </div>
          <div className="block-popover-actions">
            <button
              type="button"
              title={`Translate this block from ${lang} into the other pane`}
              onClick={() => {
                postMessage({ type: 'retranslate', unitIds: [selected.blockId], sourceLang: lang });
                setSelected(null);
              }}
            >
              Translate to other pane
            </button>
            <button
              type="button"
              title={`Copy this block's ${lang} text to the clipboard`}
              onClick={() => {
                postMessage({ type: 'copySource', unitId: selected.blockId, lang });
                setSelected(null);
              }}
            >
              Copy text
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
