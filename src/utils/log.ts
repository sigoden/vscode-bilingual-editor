import * as vscode from 'vscode';

let channel: vscode.OutputChannel | undefined;

function getLogChannel(): vscode.OutputChannel {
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

export function disposeLog(): void {
  channel?.dispose();
  channel = undefined;
}
