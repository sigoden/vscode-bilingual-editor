# Bilingual Editor

Write in one language, read in two.

Bilingual Editor gives you a side-by-side view of the same document in two languages. Edit either column and the other one follows, translated automatically by the AI provider you choose. Headings, lists, tables, images and code stay in sync, so the two versions never drift apart.

It is a good fit for translating articles, docs and notes, keeping a personal knowledge base in two languages, or reviewing a translation line by line.

## What you get

- **Two synchronized columns.** Every block on the left has a matching block on the right.
- **Translate in either direction.** Edit either side and the other one is translated from it, whatever the language pair.
- **Your edits always win.** A translation that arrives too late never replaces text you typed yourself.
- **Any language pair.** Use English and Chinese, Spanish and Japanese, or any other pair of language codes.
- **Familiar editing.** Save, Save As, autosave, hot exit, undo and redo work the way they do in other VS Code editors.
- **Markdown in and out.** Import an existing Markdown file, export either language back to Markdown, or load later changes from the source Markdown into the left column.
- **Safe with files.** The document is plain, readable JSON that works well with Git. If the file is ever damaged, the editor refuses to overwrite it and offers to restore the last good state.

<img width="3824" height="2291" alt="BilingualEditor tiny" src="https://github.com/user-attachments/assets/776766ed-f867-4dd4-95a4-7c4c49cb0f12" />

## Getting started

### Create a document

1. If needed, set `bilingualEditor.language.primaryLang` and `bilingualEditor.language.secondLang` in VS Code settings, or use the **Languages** section of the editor's Settings panel. Both default to empty, in which case you are asked for the missing languages when creating a document or importing Markdown.
2. Open the Command Palette (`Ctrl+Shift+P` on Windows/Linux, `Cmd+Shift+P` on macOS).
3. Run **Bilingual Editor: New Document**.
4. Save the file with any name ending in `.bilingual.json`.

The new document opens with the primary language on the left and the second language on the right. Type in either column to start, or change the languages from the toolbar at any time.

### Turn on translation

1. Click **Settings** in the editor toolbar.
2. Choose a provider:
   - **Mock (no API key)** — try the editor without any account. It echoes text with a marker so you can see how syncing works.
   - **OpenAI-compatible** — use OpenAI or any service with a compatible API.
3. For a real provider, enter the API base URL (for example `https://api.openai.com/v1`), a model name, and your API key.
4. Close the panel. New edits now translate automatically.

Your API key is kept by VS Code's secure storage, not in your settings file. You can also run **Bilingual Editor: Set API Key** from the Command Palette at any time.

### Open an existing Markdown file

Run **Bilingual Editor: Import Markdown** and pick a `.md` file, or run it while a Markdown file is active to import that file directly. The source language is detected automatically: documents written in the primary language target the second language, while documents in any other language are translated into the primary language. If the text is too short to detect reliably, the detected value is pre-filled in the source language prompt for you to confirm. Unconfigured languages are asked for in the same way. The result is written under `.bilingual/` in the workspace folder that owns the Markdown file: `docs/guide.md` becomes `.bilingual/docs/guide.bilingual.json`. The original Markdown file is left untouched. When the source is the active Markdown file, translation starts immediately after the document is created; other import paths ask for confirmation first.

Import never overwrites a document. If the target file already exists, it is opened and synced from the Markdown you picked, with the same Apply confirmation as **Sync from Source**. A `.bilingual.json` file next to the Markdown takes priority, so documents created by older versions are reused instead of duplicated.

## Working with the editor

- **Edit either side.** The column you are typing in becomes the source for the other one.
- **Check the status dots.** Each block shows its state: synced, queued, translating, manually edited, outdated or failed. Hover a dot for details.
- **Override a translation.** Type directly on the translated side and your wording is kept. It will not be silently replaced.
- **Retranslate on demand.** Use the retranslate button on a block, or **Retranslate** in the editor toolbar for the whole file, after changing wording or switching models.
- **Change languages.** Click a language field to change it. Existing text is kept, and the editor tells you when translations will be needed.

## Markdown

- **Import** turns a Markdown file into a bilingual document.
- **Export Source Markdown** and **Export Target Markdown** write either column to a `.md` file.

Markdown support covers YAML frontmatter, headings, paragraphs, quotes, lists, tables, code blocks, images and horizontal rules. Frontmatter is a translatable block, code comments are translated per language, and very unusual Markdown is kept as read-only content rather than being dropped.

## Good to know

- `bilingualEditor.language.primaryLang` and `bilingualEditor.language.secondLang` set the languages for new documents and decide the translation direction when importing Markdown. Leave either empty to be asked for it instead; no language is inferred from the VS Code display language or from the document.
- The **primary** and **secondary** languages set the initial columns and the default direction when importing Markdown. Afterwards, editing either side makes that side the source for the other. One secondary language per document.
- Bilingual Markdown is not a separate file format. The `.bilingual.json` document is the source of truth, and Markdown export is a one-way copy.
- Images are referenced, not copied. The image itself stays as-is, while its alt text can be translated.
- There is no cloud sync, account or collaboration yet. Keep the file wherever you normally keep your work.
- `bilingualEditor.import.outputDirectory` sets where imports are written, relative to the workspace folder that owns the Markdown file. Leave it empty to keep files next to the Markdown with the historic naming. Imported files are ordinary workspace files and are not added to `.gitignore`.
- Undo steps follow saves rather than individual keystrokes, and history is kept for the open editor session.

## Privacy

- Text is sent only to the provider you configure, and only for blocks that need translation.
- The API key never reaches the editor's web content and is never written to settings or logs.
- Logs contain technical details such as block counts and error codes, never document text.
- No telemetry.

## License

MIT. See [LICENSE](LICENSE).
