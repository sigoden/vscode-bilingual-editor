import type { BlockNode } from './model';

function toBase64Url(bytes: Uint8Array): string {
  const standard = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    result += standard[first >> 2];
    result += standard[((first & 0x03) << 4) | ((second ?? 0) >> 4)];
    if (second !== undefined) {
      result += standard[((second & 0x0f) << 2) | ((third ?? 0) >> 6)];
    }
    if (third !== undefined) {
      result += standard[third & 0x3f];
    }
  }
  return result.replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Creates an id with a `b_` prefix and 12 base64url characters. Works in Node
 * and in the webview through the Web Crypto API.
 */
export function createBlockId(): string {
  const bytes = new Uint8Array(9);
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return `b_${toBase64Url(bytes)}`;
}

export function walkBlocks(blocks: BlockNode[], visit: (node: BlockNode, parent: BlockNode | null) => void): void {
  const walk = (nodes: BlockNode[], parent: BlockNode | null) => {
    for (const node of nodes) {
      visit(node, parent);
      if ('children' in node) {
        walk(node.children, node);
      }
    }
  };
  walk(blocks, null);
}

export function findBlock(blocks: BlockNode[], id: string): BlockNode | undefined {
  let found: BlockNode | undefined;
  walkBlocks(blocks, (node) => {
    if (node.id === id) {
      found = node;
    }
  });
  return found;
}

export function collectBlockIds(blocks: BlockNode[]): Set<string> {
  const ids = new Set<string>();
  walkBlocks(blocks, (node) => ids.add(node.id));
  return ids;
}

/**
 * Replaces duplicate or empty ids in document order. The first occurrence of
 * an id wins, which is the rule used by the webview block-id plugin.
 */
export function ensureUniqueIds(blocks: BlockNode[]): { blocks: BlockNode[]; changed: boolean } {
  const seen = new Set<string>();
  let changed = false;
  const visit = (nodes: BlockNode[]) => {
    for (const node of nodes) {
      if (!node.id || seen.has(node.id)) {
        node.id = createBlockId();
        changed = true;
      }
      seen.add(node.id);
      if ('children' in node) {
        visit(node.children);
      }
    }
  };
  visit(blocks);
  return { blocks, changed };
}
