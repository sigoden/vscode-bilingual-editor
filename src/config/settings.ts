import * as vscode from 'vscode';
import type { ProviderConfig } from '../translation/translator';

export interface TranslationSettings {
  autoTranslate: boolean;
  debounceMs: number;
  maxConcurrency: number;
  contextBlocks: number;
  retryCount: number;
  retranslateAfterUndo: boolean;
}

export interface UiSettings {
  showBlockBadges: boolean;
}

export interface DebugSettings {
  logContent: boolean;
}

export interface AllSettings {
  provider: ProviderConfig;
  translation: TranslationSettings;
  ui: UiSettings;
  debug: DebugSettings;
}

export interface PublicSettings {
  provider: {
    kind: 'openai-compatible' | 'mock';
    baseUrl: string;
    model: string;
    temperature: number;
    timeoutMs: number;
  };
  translation: TranslationSettings;
  ui: UiSettings;
}

function section(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('bilingualEditor');
}

function configurationTarget(): vscode.ConfigurationTarget {
  return vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
}

export function readSettings(): AllSettings {
  const config = section();
  const kind = config.get<'openai-compatible' | 'mock'>('provider.kind', 'openai-compatible');
  return {
    provider: {
      kind,
      baseUrl: config.get<string>('provider.baseUrl', '').replace(/\/+$/, ''),
      model: config.get<string>('provider.model', ''),
      temperature: config.get<number>('provider.temperature', 0),
      timeoutMs: config.get<number>('provider.timeoutMs', 30000),
      mockLatencyMs: config.get<number>('mock.latencyMs', 0),
      mockFailureRate: config.get<number>('mock.failureRate', 0),
    },
    translation: {
      autoTranslate: config.get<boolean>('translation.autoTranslate', true),
      debounceMs: config.get<number>('translation.debounceMs', 300),
      maxConcurrency: config.get<number>('translation.maxConcurrency', 4),
      contextBlocks: config.get<number>('translation.contextBlocks', 2),
      retryCount: config.get<number>('translation.retryCount', 2),
      retranslateAfterUndo: config.get<boolean>('translation.retranslateAfterUndo', false),
    },
    ui: {
      showBlockBadges: config.get<boolean>('ui.showBlockBadges', true),
    },
    debug: {
      logContent: config.get<boolean>('debugLogContent', false),
    },
  };
}

export function publicSettings(settings: AllSettings): PublicSettings {
  return {
    provider: {
      kind: settings.provider.kind,
      baseUrl: settings.provider.baseUrl,
      model: settings.provider.model,
      temperature: settings.provider.temperature,
      timeoutMs: settings.provider.timeoutMs,
    },
    translation: settings.translation,
    ui: settings.ui,
  };
}

export interface ProviderSettingsInput {
  kind: 'openai-compatible' | 'mock';
  baseUrl: string;
  model: string;
  temperature: number;
  timeoutMs: number;
}

export async function saveProviderSettings(input: Partial<ProviderSettingsInput>): Promise<void> {
  const values: Record<string, unknown> = {};
  if (input.kind !== undefined) {
    values['provider.kind'] = input.kind;
  }
  if (input.baseUrl !== undefined) {
    values['provider.baseUrl'] = input.baseUrl.replace(/\/+$/, '');
  }
  if (input.model !== undefined) {
    values['provider.model'] = input.model;
  }
  if (input.temperature !== undefined) {
    values['provider.temperature'] = input.temperature;
  }
  if (input.timeoutMs !== undefined) {
    values['provider.timeoutMs'] = input.timeoutMs;
  }
  await saveSettingValues(values);
}

export async function saveProviderKind(kind: 'openai-compatible' | 'mock'): Promise<void> {
  await saveSettingValues({ 'provider.kind': kind });
}

export async function saveSettingValues(input: Record<string, unknown>): Promise<void> {
  const config = section();
  const target = configurationTarget();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) {
      await config.update(key, value, target);
    }
  }
}
