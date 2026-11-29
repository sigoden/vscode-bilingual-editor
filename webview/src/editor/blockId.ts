import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { createBlockId } from '../../../src/document/ids';
import { BLOCK_ID_TYPES } from './schema';

const blockIdPluginKey = new PluginKey('bilingualBlockId');

export const BlockId = Extension.create({
  name: 'blockId',
  addGlobalAttributes() {
    return [
      {
        types: BLOCK_ID_TYPES,
        attributes: {
          blockId: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-block-id'),
            renderHTML: (attributes) => {
              if (!attributes.blockId) {
                return {};
              }
              return { 'data-block-id': attributes.blockId as string };
            },
          },
        },
      },
    ];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockIdPluginKey,
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some((transaction) => transaction.docChanged)) {
            return null;
          }
          const used = new Set<string>();
          const transaction = newState.tr;
          let changed = false;
          newState.doc.descendants((node, pos) => {
            if (node.isText || !BLOCK_ID_TYPES.includes(node.type.name)) {
              return true;
            }
            // The paragraph inside a table cell is a synthetic wrapper; the
            // cell itself owns the model id.
            const parentName = newState.doc.resolve(pos).parent.type.name;
            if (
              (parentName === 'tableCell' || parentName === 'tableHeader') &&
              (node.type.name === 'paragraph' || node.type.name === 'heading')
            ) {
              return true;
            }
            const current = node.attrs.blockId as string | null;
            if (!current || used.has(current)) {
              const id = createBlockId();
              transaction.setNodeMarkup(pos, undefined, { ...node.attrs, blockId: id });
              used.add(id);
              changed = true;
            } else {
              used.add(current);
            }
            return true;
          });
          return changed ? transaction : null;
        },
      }),
    ];
  },
});
