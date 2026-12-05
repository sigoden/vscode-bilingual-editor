# Bilingual Editor

Write in one language. See it in both.

Bilingual Editor shows the same document in two columns. Write in the left column and the right one is translated for you. Headings, lists, tables, images and code stay lined up, so the two versions never drift apart.

Use it to translate articles and docs, keep notes in two languages, or review a translation side by side.

![BilingualEditor](https://github.com/user-attachments/assets/069085ab-fd86-4f3d-939e-954dca5536c0)

Set your language and the other language in the editor's Settings panel, then choose a translation service there. **Mock** works without an API key.

Your key stays in VS Code's secure storage, not in your settings file; change it any time with **Bilingual Editor: Set API Key**.

## Feature

- **Two columns, one document.** The same content appears side by side in two languages. Headings, lists, tables, images and code stay in place.
- **Automatic AI translation.** Edit the left column and the right one is translated as you type. Nearby text is used as context to improve accuracy.
- **Editable translations.** Type over any translated text to make it yours; a late translation won't replace it.
- **Any language pair.** Work in your language and any other.
- **Markdown in and out.** Import a `.md` file to start, export either column back to Markdown, and pull in later changes from the original without touching it.
- **Files you can trust.** Plain, readable JSON you can open as text. Save, autosave and hot exit work as you'd expect; undo steps follow saves. A damaged file is never overwritten.

## New document

Use this when you're writing the text yourself.

1. Run **Bilingual Editor: New Document** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).
2. Save the file with a `.bilingual.json` ending, for example `guide.bilingual.json`.
3. Start typing in the left column.

The left column holds the source text and the right one its translation — usually your language on the left and a foreign language on the right.

## Import document

Use this when the text already exists, usually in another language.

1. Run **Bilingual Editor: Import Markdown** from the Command Palette, or right-click a `.md` file in the Explorer.
2. Confirm the document's language if asked — short texts can't always be detected.

Usually the original text lands on the left and your language on the right. Translation starts once the document opens; you may be asked to confirm first. If the file is already in your language, the other column is translated instead.

Your original `.md` file is untouched. The bilingual document goes into a `.bilingual` folder in your project (`docs/guide.md` → `.bilingual/docs/guide.bilingual.json`). Set `bilingualEditor.import.outputDirectory` in Settings to keep it beside the Markdown instead.

## Swap languages

**Swap languages** in the toolbar exchanges the two language roles. The same bilingual content stays in the document; only the left and right roles change, so the translation becomes the source and vice versa. Press **Undo** once to restore the previous order.

Swapping does not change your Markdown files. **Sync from Source** still writes the primary column, which is the new language after a swap.

## Markdown files

- **Sync from Source** in the toolbar's **More** menu pulls later changes from a `.md` file into the primary column. Each click asks you to choose the file; the path is not remembered. Re-importing the same Markdown reuses the existing document and syncs it automatically.
- **Export Source Markdown** and **Export Target Markdown** write either column to a `.md` file. The default name reverses the import mapping (`.bilingual/docs/guide.bilingual.json` → `docs/guide.md`). Exports are copies — the `.bilingual.json` file remains the source of truth and does not record the source path.
- Headings, quotes, lists, tables, code blocks, images, frontmatter and horizontal rules are supported. Unusual Markdown is kept as read-only text rather than dropped.

## Good to know

- Images stay where they are; only their alt text can be translated.
- No account, cloud sync or collaboration. Your files stay where you put them.

## Privacy

- Only text that needs translating is sent, and only to the service you chose.
- Your key is never written to settings or logs.
- Logs contain no document text. No telemetry.

## License

MIT. See [LICENSE](LICENSE).
