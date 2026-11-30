# Bilingual Editor

Write in one language, read in two.

Bilingual Editor gives you a side-by-side view of the same document in two languages. Edit either column and the other one follows, translated automatically by the AI provider you choose. Headings, lists, tables, images and code stay in sync, so the two versions never drift apart.

It is a good fit for translating articles, docs and notes, keeping a personal knowledge base in two languages, or reviewing a translation line by line.

## What you get

- **Two synchronized columns.** Every block on the left has a matching block on the right.
- **Translate in either direction.** Edit the English side and the other side updates; edit the other side and English updates instead.
- **Your edits always win.** A translation that arrives too late never replaces text you typed yourself.
- **Any language pair.** Use English and Chinese, Spanish and Japanese, or any other pair of language codes.
- **Familiar editing.** Save, Save As, autosave, hot exit, undo and redo work the way they do in other VS Code editors.
- **Markdown in and out.** Import an existing Markdown file, export either language back to Markdown, or merge later changes from a Markdown file.
- **Safe with files.** The document is plain, readable JSON that works well with Git. If the file is ever damaged, the editor refuses to overwrite it and offers to restore the last good state.

## Getting started

### Create a document

1. Open the Command Palette (`Ctrl+Shift+P` on Windows/Linux, `Cmd+Shift+P` on macOS).
2. Run **Bilingual Editor: New Document**.
3. Enter the two language codes, for example `en` and `zh-CN`.
4. Save the file with any name ending in `.bilingual.json`.

The document opens with one column per language. Type in either column to start.

### Turn on translation

1. Click **Settings** in the editor toolbar.
2. Choose a provider:
   - **Mock (no API key)** — try the editor without any account. It echoes text with a marker so you can see how syncing works.
   - **OpenAI-compatible** — use OpenAI or any service with a compatible API.
3. For a real provider, enter the API base URL (for example `https://api.openai.com/v1`), a model name, and your API key.
4. Close the panel. New edits now translate automatically.

Your API key is kept by VS Code's secure storage, not in your settings file. You can also run **Bilingual Editor: Set API Key** from the Command Palette at any time.

### Open an existing Markdown file

Run **Bilingual Editor: Import Markdown** and pick a `.md` file. Choose which language the file is written in, then save the result as a `.bilingual.json` document. The original Markdown file is left untouched.

## Working with the editor

- **Edit either side.** The column you are typing in becomes the source for the other one.
- **Check the status dots.** Each block shows its state: synced, queued, translating, manually edited, outdated or failed. Hover a dot for details.
- **Override a translation.** Type directly on the translated side and your wording is kept. It will not be silently replaced.
- **Retranslate on demand.** Use the retranslate button on a block, or **Bilingual Editor: Retranslate Document** for the whole file, after changing wording or switching models.
- **Swap languages.** The swap button between the language fields exchanges the two columns without touching the content.
- **Change languages.** Click a language field to change it. Existing text is kept, and the editor tells you when translations will be needed.

## Markdown

- **Import** turns a Markdown file into a bilingual document.
- **Export Source Markdown** and **Export Target Markdown** write either column to a `.md` file.
- **Sync from Markdown** merges an updated Markdown file back into the primary column. Unchanged blocks keep their existing translations, and the whole merge is a single undo step.

Markdown support covers headings, paragraphs, quotes, lists, tables, code blocks, images and horizontal rules. Very unusual Markdown is kept as read-only content rather than being dropped.

## Commands

All commands are available from the Command Palette.

| Command | What it does |
| --- | --- |
| **Bilingual Editor: New Document** | Create a new bilingual document. |
| **Bilingual Editor: Import Markdown** | Turn a Markdown file into a bilingual document. |
| **Bilingual Editor: Sync from Markdown** | Merge an updated Markdown file into the primary column. |
| **Bilingual Editor: Export Source Markdown** | Export the primary language to Markdown. |
| **Bilingual Editor: Export Target Markdown** | Export the secondary language to Markdown. |
| **Bilingual Editor: Retranslate Document** | Translate every non-empty block again. |
| **Bilingual Editor: Configure Provider** | Open translation settings. |
| **Bilingual Editor: Set API Key** | Store or remove the provider API key. |
| **Bilingual Editor: Resume Translation** | Continue after translation was paused by repeated errors. |
| **Bilingual Editor: Show Logs** | Open the Bilingual Editor log for troubleshooting. |

## Settings

Most people only need the provider fields. These are in the editor's **Settings** panel or in VS Code settings under **Bilingual Editor**.

| Setting | Default | Description |
| --- | --- | --- |
| `bilingualEditor.provider.kind` | `openai-compatible` | Translation service: a real provider or the built-in mock. |
| `bilingualEditor.provider.baseUrl` | — | API address, for example `https://api.openai.com/v1`. |
| `bilingualEditor.provider.model` | — | Model name. Empty means translation is not configured. |
| `bilingualEditor.provider.temperature` | `0` | Creativity of the model. `0` keeps translations consistent. |
| `bilingualEditor.provider.timeoutMs` | `30000` | How long to wait for one request. |
| `bilingualEditor.translation.autoTranslate` | `true` | Translate edited blocks automatically. Turn off for manual-only mode. |
| `bilingualEditor.translation.debounceMs` | `300` | Pause before translating a block you are editing. |
| `bilingualEditor.translation.maxConcurrency` | `4` | How many blocks translate at the same time. |
| `bilingualEditor.translation.contextBlocks` | `2` | Nearby blocks sent along as context. |
| `bilingualEditor.translation.retryCount` | `2` | Retries after a temporary failure. |
| `bilingualEditor.translation.retranslateAfterUndo` | `false` | Retranslate blocks that become outdated after undo. |
| `bilingualEditor.ui.showBlockBadges` | `true` | Show status dots next to blocks. |
| `bilingualEditor.mock.latencyMs` | `0` | Simulated delay for the mock provider. |
| `bilingualEditor.mock.failureRate` | `0` | Simulated failure rate for trying error handling. |
| `bilingualEditor.debugLogContent` | `false` | Include document text in logs. Off by default. |

## Good to know

- The **primary** column is the main language; the **secondary** column is translated from it. One secondary language per document.
- Bilingual Markdown is not a separate file format. The `.bilingual.json` document is the source of truth, and Markdown export is a one-way copy.
- **Sync from Markdown** asks you to choose the file each time; it does not watch or remember a Markdown file.
- Images are referenced, not copied. The image itself stays as-is, while its alt text can be translated.
- There is no cloud sync, account or collaboration yet. Keep the file wherever you normally keep your work.
- Undo steps follow saves rather than individual keystrokes, and history is kept for the open editor session.

## Privacy

- Text is sent only to the provider you configure, and only for blocks that need translation.
- The API key never reaches the editor's web content and is never written to settings or logs.
- Logs contain technical details such as block counts and error codes, not document text, unless you explicitly enable content logging.
- No telemetry.

## License

MIT. See [LICENSE](LICENSE).
