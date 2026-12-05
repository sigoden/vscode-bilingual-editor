export interface FakePosition {
  line: number;
  character: number;
}

/**
 * Mirrors VS Code document behavior: text keeps the document EOL, offsets count
 * that EOL, and inserted line breaks are normalized to the document EOL.
 */
export class FakeDocument {
  readonly uri = { fsPath: 'fake.bilingual.json', toString: () => 'file:///fake.bilingual.json' };
  isClosed = false;
  /** Mirrors the `vscode.EndOfLine` enum value. */
  readonly eol: 1 | 2;
  readonly eolText: '\n' | '\r\n';
  private lines: string[];
  private starts: number[];

  constructor(text: string) {
    this.eolText = text.includes('\r\n') ? '\r\n' : '\n';
    this.eol = this.eolText === '\r\n' ? 2 : 1;
    this.lines = [];
    this.starts = [];
    this.reset(text);
  }

  getText(): string {
    return this.lines.join(this.eolText);
  }

  positionAt(offset: number): FakePosition {
    const value = Math.max(0, Math.min(Math.floor(offset), this.getText().length));
    let line = 0;
    while (line + 1 < this.starts.length && (this.starts[line + 1] ?? 0) <= value) {
      line += 1;
    }
    const character = Math.min(value - (this.starts[line] ?? 0), (this.lines[line] ?? '').length);
    return { line, character };
  }

  offsetAt(position: FakePosition): number {
    const line = Math.max(0, Math.min(position.line, this.lines.length - 1));
    const character = Math.min(position.character, (this.lines[line] ?? '').length);
    return (this.starts[line] ?? 0) + character;
  }

  applyReplace(start: number, end: number, replacement: string): void {
    const from = this.offsetAt(this.positionAt(start));
    const to = this.offsetAt(this.positionAt(end));
    const text = this.getText();
    const normalized = replacement.replace(/\r\n|\r|\n/g, this.eolText);
    this.reset(text.slice(0, from) + normalized + text.slice(to));
  }

  private reset(text: string): void {
    this.lines = text.split(this.eolText);
    this.starts = [];
    let offset = 0;
    for (const line of this.lines) {
      this.starts.push(offset);
      offset += line.length + this.eolText.length;
    }
  }
}
