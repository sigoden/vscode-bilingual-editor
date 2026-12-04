import { Extension, mergeAttributes, Node } from '@tiptap/core';
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import { BlockId } from './blockId';
import { createPlaceholder } from './placeholder';
import { createBlockHighlight, type BlockHighlightState } from './blockHighlight';
import { BLOCK_ID_TYPES } from './schema';

const BlockImage = Image.extend({
  addAttributes() {
    const parent = this.parent?.() ?? {};
    return {
      ...parent,
      width: {
        default: null,
        parseHTML: (element) => element.getAttribute('width'),
        renderHTML: (attributes) => (attributes.width ? { width: attributes.width } : {}),
      },
      height: {
        default: null,
        parseHTML: (element) => element.getAttribute('height'),
        renderHTML: (attributes) => (attributes.height ? { height: attributes.height } : {}),
      },
    };
  },
});

export const InlineImage = Node.create({
  name: 'inlineImage',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: 'img[data-inline-image]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes(HTMLAttributes, { 'data-inline-image': 'true' })];
  },
});

export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  isolating: true,
  addAttributes() {
    return {
      source: { default: '' },
      format: { default: 'html' },
    };
  },
  parseHTML() {
    return [{ tag: 'pre[data-raw-block]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'pre',
      mergeAttributes(HTMLAttributes, {
        'data-raw-block': 'true',
        class: 'raw-block',
        title: `Raw ${String(node.attrs.format ?? 'html')} block (read-only)`,
      }),
      String(node.attrs.source ?? ''),
    ];
  },
});

const BlankBefore = Extension.create({
  name: 'blankBefore',
  addGlobalAttributes() {
    return [
      {
        types: [...BLOCK_ID_TYPES],
        attributes: {
          blankBefore: {
            default: null,
            parseHTML: (element) => {
              const value = element.getAttribute('data-blank-before');
              if (value === null) {
                return null;
              }
              const parsed = Number(value);
              return Number.isFinite(parsed) ? parsed : null;
            },
            renderHTML: (attributes) =>
              typeof attributes.blankBefore === 'number' && attributes.blankBefore > 0
                ? { 'data-blank-before': String(attributes.blankBefore) }
                : {},
          },
        },
      },
    ];
  },
});

const Frontmatter = Extension.create({
  name: 'frontmatter',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph'],
        attributes: {
          frontmatter: {
            default: false,
            parseHTML: (element) => element.getAttribute('data-frontmatter') === 'true',
            renderHTML: (attributes) =>
              attributes.frontmatter === true ? { 'data-frontmatter': 'true' } : {},
          },
        },
      },
    ];
  },
});

const ListIndent = Extension.create({
  name: 'listIndent',
  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const listItem = this.editor.schema.nodes.listItem;
        if (!listItem || !this.editor.isActive('listItem') || !this.editor.can().sinkListItem(listItem)) {
          return false;
        }
        return sinkListItem(listItem)(this.editor.state, this.editor.view.dispatch);
      },
      'Shift-Tab': () => {
        const listItem = this.editor.schema.nodes.listItem;
        if (!listItem || !this.editor.isActive('listItem') || !this.editor.can().liftListItem(listItem)) {
          return false;
        }
        return liftListItem(listItem)(this.editor.state, this.editor.view.dispatch);
      },
    };
  },
});

export function createExtensions(
  placeholder = 'Start writing…',
  highlight: BlockHighlightState = { hovered: null, active: null },
) {
  return [
    StarterKit.configure({
      history: false,
    }),
    Link.configure({
      openOnClick: false,
      autolink: false,
      linkOnPaste: false,
      HTMLAttributes: {
        rel: 'noopener noreferrer',
        target: '_blank',
      },
    }),
    BlockImage.configure({
      allowBase64: true,
      inline: false,
    }),
    InlineImage,
    Table.configure({
      resizable: false,
      allowTableNodeSelection: true,
    }),
    TableRow,
    TableHeader,
    TableCell,
    RawBlock,
    BlankBefore,
    Frontmatter,
    ListIndent,
    BlockId,
    createPlaceholder(placeholder),
    createBlockHighlight(highlight),
  ];
}
