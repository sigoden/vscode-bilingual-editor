import * as vscode from 'vscode';

let channel: vscode.OutputChannel | undefined;

export function getLogChannel(): vscode.OutputChannel {
  if (!channel) {
    channel = vscode.window.createOutputChannel('Bilingual Editor');
  }
  return channel;
}

export function logInfo(message: string): void {
  getLogChannel().appendLine(`[${new Date().toISOString()}] ${message}`);
}

export function logError(message: string, error?: unknown): void {
  const suffix = error instanceof Error ? ` ${error.name}: ${error.message}` : error ? ` ${String(error)}` : '';
  getLogChannel().appendLine(`[${new Date().toISOString()}] ERROR ${message}${suffix}`);
}

export function logContent(enabled: boolean, label: string, content: string): void {
  if (!enabled) {
    return;
  }
  getLogChannel().appendLine(`[${new Date().toISOString()}] CONTENT ${label} (${content.length} chars)`);
  getLogChannel().appendLine(content);
}

export function disposeLog(): void {
  channel?.dispose();
  channel = undefined;
}
