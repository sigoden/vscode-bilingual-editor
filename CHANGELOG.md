# Changelog

## Unreleased

Fixes table and short-heading translations being rejected.

- Relax the translation length heuristic so terse translations pass: lengths are counted in code points without whitespace, and the lower bound is a small absolute floor instead of 25% of the source. Chinese and other CJK translations, and short labels such as `Description` or `Limitations`, previously failed as `too-short`.
- Apply the same length policy to image alt text, which used the same 25% rule.
- Report table cell validation failures with row and column coordinates, for example `table-cell-invalid:r1c2:too-short`.

## 0.1.1

Fixes blank editor windows and adds direct API key entry.

- Fix the webview bundle using the automatic JSX runtime, which previously crashed with `React is not defined` and left every editor blank.
- Add empty-pane placeholders so new and imported documents show where to start editing.
- Add a **Bilingual Editor: Set API Key** command that also removes the stored key when submitted empty; **Configure Provider** now offers a setup picker when no document is open.
- Add Retranslate and Markdown export actions to the editor title bar, and Import Markdown to the explorer context menu.
- Log activation, document lifecycle, settings, key changes, translation scheduling and provider tests to the Bilingual Editor output channel.
- Add a production-bundle smoke test that evaluates the real webview bundle in jsdom.

## 0.1.0

Initial release.

- Custom editor for `*.bilingual.json` with two synchronized panes.
- Shared structure tree with stable block ids and per-language revisions.
- Bidirectional AI translation with a configurable OpenAI-compatible provider and a deterministic mock provider.
- Per-block status badges, retranslate, scroll sync, settings panel and first-run configuration.
- Headings, paragraphs, blockquotes, nested lists, code blocks, horizontal rules, tables, images and raw passthrough.
- Deterministic JSON serialization, schema migration and unknown-node passthrough.
- Markdown import and export.
- Native save, dirty state, undo, redo, hot exit and multi-view sessions.
- Read-only recovery mode for invalid JSON.
