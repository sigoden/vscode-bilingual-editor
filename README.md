# Bilingual Editor

Side-by-side bilingual document editing with bidirectional AI translation, built as a VS Code custom editor.

The editor opens a `*.bilingual.json` document as two synchronized panes, one per language. Both panes share one structure tree, so headings, lists, tables, images and code blocks can never drift apart. Editing a block in either pane marks the other side as stale and asks the configured provider to translate that block. Every block has a stable id and per-language revision, so late AI results cannot overwrite newer manual edits.

## Features

- Two synchronized panes over any BCP-47 language pair, with per-pane `lang` and `dir="auto"` rendering.
- One authoritative JSON document with stable block ids, per-language revisions, origins and derivation links.
- Bidirectional translation: edit either side to make it the source for the other side.
- A swap control between the language fields exchanges the primary and secondary languages at any time without touching content, and makes the new primary the translation source.
- Native save, dirty state, Save As, hot exit, backup and undo because the custom editor edits the underlying `TextDocument`.
- Deterministic, diff-friendly JSON with 2-space indentation, LF line endings, sorted keys and a trailing newline.
- Headings, paragraphs, blockquotes, nested bullet/ordered lists, code blocks, horizontal rules, GFM tables, images and raw passthrough.
- Markdown import and export that preserves the supported structure.
- Configurable OpenAI-compatible provider, plus a deterministic mock provider for demos and tests.
- Per-block status badges, retranslate, scroll sync, configuration panel, first-run banner and output channel.
- Invalid JSON is never overwritten: the editor switches to a read-only state and offers to restore the last valid state.

## Quick start

1. Install the extension.
2. Open the command palette and run **Bilingual Editor: New Document**, or open any `*.bilingual.json` file.
3. To try translation without an API key, open **Settings** in the editor toolbar and choose the **Mock (no API key)** provider. The mock provider wraps text as `«text»` and prefixes each unit with the target language code.
4. To use a real provider, choose **OpenAI-compatible**, enter a base URL such as `https://api.openai.com/v1`, a model name and an API key. The key is stored in VS Code SecretStorage and is never sent to the webview.
5. You can also set the key from the command palette with **Bilingual Editor: Set API Key**, even when no bilingual document is open. Submit an empty value to remove the stored key.

The editor title bar exposes **Retranslate** and both Markdown exports while a bilingual document is active, and the explorer context menu offers **Import Markdown** for `.md` files.

Changing the secondary language asks for confirmation when translations would be needed. Existing language slots stay in the document; nothing is deleted.

## Commands

| Command | Description |
| --- | --- |
| `Bilingual Editor: New Document` | Create a new `*.bilingual.json` document. |
| `Bilingual Editor: Import Markdown` | Convert a Markdown file into a bilingual JSON document. |
| `Bilingual Editor: Export Source Markdown` | Export the primary language to Markdown. |
| `Bilingual Editor: Export Target Markdown` | Export the secondary language to Markdown. |
| `Bilingual Editor: Retranslate Document` | Requeue every non-empty translation unit. |
| `Bilingual Editor: Configure Provider` | Open the provider settings panel, or show a setup picker when no document is open. |
| `Bilingual Editor: Set API Key` | Store the provider API key in VS Code SecretStorage, or remove it when submitted empty. |
| `Bilingual Editor: Resume Translation` | Resume a queue paused by the circuit breaker. |
| `Bilingual Editor: Show Logs` | Show the Bilingual Editor output channel. |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `bilingualEditor.provider.kind` | `openai-compatible` | `openai-compatible` or `mock`. |
| `bilingualEditor.provider.baseUrl` | `""` | API base URL, for example `https://api.openai.com/v1`. |
| `bilingualEditor.provider.model` | `""` | Model name. Empty means not configured. |
| `bilingualEditor.provider.temperature` | `0` | Sampling temperature. |
| `bilingualEditor.provider.timeoutMs` | `30000` | Per-request timeout. |
| `bilingualEditor.translation.autoTranslate` | `true` | Translate edited blocks automatically. |
| `bilingualEditor.translation.debounceMs` | `300` | Per-block translation debounce. |
| `bilingualEditor.translation.maxConcurrency` | `4` | Maximum concurrent requests. |
| `bilingualEditor.translation.contextBlocks` | `2` | Source-language neighbours sent as context. |
| `bilingualEditor.translation.retryCount` | `2` | Retries for retryable failures. |
| `bilingualEditor.translation.retranslateAfterUndo` | `false` | Retranslate units that become outdated after undo. |
| `bilingualEditor.ui.showBlockBadges` | `true` | Show status dots in the editor gutter. |
| `bilingualEditor.mock.latencyMs` | `0` | Mock provider latency. |
| `bilingualEditor.mock.failureRate` | `0` | Deterministic mock failure rate from 0 to 1. |
| `bilingualEditor.debugLogContent` | `false` | Opt in to logging document content. Off by default. |

