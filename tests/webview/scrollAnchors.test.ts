// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import {
  captureScroll,
  normalizeScrollAnchor,
  scrollToAnchor,
  topVisibleAnchor,
} from '../../webview/src/editor/applyRemote';

const CONTAINER_TOP = 100;

type Box = { top: number; height: number };
type Layout = Record<string, Box>;

function rect(top: number, height: number): DOMRect {
  return {
    top,
    bottom: top + height,
    left: 0,
    right: 500,
    width: 500,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function makePane(layout: Layout) {
  document.body.innerHTML = `
    <div class="pane-scroll">
      <div class="ProseMirror">
        <p data-block-id="p1"></p>
        <table data-block-id="t1"><tbody>
          <tr data-block-id="r1"><td data-block-id="c1"></td></tr>
          <tr data-block-id="r2"><td data-block-id="c2"></td></tr>
          <tr data-block-id="r3"><td data-block-id="c3"></td></tr>
        </tbody></table>
        <p data-block-id="p2"></p>
      </div>
    </div>`;
  const container = document.querySelector<HTMLElement>('.pane-scroll')!;
  const dom = document.querySelector<HTMLElement>('.ProseMirror')!;
  container.getBoundingClientRect = () => rect(CONTAINER_TOP, 300);
  for (const [id, box] of Object.entries(layout)) {
    const element = dom.querySelector<HTMLElement>(`[data-block-id="${id}"]`);
    if (!element) {
      throw new Error(`missing element for ${id}`);
    }
    element.getBoundingClientRect = () =>
      rect(CONTAINER_TOP + box.top - container.scrollTop, box.height);
  }
  return { editor: { view: { dom } } as unknown as Editor, container };
}

const longTable: Layout = {
  p1: { top: 0, height: 20 },
  t1: { top: 20, height: 1000 },
  r1: { top: 20, height: 300 },
  c1: { top: 20, height: 300 },
  r2: { top: 320, height: 300 },
  c2: { top: 320, height: 300 },
  r3: { top: 620, height: 400 },
  c3: { top: 620, height: 400 },
  p2: { top: 1020, height: 20 },
};

// A translated table has different row heights, so the same row sits at a
// different pixel offset in the follower pane.
const translatedTable: Layout = {
  p1: { top: 0, height: 20 },
  t1: { top: 20, height: 700 },
  r1: { top: 20, height: 180 },
  c1: { top: 20, height: 180 },
  r2: { top: 200, height: 220 },
  c2: { top: 200, height: 220 },
  r3: { top: 420, height: 300 },
  c3: { top: 420, height: 300 },
  p2: { top: 720, height: 20 },
};

describe('scroll anchors', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('anchors to the visible table row, not the whole table, and keeps the intra-block offset', () => {
    const { editor, container } = makePane(longTable);
    container.scrollTop = 450;

    expect(topVisibleAnchor(editor)).toEqual({ blockId: 'r2', delta: -130 });
    expect(captureScroll(editor)).toEqual({ blockId: 'r2', delta: -130 });
  });

  it('follows a row continuously as its delta changes during a long-table scroll', () => {
    const { editor, container } = makePane(translatedTable);

    expect(scrollToAnchor(editor, { blockId: 'r2', delta: -130 })).toBe(true);
    expect(container.scrollTop).toBe(330);

    // The old implementation pinned the block top to a fixed 8px, so sending
    // the same block id again produced no movement at all.
    expect(scrollToAnchor(editor, { blockId: 'r2', delta: -80 })).toBe(true);
    expect(container.scrollTop).toBe(280);
    expect(topVisibleAnchor(editor)).toEqual({ blockId: 'r2', delta: -80 });
  });

  it('returns false without moving when the anchor block is missing', () => {
    const { editor, container } = makePane(translatedTable);
    container.scrollTop = 120;

    expect(scrollToAnchor(editor, { blockId: 'missing', delta: -40 })).toBe(false);
    expect(container.scrollTop).toBe(120);
  });

  it('normalizes legacy string scroll state to a zero offset', () => {
    expect(normalizeScrollAnchor('r2')).toEqual({ blockId: 'r2', delta: 0 });
    expect(normalizeScrollAnchor({ blockId: 'r2', delta: -130 })).toEqual({
      blockId: 'r2',
      delta: -130,
    });
    expect(normalizeScrollAnchor(undefined)).toBeNull();
  });
});
