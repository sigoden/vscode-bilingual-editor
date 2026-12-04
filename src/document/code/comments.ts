/**
 * Comment scanning for code blocks. The translation pipeline only allows the
 * comment bodies to change; code, markers, and line breaks must otherwise
 * match. These helpers detect comment markers while respecting string
 * literals, and strip comment bodies in a way that keeps line structure.
 */

export interface LineCommentRule {
  marker: string;
  /** When omitted the marker always starts a comment. */
  allow?: (context: LineCommentContext) => boolean;
}

export interface LineCommentContext {
  /** Text between the start of the line and the marker. */
  lineStart: string;
  /** The marker and everything after it on the same line. */
  rest: string;
  /** Character immediately before the marker. */
  before: string;
  /** Character immediately after the marker. */
  after: string;
}

export interface BlockCommentRule {
  open: string;
  close: string;
}

export interface CommentSyntax {
  line: LineCommentRule[];
  block: BlockCommentRule[];
}

export interface CommentSegment {
  kind: 'line' | 'block';
  /** Index of the marker start. */
  start: number;
  /** Index right after the opening marker (or the line marker). */
  bodyStart: number;
  /** Index right before the closing marker, or the end of the line. */
  bodyEnd: number;
  /** Index right after the closing marker, or the end of the line. */
  end: number;
}

const C_STYLE: CommentSyntax = {
  line: [{ marker: '//' }],
  block: [{ open: '/*', close: '*/' }],
};

const HTML_STYLE: CommentSyntax = {
  line: [],
  block: [{ open: '<!--', close: '-->' }],
};

const HASH_FAMILY = new Set([
  'py', 'python', 'py3', 'pyi', 'rb', 'ruby', 'sh', 'bash', 'zsh', 'fish', 'shell', 'shellscript',
  'console', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'makefile', 'mk',
  'dockerfile', 'docker', 'ps1', 'powershell', 'pwsh', 'r', 'perl', 'pl', 'pm', 'elixir', 'ex',
  'exs', 'nim', 'cr', 'crystal', 'coffee', 'coffeescript', 'julia', 'jl', 'awk', 'sed', 'tcl',
  'nix', 'env', 'dotenv', 'terraform', 'tf', 'hcl',
]);

const C_FAMILY = new Set([
  'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'm', 'mm', 'js', 'jsx', 'mjs', 'cjs', 'ts',
  'tsx', 'mts', 'cts', 'java', 'cs', 'csharp', 'go', 'golang', 'rust', 'rs', 'swift', 'kt',
  'kotlin', 'kts', 'scala', 'dart', 'php', 'css', 'scss', 'sass', 'less', 'styl', 'json', 'jsonc',
  'json5', 'proto', 'graphql', 'gql', 'wgsl', 'glsl', 'hlsl', 'metal', 'zig', 'v', 'sol',
  'groovy', 'gradle', 'vala', 'objective-c', 'objc',
]);

const DASH_FAMILY: Record<string, CommentSyntax> = {
  sql: { line: [{ marker: '--' }], block: [{ open: '/*', close: '*/' }] },
  lua: { line: [{ marker: '--' }], block: [{ open: '--[[', close: ']]' }] },
  hs: { line: [{ marker: '--' }], block: [{ open: '{-', close: '-}' }] },
  haskell: { line: [{ marker: '--' }], block: [{ open: '{-', close: '-}' }] },
  elm: { line: [{ marker: '--' }], block: [{ open: '{-', close: '-}' }] },
  ada: { line: [{ marker: '--' }], block: [] },
  vhdl: { line: [{ marker: '--' }], block: [] },
};

const SEMICOLON_FAMILY = new Set([
  'lisp', 'clj', 'cljs', 'cljc', 'clojure', 'edn', 'scm', 'scheme', 'rkt', 'racket', 'el',
  'emacs-lisp', 'asm', 'nasm', 'fasm', 'gas',
]);

const PERCENT_FAMILY = new Set([
  'tex', 'latex', 'sty', 'cls', 'erl', 'erlang', 'matlab', 'octave',
]);

const HTML_FAMILY = new Set([
  'html', 'htm', 'xhtml', 'xml', 'svg', 'vue', 'svelte', 'astro', 'md', 'markdown', 'mdx', 'xsl',
  'plist',
]);

const C_DIRECTIVE =
  /^#\s*(include|define|undef|if|ifdef|ifndef|elif|else|endif|pragma|error|warning|line)\b/;

function isShebang(lineStart: string, rest: string): boolean {
  return lineStart.trim().length === 0 && rest.startsWith('#!');
}

/** Shell and Ruby reuse `#` inside `$#`, `${#var}` and `#{...}`. */
function isHashComment(context: LineCommentContext): boolean {
  if (isShebang(context.lineStart, context.rest)) {
    return false;
  }
  return context.before !== '$' && context.before !== '{';
}

/** Unknown languages treat `#` as a comment only in unambiguous positions. */
function isFallbackHashComment(context: LineCommentContext): boolean {
  if (isShebang(context.lineStart, context.rest)) {
    return false;
  }
  if (context.lineStart.trim().length === 0) {
    return !C_DIRECTIVE.test(context.rest);
  }
  const afterIsSpace =
    context.after === '' || context.after === '\n' || /\s/.test(context.after);
  return /\s/.test(context.before) && afterIsSpace;
}