The API key is stored under the SecretStorage key `bilingualEditor.apiKey`. It is never written to settings or logs. The toolbar Settings panel, the **Set API Key** command and the **Configure Provider** picker all use the same secret.

## Document format

```json
{
  "version": 1,
  "meta": {
    "primaryLang": "en",
    "secondaryLang": "zh-CN",
    "createdAt": "2026-01-01T00:00:00.000Z",
    "updatedAt": "2026-01-01T00:00:00.000Z"
  },
  "blocks": [
    {
      "id": "b_AbCdEfGhIjKl",
      "type": "paragraph",
      "langs": {
        "en": {
          "content": [{ "type": "text", "text": "Hello." }],
          "revision": 1,
          "origin": "import",
          "derivedFrom": null
        },
        "zh-CN": {
          "content": [{ "type": "text", "text": "你好。" }],
          "revision": 1,
          "origin": "ai",
          "derivedFrom": { "lang": "en", "revision": 1 }
        }
      }
    }
  ]
}
```

`content: []` is a real empty paragraph. A missing language slot means "not translated yet". `derivedFrom` records which side and revision produced a slot. Container nodes (`blockquote`, lists, `table`, `tableRow`) store only `children`.

The document has no title field. The translation context uses the file name instead. Legacy version 1 files that still contain `meta.title` are accepted, and the field is dropped on the next save.

## Translation behavior

- A user edit of side S queues `S → other(S)` when the other side is empty or was derived from S. A side holding a manual or imported translation is not overwritten automatically; use **Retranslate block** or **Retranslate Document** to force it.
- The swap control between the two language fields exchanges the primary and secondary languages and their panes. The new primary becomes the source: its slot stops being marked as derived, and a non-empty other side is re-linked to it, so later edits in the new primary refresh the other side automatically. The swap itself never translates, and the direction is saved in the document metadata.
- Inline Markdown is translated as a unit. Links, inline code spans, images and hard breaks must keep their shape; the guard rejects output that changes them.
- Tables are translated as one unit. Row and column counts must match, and each cell is validated independently. A rejected cell is reported with its row and column.
- Length checks only reject degenerate output such as a one-word summary or an added preface. Terse translations are accepted, including CJK text that is much shorter than its English source.
- Every result is checked against the session life, unit shape, source revision, source hash, target revision and the latest task for that unit. A failed check drops the result without touching the document.
- Retryable failures (`rate_limit`, `timeout`, `network`) use exponential backoff. Authentication failures and three consecutive failures of the same class pause the queue; resume from the banner or command.
- A response cache keyed by unit kind, source hash, language pair and provider avoids duplicate spend when text is toggled back and forth.
- Units larger than 12,000 characters fail fast with `too_large`; content is never silently truncated.

## Undo and persistence

The custom editor edits the underlying `TextDocument`, so save, Save As, autosave, hot exit and backups use native VS Code behavior. Persistence writes the smallest replacement after a 300 ms debounce and flushes before save, export, undo and redo. Edits are planned against the actual `TextDocument` text, and the model text is adapted to the document's end-of-line sequence, so CRLF files keep their line endings and are never patched with LF offsets.

