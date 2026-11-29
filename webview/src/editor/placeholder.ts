import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const placeholderKey = new PluginKey('bilingualPlaceholder');

/**
 * Shows a hint on the only block of an otherwise empty pane. Implemented with
 * existing ProseMirror packages so the webview keeps its dependency list small.
 */
export function createPlaceholder(text: string): Extension {
  return Extension.create<{ text: string }>({
    name: 'placeholder',
    addOptions() {
      return { text };
    },
    addProseMirrorPlugins() {
      const label = this.options.text;
      return [
        new Plugin({
          key: placeholderKey,
          props: {
            decorations(state) {
              const first = state.doc.firstChild;
              if (state.doc.childCount !== 1 || !first || !first.isTextblock || first.content.size > 0) {
                return null;
              }
              return DecorationSet.create(state.doc, [
                Decoration.node(0, first.nodeSize, {
                  class: 'bilingual-placeholder',
                  'data-placeholder': label,
                }),
              ]);
            },
          },
        }),
      ];
    },
  });
}
