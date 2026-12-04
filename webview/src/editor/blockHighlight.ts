import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface BlockHighlightState {
  hovered: string | null;
  active: string | null;
}

/**
 * Highlights a block through ProseMirror decorations. Unlike direct classList
 * mutation, decorations survive a document rebuild and never touch DOM that
 * ProseMirror owns.
 */
export function createBlockHighlight(state: BlockHighlightState): Extension {
  return Extension.create({
    name: 'blockHighlight',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey('bilingualBlockHighlight'),
          props: {
            decorations(editorState) {
              const decorations: Decoration[] = [];
              editorState.doc.descendants((node, pos) => {
                const id = node.attrs.blockId as string | undefined;
                if (!id) {
                  return;
                }
                const classes: string[] = [];
                if (id === state.hovered) {
                  classes.push('block-hovered');
                }
                if (id === state.active) {
                  classes.push('block-active');
                }
                if (classes.length > 0) {
                  decorations.push(
                    Decoration.node(pos, pos + node.nodeSize, { class: classes.join(' ') }),
                  );
                }
              });
              return DecorationSet.create(editorState.doc, decorations);
            },
          },
        }),
      ];
    },
  });
}
