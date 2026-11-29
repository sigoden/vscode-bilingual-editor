import * as vscode from 'vscode';

export const API_KEY_SECRET = 'bilingualEditor.apiKey';

export async function getApiKey(secrets: vscode.SecretStorage): Promise<string | undefined> {
  return secrets.get(API_KEY_SECRET);
}

export async function setApiKey(secrets: vscode.SecretStorage, value: string): Promise<void> {
  if (value.trim().length === 0) {
    await secrets.delete(API_KEY_SECRET);
    return;
  }
  await secrets.store(API_KEY_SECRET, value.trim());
}

export async function deleteApiKey(secrets: vscode.SecretStorage): Promise<void> {
  await secrets.delete(API_KEY_SECRET);
}
