import type { InlineNode, Mark } from '../document/model';
import { fromMarkdownInline } from '../document/inline/fromMarkdown';
import { inlineToMarkdown } from '../document/inline/toMarkdown';
import { commentSyntaxFor, mapCommentBodies } from '../document/code/comments';
import { parseTableMarkdown, parseTableRowMarkdown } from './units';
import { TranslationError } from './errors';
import type { TranslationRequest, TranslationResult, Translator } from './translator';

export interface MockOptions {
  latencyMs?: number;
  failureRate?: number;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function hasMark(marks: Mark[] | undefined, type: Mark['type']): boolean {
  return (marks ?? []).some((mark) => mark.type === type);
}

function wrapText(nodes: InlineNode[]): InlineNode[] {
  const output: InlineNode[] = [];
  for (const node of nodes) {
    if (node.type !== 'text') {
      output.push(node);
      continue;
    }
    if (hasMark(node.marks, 'code')) {
      output.push(node);
      continue;
    }
    output.push({ ...node, text: `«${node.text}»` });
  }
  return output;
}

function mockInline(source: string, targetLang: string): string {
  if (source.trim().length === 0) {
    return '';
  }
  const nodes = wrapText(fromMarkdownInline(source));
  return `[${targetLang}] ${inlineToMarkdown(nodes)}`.trim();
}

function wrapCommentBody(body: string): string {
  return body
    .split('\n')
    .map((line) => {
      const leading = /^\s*/.exec(line)?.[0] ?? '';
      const trailing = /\s*$/.exec(line)?.[0] ?? '';
      const core = line.slice(leading.length, line.length - trailing.length);
      return core.length > 0 ? `${leading}«${core}»${trailing}` : line;
    })
    .join('\n');
}

function mockCode(source: string, language: string | undefined): string {
  return mapCommentBodies(source, commentSyntaxFor(language), wrapCommentBody);
}

export class MockTranslator implements Translator {
  readonly id = 'mock';
  private calls = 0;

  constructor(private readonly options: MockOptions = {}) {}

  async translate(request: TranslationRequest, signal: AbortSignal): Promise<TranslationResult> {
    const started = Date.now();
    const call = this.calls;
    this.calls += 1;
    const latency = this.options.latencyMs ?? 0;
    await delay(latency, signal);

    const failureRate = Math.max(0, Math.min(1, this.options.failureRate ?? 0));
    if (failureRate > 0 && (call % 100) / 100 < failureRate) {
      throw new TranslationError('rate_limit', 'Mock provider injected a failure.', true, 429);
    }

    let target: string;
    if (request.unit.kind === 'table-row') {
      const parsed = parseTableRowMarkdown(request.source);
      if (!parsed) {
        throw new TranslationError('invalid_output', 'Mock provider could not parse the source row.', false);
      }
      const cells = parsed.cells.map((cell) =>
        mockInline(inlineToMarkdown(cell), request.targetLang).replace(/\|/g, '\\|'),
      );
      target = `| ${cells.join(' | ')} |`;
    } else if (request.unit.kind === 'table') {
      const parsed = parseTableMarkdown(request.source);
      if (!parsed) {
        throw new TranslationError('invalid_output', 'Mock provider could not parse the source table.', false);
      }
      const rows = parsed.rows.map((row) =>
        row.map((cell) => mockInline(inlineToMarkdown(cell), request.targetLang).replace(/\|/g, '\\|')),
      );
      const header = rows[0] ?? [];
      const lines = [
        `| ${header.join(' | ')} |`,
        `| ${Array(parsed.columns).fill('---').join(' | ')} |`,
      ];
      for (let index = 1; index < rows.length; index += 1) {
        lines.push(`| ${(rows[index] ?? []).join(' | ')} |`);
      }
      target = lines.join('\n');
    } else if (request.unit.kind === 'image-alt') {
      target = mockInline(request.source, request.targetLang);
    } else if (request.unit.kind === 'code-block') {
      const language =
        typeof request.unit.attrs?.language === 'string' ? request.unit.attrs.language : undefined;
      target = mockCode(request.source, language);
    } else {
      target = mockInline(request.source, request.targetLang);
    }

    return {
      target,
      latencyMs: Date.now() - started,
      providerId: this.id,
    };
  }
}
