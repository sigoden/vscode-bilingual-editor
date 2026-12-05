// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/core';
import type { InitMessage } from '../../src/editor/protocol';
import { documentWith, paragraph, slot } from '../factories';

const posted: unknown[] = [];

class ResizeObserverStub {
  observe(): void {
    return;
  }
  unobserve(): void {
    return;
  }
  disconnect(): void {
    return;
  }
}

beforeAll(() => {
  (globalThis as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
    postMessage: (message: unknown) => posted.push(message),
    getState: () => undefined,
    setState: () => undefined,
  });
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (!globalThis.requestAnimationFrame) {
    (globalThis as unknown as { requestAnimationFrame: (callback: FrameRequestCallback) => number }).requestAnimationFrame = (callback) =>
      setTimeout(() => callback(Date.now()), 0) as unknown as number;
  }
  if (!globalThis.cancelAnimationFrame) {
    (globalThis as unknown as { cancelAnimationFrame: (handle: number) => void }).cancelAnimationFrame = (handle) =>
      clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
  }
});

function initMessage(): InitMessage {
  return {
    type: 'init',
    document: {
      version: 1,
      meta: {
        primaryLang: 'en',
        secondaryLang: 'zh-CN',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      blocks: [
        {
          id: 'b_smoke',
          type: 'paragraph',
          langs: {
            en: {
              content: [{ type: 'text', text: 'Hello from the webview smoke test.' }],
              revision: 1,
              origin: 'import',
              derivedFrom: null,
            },
          },
        },
        {
          id: 'b_table',
          type: 'table',
          children: [
            {
              id: 'b_row',
              type: 'tableRow',
              children: [
                {
                  id: 'b_cell_a',
                  type: 'tableCell',
                  attrs: { header: true },
                  langs: {
                    en: { content: [{ type: 'text', text: 'Cell A' }], revision: 1, origin: 'import', derivedFrom: null },
                  },
                },
                {
                  id: 'b_cell_b',
                  type: 'tableCell',
                  attrs: { header: true },
                  langs: {
                    en: { content: [{ type: 'text', text: 'Cell B' }], revision: 1, origin: 'import', derivedFrom: null },
                  },
                },
              ],
            },
            {
              id: 'b_row_added',
              type: 'tableRow',
              children: [
                {
                  id: 'b_cell_new_a',
                  type: 'tableCell',
                  attrs: {},
                  langs: {
                    en: { content: [{ type: 'text', text: 'Added row A' }], revision: 1, origin: 'import', derivedFrom: null },
                  },
                },
                {
                  id: 'b_cell_new_b',
                  type: 'tableCell',
                  attrs: {},
                  langs: {
                    en: { content: [{ type: 'text', text: 'Added row B' }], revision: 1, origin: 'import', derivedFrom: null },
                  },
                },
              ],
            },
          ],
        },
        {
          id: 'b_code',
          type: 'codeBlock',
          attrs: { language: 'ts' },
          langs: {
            en: { text: 'const value = 42;', revision: 1, origin: 'import', derivedFrom: null },
          },
        },
        {
          id: 'b_image',
          type: 'image',
          attrs: { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' },
          alt: { en: { text: 'Pixel', revision: 1, origin: 'import', derivedFrom: null } },
        },
        {
          id: 'b_raw',
          type: 'raw',
          attrs: { format: 'html', source: '<div>Raw passthrough</div>' },
        },
      ],
    },
    docRevision: 1,
    statuses: { b_smoke: 'outdated', b_image: 'empty' },
    errors: {},
    invalid: false,
    readOnly: false,
    canRevert: false,
    canUndo: false,
    provider: { configured: true, kind: 'mock', paused: false, hasApiKey: false },
    settings: {
      provider: {
        kind: 'mock',
        baseUrl: '',
        model: '',
        temperature: 0,
        timeoutMs: 30000,
      },
      translation: {
        autoTranslateOnEdit: true,
        debounceMs: 300,
        maxConcurrency: 4,
        contextBlocks: 2,
        retryCount: 2,
      },
      language: {
        primaryLang: '',
        secondLang: 'zh-CN',
      },
      ui: { showBlockBadges: true },
    },
    queue: { running: 0, maxConcurrency: 4, pending: 0, completed: 0, total: 0, failed: 0 },
  };
}

function actionEditor(blockId: string): Editor {
  const dom = document.createElement('div');
  const scroller = document.createElement('div');
  scroller.className = 'pane-scroll';
  scroller.appendChild(dom);
  document.body.appendChild(scroller);
  const element = document.createElement('p');
  element.setAttribute('data-block-id', blockId);
  dom.appendChild(element);
  return {
    view: { dom },
    on: () => undefined,
    off: () => undefined,
  } as unknown as Editor;
}

beforeEach(() => {
  posted.length = 0;
});

describe('webview React app', () => {
  it('mounts both panes and renders the initial document', async () => {
    const { App } = await import('../../webview/src/App');
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    const errors: Error[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error ?? new Error(event.message));
    window.addEventListener('error', onError);

    await act(async () => {
      root = createRoot(container);
      root.render(<App />);
    });
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data: initMessage() }));
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    expect(errors).toEqual([]);
    expect(container.querySelector('input[aria-label="Primary language"]')).not.toBeNull();
    expect(container.querySelector('input[aria-label="Secondary language"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Retranslate"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Swap languages"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="More"]')).not.toBeNull();
    expect(container.querySelector('.toolbar')?.textContent).not.toContain('Settings');
    expect(container.textContent).toContain('Hello from the webview smoke test.');
    expect(container.textContent).toContain('Cell A');
    expect(container.textContent).toContain('Added row A');
    expect(container.textContent).toContain('Added row B');
    expect(container.textContent).toContain('const value = 42;');
    expect(container.textContent).toContain('Raw passthrough');
    expect(container.textContent).toContain('1 outdated');
    expect(container.textContent).toContain('1 empty');
    expect(container.querySelectorAll('.pane').length).toBe(2);
    expect(container.querySelectorAll('table').length).toBe(2);
    expect(posted.some((message) => (message as { type?: string }).type === 'ready')).toBe(true);

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: 'blockUpdate',
            blocks: [
              {
                id: 'b_smoke',
                type: 'paragraph',
                langs: {
                  en: {
                    content: [{ type: 'text', text: 'Hello from the webview smoke test.' }],
                    revision: 1,
                    origin: 'import',
                    derivedFrom: null,
                  },
                  'zh-CN': {
                    content: [{ type: 'text', text: '你好，来自 Webview 测试。' }],
                    revision: 1,
                    origin: 'ai',
                    derivedFrom: { lang: 'en', revision: 1 },
                  },
                },
              },
              {
                id: 'b_cell_a',
                type: 'tableCell',
                attrs: { header: true },
                langs: {
                  en: {
                    content: [{ type: 'text', text: 'Cell A' }],
                    revision: 1,
                    origin: 'import',
                    derivedFrom: null,
                  },
                  'zh-CN': {
                    content: [{ type: 'text', text: '单元格 A' }],
                    revision: 1,
                    origin: 'ai',
                    derivedFrom: { lang: 'en', revision: 1 },
                  },
                },
              },
            ],
            docRevision: 2,
            langs: ['zh-CN'],
            reason: 'translation',
            statuses: { b_smoke: 'synced' },
            errors: {},
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    expect(errors).toEqual([]);
    expect(container.textContent).toContain('你好，来自 Webview 测试。');
    expect(container.textContent).toContain('单元格 A');
    const paneIds = Array.from(container.querySelectorAll('.pane')).map((pane) =>
      Array.from(pane.querySelectorAll('[data-block-id]')).map((node) =>
        node.getAttribute('data-block-id'),
      ),
    );
    expect(paneIds).toHaveLength(2);
    expect(paneIds[0]).toEqual(paneIds[1]);
    expect(paneIds[0]).toContain('b_cell_b');
    expect(paneIds[0]).toContain('b_code');
    expect(paneIds[0]).toContain('b_image');
    expect(paneIds[0]).toContain('b_raw');

    await act(async () => {
      root?.unmount();
    });
    container.remove();
    window.removeEventListener('error', onError);
  }, 15_000);

  it('saves only the settings that changed', async () => {
    const { App } = await import('../../webview/src/App');
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    const postedBefore = posted.length;

    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: initMessage() }));
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      const buttonByText = (text: string) =>
        Array.from(container.querySelectorAll('button')).find((button) => button.textContent === text);

      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'openSettings' } }));
      });

      const temperature = Array.from(container.querySelectorAll('input')).find((input) =>
        input.closest('label')?.textContent?.startsWith('Temperature'),
      );
      expect(temperature).toBeDefined();

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(temperature, '0.5');
        temperature?.dispatchEvent(new Event('input', { bubbles: true }));
      });

      await act(async () => {
        buttonByText('Save')?.click();
      });

      const settingsMessages = posted
        .slice(postedBefore)
        .filter((message) => (message as { type?: string }).type === 'settings');

      expect(settingsMessages).toEqual([{ type: 'settings', provider: { temperature: 0.5 } }]);
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('posts a forced write-back retranslate from the code action', async () => {
    const { BlockAction } = await import('../../webview/src/components/BlockAction');
    const postedBefore = posted.length;
    const doc = documentWith([
      paragraph('b_one', {
        en: slot('Original English', { revision: 1, origin: 'import' }),
        'zh-CN': slot('修改后的中文', { revision: 2, origin: 'user' }),
      }),
    ]);
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <BlockAction
            editor={actionEditor('b_one')}
            doc={doc}
            lang="zh-CN"
            activeBlockId="b_one"
            composing={false}
            readOnly={false}
          />,
        );
      });

      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]');
      expect(trigger).not.toBeNull();
      expect(trigger?.title).toBe('Translation actions for this block');
      await act(async () => {
        trigger?.click();
      });
      const items = Array.from(container.querySelectorAll<HTMLButtonElement>('.block-action-item'));
      expect(items.map((item) => item.textContent)).toEqual([
        'Translate from other pane',
        'Translate to other pane',
      ]);
      expect(items[0]?.title).toBe("Regenerate this block's translation from the other pane");
      expect(items[1]?.title).toBe('Translate this block from zh-CN into the other pane');
      expect(items[0]?.disabled).toBe(false);
      expect(items[1]?.disabled).toBe(false);

      await act(async () => {
        items[0]?.click();
      });
      expect(posted.slice(postedBefore)).toContainEqual({
        type: 'retranslate',
        unitIds: ['b_one'],
        sourceLang: 'en',
        fresh: true,
      });

      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]')?.click();
      });
      const syncItem = Array.from(container.querySelectorAll<HTMLButtonElement>('.block-action-item')).find(
        (button) => button.textContent === 'Translate to other pane',
      );
      const beforeSync = posted.length;
      await act(async () => {
        syncItem?.click();
      });
      expect(posted.slice(beforeSync)).toContainEqual({
        type: 'retranslate',
        unitIds: ['b_one'],
        sourceLang: 'zh-CN',
      });
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('maps a table cell to its row and disables the action when it cannot run', async () => {
    const { BlockAction } = await import('../../webview/src/components/BlockAction');
    const doc = documentWith([
      {
        id: 'b_table',
        type: 'table',
        children: [
          {
            id: 'b_row',
            type: 'tableRow',
            children: [
              {
                id: 'b_cell',
                type: 'tableCell',
                langs: {
                  en: slot('Name', { revision: 3, origin: 'import' }),
                  'zh-CN': slot('名称', { revision: 2, origin: 'user' }),
                },
              },
            ],
          },
        ],
      },
    ]);
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    const editor = actionEditor('b_row');
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <BlockAction
            editor={editor}
            doc={doc}
            lang="zh-CN"
            activeBlockId="b_cell"
            composing={false}
            readOnly={false}
          />,
        );
      });
      const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]');
      expect(trigger?.disabled).toBe(false);
      await act(async () => {
        trigger?.click();
      });
      const retranslateItem = Array.from(container.querySelectorAll<HTMLButtonElement>('.block-action-item')).find(
        (button) => button.textContent === 'Translate from other pane',
      );
      const postedBefore = posted.length;
      await act(async () => {
        retranslateItem?.click();
      });
      expect(posted.slice(postedBefore)).toContainEqual({
        type: 'retranslate',
        unitIds: ['b_row'],
        sourceLang: 'en',
        fresh: true,
      });

      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]')?.click();
      });
      const syncItem = Array.from(container.querySelectorAll<HTMLButtonElement>('.block-action-item')).find(
        (button) => button.textContent === 'Translate to other pane',
      );
      const beforeSync = posted.length;
      await act(async () => {
        syncItem?.click();
      });
      expect(posted.slice(beforeSync)).toContainEqual({
        type: 'retranslate',
        unitIds: ['b_row'],
        sourceLang: 'zh-CN',
      });

      await act(async () => {
        root?.render(
          <BlockAction
            editor={editor}
            doc={doc}
            lang="zh-CN"
            activeBlockId="b_cell"
            composing={true}
            readOnly={false}
          />,
        );
      });
      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]')?.disabled).toBe(true);

      await act(async () => {
        root?.render(
          <BlockAction
            editor={editor}
            doc={doc}
            lang="zh-CN"
            activeBlockId="b_cell"
            composing={false}
            readOnly={true}
          />,
        );
      });
      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]')?.disabled).toBe(true);

      const emptyDoc = documentWith([
        paragraph('b_one', { en: slot('English'), 'zh-CN': slot('', { origin: 'user' }) }),
      ]);
      // With an empty secondary slot, only the from-other-pane action is available.
      await act(async () => {
        root?.render(
          <BlockAction
            editor={actionEditor('b_one')}
            doc={emptyDoc}
            lang="zh-CN"
            activeBlockId="b_one"
            composing={false}
            readOnly={false}
          />,
        );
      });
      expect(container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]')?.disabled).toBe(false);
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]')?.click();
      });
      const emptyItems = Array.from(container.querySelectorAll<HTMLButtonElement>('.block-action-item'));
      expect(emptyItems.map((item) => item.disabled)).toEqual([false, true]);

      const noSourceDoc = documentWith([
        paragraph('b_one', { en: slot(''), 'zh-CN': slot('中文', { revision: 2, origin: 'user' }) }),
      ]);
      await act(async () => {
        root?.render(
          <BlockAction
            editor={actionEditor('b_one')}
            doc={noSourceDoc}
            lang="zh-CN"
            activeBlockId="b_one"
            composing={false}
            readOnly={false}
          />,
        );
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="Open translation actions for this block"]')?.click();
      });
      const sourceLessItems = Array.from(container.querySelectorAll<HTMLButtonElement>('.block-action-item'));
      expect(sourceLessItems.map((item) => item.disabled)).toEqual([true, false]);
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('posts syncFromMarkdown from the Sync from Source toolbar action', async () => {
    const { App } = await import('../../webview/src/App');
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    const postedBefore = posted.length;

    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: initMessage() }));
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      const more = container.querySelector<HTMLButtonElement>('button[aria-label="More"]');
      expect(container.querySelectorAll('.toolbar-actions button').length).toBe(2);

      await act(async () => {
        more?.click();
      });
      const syncItem = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((item) => item.textContent === 'Sync from source');
      expect(syncItem?.title).toContain('Choose a Markdown file');

      await act(async () => {
        syncItem?.click();
      });

      expect(posted.slice(postedBefore)).toContainEqual({ type: 'syncFromMarkdown' });
      expect(container.querySelector('[role="menu"]')).toBeNull();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('posts swapLanguages from the toolbar button', async () => {
    const { App } = await import('../../webview/src/App');
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    const postedBefore = posted.length;

    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: initMessage() }));
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      const swap = container.querySelector<HTMLButtonElement>('button[aria-label="Swap languages"]');
      expect(swap).not.toBeNull();
      expect(swap?.title).toBe('Swap source and target languages (undoable)');

      await act(async () => {
        swap?.click();
      });
      expect(posted.slice(postedBefore)).toContainEqual({ type: 'swapLanguages' });
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('describes toolbar actions and disables retranslation when read-only', async () => {
    const { Toolbar } = await import('../../webview/src/components/Toolbar');
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    const props = {
      doc,
      provider: null,
      onSetLanguages: () => undefined,
      onSwapLanguages: () => undefined,
      onSyncFromMarkdown: () => undefined,
      onRetranslateAll: () => undefined,
      onExportMarkdown: () => undefined,
    };
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<Toolbar {...props} />);
      });
      const buttonByLabel = (label: string) =>
        container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
      expect(buttonByLabel('Retranslate')?.title).toContain('API costs');
      expect(buttonByLabel('Retranslate')?.disabled).toBe(false);
      expect(buttonByLabel('Swap languages')?.disabled).toBe(false);
      expect(buttonByLabel('Swap languages')?.title).toContain('Swap source and target languages');
      expect(container.querySelector('.save-chip')).toBeNull();
      expect(container.textContent).not.toMatch(/\b(Unsaved|Saved)\b/);
      expect(container.querySelector('.toolbar-actions')?.textContent).toBe('');

      await act(async () => {
        buttonByLabel('More')?.click();
      });
      const syncItem = () =>
        Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
          (item) => item.textContent === 'Sync from source',
        );
      expect(syncItem()?.title).toContain('Choose a Markdown file');
      expect(syncItem()?.disabled).toBe(false);

      await act(async () => {
        root?.render(<Toolbar {...props} readOnly />);
      });
      expect(buttonByLabel('Retranslate')?.disabled).toBe(true);
      expect(buttonByLabel('Swap languages')?.disabled).toBe(true);
      expect(syncItem()?.disabled).toBe(true);
      expect(buttonByLabel('More')?.disabled).toBe(false);
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('opens the More menu and exports either side as Markdown', async () => {
    const { Toolbar } = await import('../../webview/src/components/Toolbar');
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    const exports: Array<'primary' | 'secondary'> = [];
    const props = {
      doc,
      provider: null,
      readOnly: true,
      onSetLanguages: () => undefined,
      onSwapLanguages: () => undefined,
      onSyncFromMarkdown: () => undefined,
      onRetranslateAll: () => undefined,
      onExportMarkdown: (which: 'primary' | 'secondary') => exports.push(which),
    };
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<Toolbar {...props} />);
      });
      const more = container.querySelector<HTMLButtonElement>('button[aria-label="More"]');
      expect(more?.getAttribute('aria-haspopup')).toBe('menu');
      expect(more?.getAttribute('aria-expanded')).toBe('false');

      await act(async () => {
        more?.click();
      });
      expect(more?.getAttribute('aria-expanded')).toBe('true');
      const items = () =>
        Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      expect(items().map((item) => item.textContent)).toEqual([
        'Sync from source',
        'Export source markdown',
        'Export target markdown',
      ]);
      expect(items().map((item) => item.disabled)).toEqual([true, false, false]);

      await act(async () => {
        items()[1]?.click();
      });
      expect(exports).toEqual(['primary']);
      expect(container.querySelector('[role="menu"]')).toBeNull();

      await act(async () => {
        more?.click();
      });
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(container.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(more);

      await act(async () => {
        more?.click();
      });
      await act(async () => {
        items()[2]?.click();
      });
      expect(exports).toEqual(['primary', 'secondary']);
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('announces toasts and offers an explicit dismiss button', async () => {
    const { App } = await import('../../webview/src/App');
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: initMessage() }));
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'toast', level: 'error', message: 'Something failed.' },
          }),
        );
      });

      const toast = container.querySelector<HTMLElement>('.toast');
      expect(toast?.textContent).toContain('Something failed.');
      expect(toast?.getAttribute('role')).toBe('alert');
      expect(toast?.getAttribute('aria-live')).toBe('assertive');
      const close = toast?.querySelector<HTMLButtonElement>('button[aria-label="Dismiss notification"]');
      expect(close).not.toBeNull();
      await act(async () => {
        close?.click();
      });
      expect(container.querySelector('.toast')).toBeNull();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('cancels confirmation dialogs with Escape', async () => {
    const { ConfirmDialog } = await import('../../webview/src/components/ConfirmDialog');
    const { useUiStore } = await import('../../webview/src/stores/uiStore');
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    let resolved: boolean | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<ConfirmDialog />);
      });
      await act(async () => {
        void useUiStore.getState().requestConfirm({
          title: 'Proceed?',
          message: 'Are you sure?',
          confirmLabel: 'Proceed',
        }).then((value) => {
          resolved = value;
        });
      });
      expect(container.textContent).toContain('Proceed?');
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(resolved).toBe(false);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('excludes manual translations from the document retranslate confirmation', async () => {
    const { App } = await import('../../webview/src/App');
    const base = initMessage();
    const message: InitMessage = {
      ...base,
      document: documentWith([
        paragraph('b_manual', {
          en: slot('Hello'),
          'zh-CN': slot('你好', { origin: 'user' }),
        }),
        paragraph('b_derived', {
          en: slot('World'),
          'zh-CN': slot('世界', { origin: 'ai', derivedFrom: { lang: 'en', revision: 1 } }),
        }),
        paragraph('b_empty', { en: slot('Third') }),
      ]),
      statuses: {},
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: message }));
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      const retranslateButton = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Retranslate"]',
      );
      expect(retranslateButton).not.toBeNull();

      await act(async () => {
        retranslateButton?.click();
      });
      const dialogText = container.querySelector('[role="dialog"] p')?.textContent;
      expect(dialogText).toContain('2 of 3 translation units can be regenerated');
      expect(dialogText).toContain('Manually edited translations are skipped');
      expect(posted).not.toContainEqual({ type: 'retranslate', all: true });

      const confirmButton = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.modal-actions button'),
      ).find((button) => button.textContent === 'Retranslate');
      await act(async () => {
        confirmButton?.click();
      });
      expect(posted).toContainEqual({ type: 'retranslate', all: true });
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('labels block popover actions by translation direction', async () => {
    const { BlockBadge } = await import('../../webview/src/components/BlockBadge');
    const doc = documentWith([
      paragraph('b_one', {
        en: slot('Hello', { revision: 1, origin: 'import' }),
        'zh-CN': slot('你好', { revision: 1, origin: 'user' }),
      }),
    ]);
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <BlockBadge
            editor={actionEditor('b_one')}
            lang="zh-CN"
            doc={doc}
            statuses={{ b_one: 'synced' }}
            errors={{}}
          />,
        );
      });
      const dot = container.querySelector<HTMLButtonElement>('.block-dot');
      expect(dot?.title).toBe('Synced');
      await act(async () => {
        dot?.click();
      });
      const actions = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.block-popover-actions button'),
      );
      expect(actions.map((button) => button.textContent)).toEqual([
        'Translate to other pane',
        'Copy text',
      ]);
      expect(actions[0]?.title).toBe('Translate this block from zh-CN into the other pane');
      expect(actions[1]?.title).toBe("Copy this block's zh-CN text to the clipboard");
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('fills the status bar with batch translation progress', async () => {
    const { App } = await import('../../webview/src/App');
    const base = initMessage();
    const status = (queue: Partial<typeof base.queue>) => ({
      type: 'status',
      statuses: {},
      errors: {},
      provider: base.provider,
      queue: { ...base.queue, ...queue },
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    const send = async (data: unknown) => {
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data }));
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    };
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<App />);
      });
      await act(async () => {
        window.dispatchEvent(new MessageEvent('message', { data: base }));
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      const bar = () => container.querySelector<HTMLElement>('.status-bar');
      const fill = () => bar()?.querySelector<HTMLElement>('.status-bar-progress');
      const label = () => bar()?.querySelector<HTMLElement>('.status-bar-progress-text');
      expect(bar()?.getAttribute('data-progress')).toBe('hidden');
      expect(fill()?.style.width).toBe('0%');
      // An idle queue is not reported: no "queue: 0/4" placeholder.
      expect(label()).toBeNull();

      // A single-unit translation never fills the status bar.
      await send(status({ running: 1, completed: 0, total: 1 }));
      expect(bar()?.getAttribute('data-progress')).toBe('hidden');
      expect(label()).toBeNull();

      await send(status({ running: 2, pending: 10, completed: 5, total: 17 }));
      expect(bar()?.getAttribute('data-progress')).toBe('active');
      expect(label()?.textContent).toContain('progress: 5/17');
      expect(Number.parseFloat(fill()?.style.width ?? '0')).toBeCloseTo(29.41, 1);
      expect(fill()?.getAttribute('aria-hidden')).toBe('true');

      await send(status({ running: 0, pending: 0, completed: 17, total: 17 }));
      expect(bar()?.getAttribute('data-progress')).toBe('complete');
      expect(bar()?.textContent).toContain('progress: 17/17');
      expect(fill()?.style.width).toBe('100%');

      // Starting another batch immediately replaces the finished state.
      await send(status({ running: 1, pending: 4, completed: 0, total: 5 }));
      expect(bar()?.getAttribute('data-progress')).toBe('active');
      expect(bar()?.textContent).toContain('progress: 0/5');
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('posts translateMissing from the Translate missing action', async () => {
    const { StatusBar } = await import('../../webview/src/components/StatusBar');
    const doc = documentWith([paragraph('b_one', { en: slot('Hello') })]);
    const queue = { running: 0, maxConcurrency: 4, pending: 0, completed: 0, total: 0, failed: 0 };
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <StatusBar doc={doc} statuses={{ b_one: 'empty' }} queue={queue} readOnly={false} />,
        );
      });
      expect(container.textContent).toContain('1 empty');
      const translate = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button.status-bar-action'),
      ).find((button) => button.textContent === 'Translate missing');
      expect(translate).not.toBeUndefined();
      expect(translate?.disabled).toBe(false);
      await act(async () => {
        translate?.click();
      });
      expect(posted).toContainEqual({ type: 'translateMissing' });
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('confirms before translating multiple missing blocks', async () => {
    const { StatusBar } = await import('../../webview/src/components/StatusBar');
    const { ConfirmDialog } = await import('../../webview/src/components/ConfirmDialog');
    const doc = documentWith([
      paragraph('b_one', { en: slot('One') }),
      paragraph('b_two', { en: slot('Two') }),
    ]);
    const queue = { running: 0, maxConcurrency: 4, pending: 0, completed: 0, total: 0, failed: 0 };
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <>
            <StatusBar
              doc={doc}
              statuses={{ b_one: 'empty', b_two: 'empty' }}
              queue={queue}
              readOnly={false}
            />
            <ConfirmDialog />
          </>,
        );
      });
      const translate = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button.status-bar-action'),
      ).find((button) => button.textContent === 'Translate missing');
      await act(async () => {
        translate?.click();
      });
      expect(posted).not.toContainEqual({ type: 'translateMissing' });
      expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
        '2 translation units',
      );
      const confirm = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.modal-actions button'),
      ).find((button) => button.textContent === 'Translate');
      await act(async () => {
        confirm?.click();
      });
      expect(posted).toContainEqual({ type: 'translateMissing' });
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('hides the Translate missing action when both sides of every unit are blank', async () => {
    const { StatusBar } = await import('../../webview/src/components/StatusBar');
    const doc = documentWith([
      paragraph('b_blank', { en: slot(''), 'zh-CN': slot('') }),
    ]);
    const queue = { running: 0, maxConcurrency: 4, pending: 0, completed: 0, total: 0, failed: 0 };
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <StatusBar doc={doc} statuses={{ b_blank: 'empty' }} queue={queue} readOnly={false} />,
        );
      });
      expect(container.textContent).toContain('0 empty');
      const translate = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button.status-bar-action'),
      ).find((button) => button.textContent === 'Translate missing');
      expect(translate).toBeUndefined();
      expect(posted).not.toContainEqual({ type: 'translateMissing' });
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });

  it('posts retryFailed from the Retry failed action', async () => {
    const { StatusBar } = await import('../../webview/src/components/StatusBar');
    const doc = documentWith([paragraph('b_failed', { en: slot('Hello') })]);
    const queue = { running: 0, maxConcurrency: 4, pending: 0, completed: 0, total: 0, failed: 0 };
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(
          <StatusBar
            doc={doc}
            statuses={{ b_failed: 'error' }}
            queue={queue}
            readOnly={false}
          />,
        );
      });
      expect(container.textContent).toContain('1 errors');
      const retry = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button.status-bar-action'),
      ).find((button) => button.textContent === 'Retry failed');
      expect(retry).not.toBeUndefined();
      expect(retry?.disabled).toBe(false);
      await act(async () => {
        retry?.click();
      });
      expect(posted).toContainEqual({ type: 'retryFailed' });
      expect(posted).not.toContainEqual({ type: 'translateMissing' });
    } finally {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    }
  });
});