Undo and redo are managed by the extension instead of the focused text editor, so they work while the webview has focus and apply to both panes. Every step stores a complete validated document, so undo restores block ids, revisions, content and translation links together. Undo granularity follows persisted writes: a translation result is its own step, and the last 100 states are kept. Undo also stays available while a document is invalid, where it restores the state before the failed write. Opening the file as text uses the native text editor history, which is separate from the extension history.

Every write is validated before it is applied. If a change would serialize into an invalid document, it is not written, the extension reports an error, and the change can be undone.

## Markdown import and export

Import parses GFM with remark, maps the supported subset to blocks, assigns stable ids and fills only the primary slot. The document name comes from the filename; the first heading stays a regular block. Import never calls the provider.

Export chooses the source or target language and writes deterministic Markdown with `-` bullets, `*` emphasis, fenced code blocks, ATX headings and GFM tables. Missing slots become empty paragraphs; raw blocks are emitted verbatim.

Round-trip guarantees:

- Model → JSON → model is exact.
- Markdown → model → Markdown is structurally stable for the supported subset; whitespace and emphasis markers may normalize.
- Translation never changes links, code, tables or lists.

## Limitations

- JSON is the only source of truth. Bilingual Markdown is not round-trippable.
- One secondary language per document.
- No collaboration, cloud sync, accounts, translation memory or terminology management.
- Image assets are not copied; the image itself is read-only and the `alt` text is translatable. The `title` attribute is preserved but not queued for translation in v1.
- Inline math, footnotes and inline HTML are not modeled. Block-level unknown constructs are preserved as read-only raw blocks.
- RTL languages render with correct `lang` and `dir` attributes; full bidi editing polish is out of scope for v1.
- A file edited externally into invalid JSON keeps the last valid in-memory model and becomes read-only until it is fixed, undone or reverted.
- Undo granularity is the persistence debounce, not a single keystroke, and history is kept per open editor session.
- Drag handles for block reordering are not exposed in the v1 UI. The edit protocol and host patch layer already support `move` operations and are covered by tests.

## Development

```bash
npm install
npm run build
npm test
npm run typecheck
```

Press `F5` to launch an Extension Development Host. Open `*.bilingual.json` or run the new-document command.

Run the VS Code integration suite with:

```bash
npm run test:vscode
```

The unit suite covers the document model, patching, status derivation, serialization, migration, inline Markdown, Markdown import/export, units, guard, queue and providers. A jsdom smoke test mounts the React webview, renders headings, tables, code, images and raw blocks, and applies a remote translation patch. A production-bundle smoke test builds `dist/webview.js` with the real esbuild configuration, evaluates it in jsdom and checks that the UI boots. Integration tests cover extension activation, command registration, opening the custom editor, and external edits to the underlying document.

Manual checks that are hard to automate: IME input (Chinese/Japanese) during an in-flight translation, autosave, Save As, RTL rendering, a 500-block document, the rate-limit banner, a missing API key, an offline provider, and `git checkout` of the open file.

### Project layout

```text
src/
  document/      pure model, schema, patch, serialize, migration, inline and Markdown
  translation/   units, queue, guard, prompts, providers, circuit breaker
  editor/        custom editor provider, session, persistence, protocol
  config/        settings and SecretStorage helpers
webview/src/
  editor/        Tiptap schema, block ids, model conversion, diff, remote patches
  components/    panes, toolbar, badges, banners, settings, status bar
  stores/        Zustand document and UI state
tests/            Vitest unit tests and @vscode/test-electron integration suite
```

`src/document` and `src/translation` do not import `vscode`, so they are unit-testable in plain Node.

## Security and privacy

- Document content is sent only to the configured provider, only for units that need translation.
- The webview receives a boolean "configured" flag, never the API key.
- The webview uses a strict Content-Security-Policy with a script nonce and no remote resources.
- Logs contain ids, hashes, lengths, timings and error codes. Content logging requires `bilingualEditor.debugLogContent`.
- No telemetry.

## License

MIT. See [LICENSE](LICENSE).
