import type { Editor } from '@tiptap/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BlockNode, BilingualDocument, LangCode } from '../../../src/document/model';
import { otherLang } from '../../../src/document/model';
import { findBlock } from '../../../src/document/ids';
import { isSlotEmpty, slotsForUnit } from '../../../src/document/units';
import { postMessage } from '../bridge/messages';

interface BlockActionProps {
  editor: Editor;
  doc: BilingualDocument;
  lang: LangCode;
  activeBlockId: string | null;
  composing: boolean;
  readOnly: boolean;
}

function rowIdForCell(doc: BilingualDocument, cellId: string): string | undefined {
  let found: string | undefined;
  const visit = (nodes: BlockNode[]) => {
    for (const node of nodes) {
      if (node.type === 'table') {
        for (const row of node.children) {
          if (row.type === 'tableRow' && row.children.some((cell) => cell.id === cellId)) {
            found = row.id;
          }
        }
      }
      if ('children' in node) {
        visit(node.children);
      }
    }
  };
  visit(doc.blocks);
  return found;
}

function unitIdFor(doc: BilingualDocument, blockId: string | null): string | undefined {
  if (!blockId) {
    return undefined;
  }
  const block = findBlock(doc.blocks, blockId);
  if (!block) {
    return undefined;
  }
  if (block.type === 'tableCell') {
    return rowIdForCell(doc, blockId);
  }
  if (
    block.type === 'paragraph' ||
    block.type === 'heading' ||
    block.type === 'tableRow' ||
    block.type === 'codeBlock' ||
    block.type === 'image'
  ) {
    return blockId;
  }
  return undefined;
}

function unitHasText(doc: BilingualDocument, unitId: string, lang: LangCode): boolean {
  const block = findBlock(doc.blocks, unitId);
  if (!block) {
    return false;
  }
  if (block.type === 'tableRow') {
    return block.children.some(
      (cell) => cell.type === 'tableCell' && !isSlotEmpty(cell.langs[lang]),
    );
  }
  const slots = slotsForUnit(block);
  return !!slots && !isSlotEmpty(slots[lang]);
}

/**
 * A lightbulb action anchored to the active unit in the secondary pane. It can
 * regenerate the unit's translation from the other pane or translate the
 * edited secondary text back into the other pane.
 */
export function BlockAction({ editor, doc, lang, activeBlockId, composing, readOnly }: BlockActionProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, flip: false });
  const rootRef = useRef<HTMLDivElement | null>(null);

  const unitId = unitIdFor(doc, activeBlockId);
  const sourceLang = otherLang(doc, lang);
  const canSync = unitId ? unitHasText(doc, unitId, lang) : false;
  const canRetranslate = unitId ? unitHasText(doc, unitId, sourceLang) : false;
  const disabled = readOnly || composing || (!canRetranslate && !canSync);
  const title = 'Translation actions for this block';

  const recompute = useCallback(() => {
    if (!unitId) {
      return;
    }
    const container = editor.view.dom.closest('.pane-scroll') as HTMLElement | null;
    const element = Array.from(editor.view.dom.querySelectorAll<HTMLElement>('[data-block-id]')).find(
      (node) => node.getAttribute('data-block-id') === unitId,
    );
    if (!container || !element) {
      return;
    }
    const rect = element.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    setPosition({
      top: rect.top - containerRect.top + container.scrollTop,
      flip: rect.top - containerRect.top > container.clientHeight - 80,
    });
  }, [editor, unitId]);

  useEffect(() => {
    if (!unitId) {
      return;
    }
    recompute();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(recompute);
    };
    const container = editor.view.dom.closest('.pane-scroll');
    const observer = new ResizeObserver(schedule);
    if (container) {
      container.addEventListener('scroll', schedule, { passive: true });
    }
    observer.observe(editor.view.dom);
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
  }, [editor, unitId, recompute]);

  useEffect(() => {
    setMenuOpen(false);
  }, [activeBlockId, doc]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  const retranslate = useCallback(() => {
    if (!unitId || readOnly || composing || !canRetranslate) {
      return;
    }
    setMenuOpen(false);
    postMessage({ type: 'retranslate', unitIds: [unitId], sourceLang: sourceLang, fresh: true });
  }, [unitId, readOnly, composing, canRetranslate, sourceLang]);

  const writeBack = useCallback(() => {
    if (!unitId || readOnly || composing || !canSync) {
      return;
    }
    setMenuOpen(false);
    postMessage({ type: 'retranslate', unitIds: [unitId], sourceLang: lang });
  }, [unitId, readOnly, composing, canSync, lang]);

  if (!unitId) {
    return null;
  }

  return (
    <div className="block-action" style={{ top: `${position.top}px` }} ref={rootRef}>
      <button
        type="button"
        className="block-action-button"
        aria-label="Open translation actions for this block"
        title={title}
        disabled={disabled}
        onClick={() => setMenuOpen((open) => !open)}
      >
        {'\u{1F4A1}'}
      </button>
      {menuOpen ? (
        <div className={`block-action-menu${position.flip ? ' is-flipped' : ''}`} role="menu">
          <button
            type="button"
            role="menuitem"
            className="block-action-item"
            title="Regenerate this block's translation from the other pane"
            disabled={readOnly || composing || !canRetranslate}
            onClick={retranslate}
          >
            Translate from other pane
          </button>
          <button
            type="button"
            role="menuitem"
            className="block-action-item"
            title={`Translate this block from ${lang} into the other pane`}
            disabled={readOnly || composing || !canSync}
            onClick={writeBack}
          >
            Translate to other pane
          </button>
        </div>
      ) : null}
    </div>
  );
}
