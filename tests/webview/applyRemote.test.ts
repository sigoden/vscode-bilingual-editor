// @vitest-environment jsdom
import type { Editor } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';
import { applyRemoteBlocks } from '../../webview/src/editor/applyRemote';
import { documentWith, paragraph, slot } from '../factories';

function fakeEditor(blockId: string) {
  const dispatch = vi.fn();
  const tr = {
    replaceWith: vi.fn(),
    setMeta: vi.fn(),
  };
  const editor = {
    state: {
      doc: {
        descendants: (visit: (node: { attrs: Record<string, unknown>; nodeSize: number }, pos: number) => boolean | void) => {
          visit({ attrs: { blockId }, nodeSize: 4 }, 1);
        },
      },
      tr,
    },
    schema: { nodeFromJSON: (value: unknown) => value },
    view: { dispatch },
  } as unknown as Editor;
  return { editor, tr, dispatch };
}

describe('applyRemoteBlocks', () => {
  const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
  const block = doc.blocks[0]!;

  it('reports applied block ids so the caller can advance only their revisions', () => {
    const { editor, tr, dispatch } = fakeEditor('b_one');
    expect(applyRemoteBlocks(editor, [block], 'en')).toEqual(['b_one']);
    expect(tr.replaceWith).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('does not report blocks that are missing from this pane', () => {
    const { editor, tr, dispatch } = fakeEditor('b_other');
    expect(applyRemoteBlocks(editor, [block], 'en')).toEqual([]);
    expect(tr.replaceWith).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
