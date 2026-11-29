import * as vscode from 'vscode';
import type { DocumentSession } from './documentSession';
import { logError } from '../utils/log';

export async function performUndo(session: DocumentSession): Promise<void> {
  await session.flush();
  session.noteExternalReason('undo');
  try {
    await vscode.commands.executeCommand('undo');
  } catch (error) {
    logError('Undo command failed.', error);
  }
}

export async function performRedo(session: DocumentSession): Promise<void> {
  await session.flush();
  session.noteExternalReason('redo');
  try {
    await vscode.commands.executeCommand('redo');
  } catch (error) {
    logError('Redo command failed.', error);
  }
}
