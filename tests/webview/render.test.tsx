// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { InitMessage } from '../../src/editor/protocol';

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

afterAll(() => {
  vi.restoreAllMocks();
});

function initMessage(): InitMessage {
  return {
    type: 'init',
    fileName: 'smoke.bilingual.json',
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
          text: 'const value = 42;',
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
    dirty: false,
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
        autoTranslate: true,
        debounceMs: 300,
        maxConcurrency: 4,
        contextBlocks: 2,
        retryCount: 2,
        retranslateAfterUndo: false,
      },
      language: {
        primaryLang: '',
        secondLang: 'zh-CN',
      },
      ui: { showBlockBadges: true },
    },
    queue: { running: 0, maxConcurrency: 4, pending: 0 },
  };
}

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
    expect(container.querySelector('.toolbar-title')).toBeNull();
    expect(container.textContent).not.toContain('smoke.bilingual.json');
    expect(container.textContent).not.toContain('Primary');
    expect(container.textContent).not.toContain('Secondary');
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

    const swapButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Swap primary and secondary languages"]',
    );
    expect(swapButton).not.toBeNull();

    await act(async () => {
      swapButton?.click();
    });
    expect(posted.some((message) => (message as { type?: string }).type === 'swapLanguages')).toBe(true);

    const swapped = initMessage();
    swapped.document.meta.primaryLang = 'zh-CN';
    swapped.document.meta.secondaryLang = 'en';
    const smoke = swapped.document.blocks[0];
    if (smoke && smoke.type === 'paragraph') {
      smoke.langs['zh-CN'] = {
        content: [{ type: 'text', text: '你好，来自 Webview 测试。' }],
        revision: 1,
        origin: 'ai',
        derivedFrom: { lang: 'en', revision: 1 },
      };
    }

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            ...swapped,
            type: 'state',
            reason: 'language',
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    expect(errors).toEqual([]);
    expect(container.querySelector('.pane-primary')?.textContent).toContain('你好，来自 Webview 测试。');
    expect(container.querySelector('.pane-secondary')?.textContent).toContain(
      'Hello from the webview smoke test.',
    );

    await act(async () => {
      root?.unmount();
    });
    container.remove();
    window.removeEventListener('error', onError);
  });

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
        buttonByText('Settings')?.click();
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
});