export function commentSyntaxFor(language: string | undefined): CommentSyntax {
  const key = (language ?? '').trim().toLowerCase().split(/[\s,{]/)[0] ?? '';
  if (!key) {
    return {
      line: [{ marker: '//' }, { marker: '#', allow: isFallbackHashComment }],
      block: [...C_STYLE.block, ...HTML_STYLE.block],
    };
  }
  if (C_FAMILY.has(key)) {
    return C_STYLE;
  }
  if (HASH_FAMILY.has(key)) {
    return { line: [{ marker: '#', allow: isHashComment }], block: [] };
  }
  if (DASH_FAMILY[key]) {
    return DASH_FAMILY[key]!;
  }
  if (SEMICOLON_FAMILY.has(key)) {
    return { line: [{ marker: ';' }], block: [] };
  }
  if (PERCENT_FAMILY.has(key)) {
    return { line: [{ marker: '%' }], block: [] };
  }
  if (HTML_FAMILY.has(key)) {
    return HTML_STYLE;
  }
  return {
    line: [{ marker: '//' }, { marker: '#', allow: isFallbackHashComment }],
    block: [...C_STYLE.block, ...HTML_STYLE.block],
  };
}

function findBlockEnd(text: string, from: number, close: string): number {
  return text.indexOf(close, from);
}

function lastNewlineBefore(text: string, from: number, to: number): number {
  return to > from ? text.lastIndexOf('\n', to - 1) : -1;
}

/** Returns comment regions in source order. Strings are skipped entirely. */
export function scanComments(text: string, syntax: CommentSyntax): CommentSegment[] {
  const segments: CommentSegment[] = [];
  let index = 0;
  let lineStart = 0;
  let quote: string | null = null;

  while (index < text.length) {
    const char = text[index]!;

    if (quote) {
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === quote) {
        quote = null;
        index += 1;
        continue;
      }
      if (char === '\n') {
        lineStart = index + 1;
        // Only template literals keep string state across lines.
        if (quote !== '`') {
          quote = null;
        }
      }
      index += 1;
      continue;
    }

    if (char === '\n') {
      lineStart = index + 1;
      index += 1;
      continue;
    }

    const block = syntax.block.find((rule) => text.startsWith(rule.open, index));
    if (block) {
      const closeIndex = findBlockEnd(text, index + block.open.length, block.close);
      const bodyStart = index + block.open.length;
      const bodyEnd = closeIndex === -1 ? text.length : closeIndex;
      const end = closeIndex === -1 ? text.length : closeIndex + block.close.length;
      segments.push({ kind: 'block', start: index, bodyStart, bodyEnd, end });
      const newline = lastNewlineBefore(text, index, end);
      if (newline >= index) {
        lineStart = newline + 1;
      }
      index = end;
      continue;
    }

    if (char === '"' || char === "'" || char === '`') {
      const triple = char.repeat(3);
      if (text.startsWith(triple, index)) {
        const close = text.indexOf(triple, index + 3);
        const end = close === -1 ? text.length : close + 3;
        const newline = lastNewlineBefore(text, index, end);
        if (newline >= index) {
          lineStart = newline + 1;
        }
        index = end;
        continue;
      }
      quote = char;
      index += 1;
      continue;
    }

    const rule = syntax.line.find((candidate) => text.startsWith(candidate.marker, index));
    if (rule) {
      const newline = text.indexOf('\n', index);
      const end = newline === -1 ? text.length : newline;
      const context: LineCommentContext = {
        lineStart: text.slice(lineStart, index),
        rest: text.slice(index, end),
        before: index > 0 ? text[index - 1]! : '',
        after: text[index + rule.marker.length] ?? '',
      };
      if (!rule.allow || rule.allow(context)) {
        segments.push({
          kind: 'line',
          start: index,
          bodyStart: index + rule.marker.length,
          bodyEnd: end,
          end,
        });
      }
      index = end;
      continue;
    }

    index += 1;
  }

  return segments;
}

function stripKeepingNewlines(value: string): string {
  let result = '';
  for (const char of value) {
    if (char === '\n') {
      result += char;
    }
  }
  return result;
}

function normalizeSkeleton(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n+$/g, '');
}

/**
 * Returns the code with comment bodies removed but markers and line breaks
 * kept, so a translated comment produces the same skeleton as its source.
 */
export function codeSkeleton(text: string, syntax: CommentSyntax): string {
  const segments = scanComments(text, syntax);
  let result = '';
  let cursor = 0;
  for (const segment of segments) {
    result += text.slice(cursor, segment.bodyStart);
    result += stripKeepingNewlines(text.slice(segment.bodyStart, segment.bodyEnd));
    cursor = segment.bodyEnd;
  }
  result += text.slice(cursor);
  return normalizeSkeleton(result);
}

export function sameCodeSkeleton(source: string, output: string, syntax: CommentSyntax): boolean {
  return codeSkeleton(source, syntax) === codeSkeleton(output, syntax);
}

export function hasTranslatableComments(text: string, syntax: CommentSyntax): boolean {
  return scanComments(text, syntax).some(
    (segment) => text.slice(segment.bodyStart, segment.bodyEnd).trim().length > 0,
  );
}

/** Rewrites comment bodies while leaving code, markers and line breaks intact. */
export function mapCommentBodies(
  text: string,
  syntax: CommentSyntax,
  transform: (body: string) => string,
): string {
  const segments = scanComments(text, syntax);
  let result = '';
  let cursor = 0;
  for (const segment of segments) {
    result += text.slice(cursor, segment.bodyStart);
    result += transform(text.slice(segment.bodyStart, segment.bodyEnd));
    cursor = segment.bodyEnd;
  }
  result += text.slice(cursor);
  return result;
}
