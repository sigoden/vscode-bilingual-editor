// @vitest-environment node
import { readFile, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { webviewBuildOptions } from '../../build.config.mjs';
import type { InitMessage } from '../../src/editor/protocol';

/**
 * Guards the real esbuild output, not just the TypeScript sources. The unit
 * render test compiles TSX with the automatic JSX runtime through Vitest, so it
 * cannot catch a production bundle that forgot to configure JSX.
 *
 * The bundle is evaluated in a fresh JSDOM instead of Vitest's jsdom
 * environment because esbuild cannot run when a foreign realm replaces the
 * global TextEncoder.
 */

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

function waitFor(check: () => boolean, label: string, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (check()) {
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`Timed out waiting for ${label}.`));
        return;
      }
      setTimeout(tick, 20);
    };
    tick();
  });
}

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
          id: 'b_bundle',
          type: 'paragraph',
          langs: {
            en: {
              content: [{ type: 'text', text: 'Hello from the bundled webview.' }],
              revision: 1,
              origin: 'import',
              derivedFrom: null,
            },
          },
        },
      ],
    },
    docRevision: 1,
    statuses: {},
    errors: {},
    dirty: false,
    invalid: false,
    readOnly: false,
    canRevert: false,
    canUndo: false,
    provider: { configured: false, kind: 'openai-compatible', paused: false, hasApiKey: false },
    settings: {
      provider: {
        kind: 'openai-compatible',
        baseUrl: '',
        model: '',
        temperature: 0,
        timeoutMs: 30000,
      },
      translation: {
        translateOnEdit: true,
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

beforeEach(() => {
  posted.length = 0;
});

describe('built webview bundle', () => {
  const outfile = path.join(os.tmpdir(), `bilingual-webview-bundle-${process.pid}-${Date.now()}.js`);
  const cssFile = outfile.replace(/\.js$/i, '.css');
  let bundle = '';

  beforeAll(async () => {
    await build({ ...webviewBuildOptions({ production: true, outfile }), logLevel: 'silent' });
    bundle = await readFile(outfile, 'utf8');
  });

  afterAll(async () => {
    await rm(outfile, { force: true });
    await rm(cssFile, { force: true });
  });

  it('starts, requests state and renders both panes', async () => {
    expect(bundle).not.toHaveLength(0);

    const errors: string[] = [];
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      url: 'https://webview.test/',
      beforeParse(window) {
        (window as unknown as { acquireVsCodeApi: () => unknown }).acquireVsCodeApi = () => ({
          postMessage: (message: unknown) => posted.push(message),
          getState: () => undefined,
          setState: () => undefined,
        });
        (window as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
      },
    });
    const { window } = dom;
    window.addEventListener('error', (event) => {
      errors.push(event.error instanceof window.Error ? event.error.message : event.message);
    });

    try {
      const script = window.document.createElement('script');
      script.textContent = bundle;
      window.document.body.appendChild(script);

      await waitFor(() => window.document.querySelector('.loading') !== null, 'the loading state');
      await waitFor(
        () => posted.some((message) => (message as { type?: string }).type === 'ready'),
        'the ready message',
      );

      window.dispatchEvent(new window.MessageEvent('message', { data: initMessage() }));
      await waitFor(
        () => window.document.body.textContent?.includes('Hello from the bundled webview.') === true,
        'the first paragraph',
      );

      expect(errors).toEqual([]);
      expect(
        window.document.querySelector('input[aria-label="Primary language"]'),
      ).not.toBeNull();
      expect(
        window.document.querySelector('input[aria-label="Secondary language"]'),
      ).not.toBeNull();
      expect(window.document.querySelectorAll('.pane').length).toBe(2);
      expect(
        window.document.querySelector('.bilingual-placeholder')?.getAttribute('data-placeholder'),
      ).toBe('Start writing in zh-CN, or wait for translation…');
    } finally {
      window.close();
    }
  });
});
