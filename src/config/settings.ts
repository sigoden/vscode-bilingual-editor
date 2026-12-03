import * as vscode from 'vscode';
import type { ProviderConfig } from '../translation/translator';
import { normalizeLangCode } from '../language/code';
import { DEFAULT_IMPORT_DIRECTORY } from '../editor/importTargetPath';

export interface TranslationSettings {
  autoTranslate: boolean;
  debounceMs: number;
  maxConcurrency: number;
  contextBlocks: number;
  retryCount: number;
  retranslateAfterUndo: boolean;
}

export interface LanguageSettings {
  /** Empty means the user is asked when creating a document or importing Markdown. */
  primaryLang: string;
  secondLang: string;
}

export interface UiSettings {
  showBlockBadges: boolean;
}

export interface DebugSettings {
  logContent: boolean;
}

export interface ImportSettings {
  /** Relative to the workspace folder that owns the source Markdown. Empty keeps the legacy sibling layout. */
  outputDirectory: string;
}

export interface AllSettings {
  provider: ProviderConfig;
  translation: TranslationSettings;
  language: LanguageSettings;
  ui: UiSettings;
  debug: DebugSettings;
  import: ImportSettings;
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
  language: LanguageSettings;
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
  const primaryLang = normalizeLangCode((config.get<string>('language.primaryLang') ?? '').trim());
  const secondLang = normalizeLangCode((config.get<string>('language.secondLang') ?? '').trim());
  return {
    provider: {
      kind,
      baseUrl: config.get<string>('provider.baseUrl', '').replace(/\/+$/, ''),
      model: config.get<string>('provider.model', ''),
      temperature: config.get<number>('provider.temperature', 0),
      timeoutMs: config.get<number>('provider.timeoutMs', 30000),
    },
    translation: {
      autoTranslate: config.get<boolean>('translation.autoTranslate', true),
      debounceMs: config.get<number>('translation.debounceMs', 300),
      maxConcurrency: config.get<number>('translation.maxConcurrency', 4),
      contextBlocks: config.get<number>('translation.contextBlocks', 2),
      retryCount: config.get<number>('translation.retryCount', 2),
      retranslateAfterUndo: config.get<boolean>('translation.retranslateAfterUndo', false),
    },
    language: {
      primaryLang,
      secondLang,
    },
    ui: {
      showBlockBadges: config.get<boolean>('ui.showBlockBadges', true),
    },
    debug: {
      logContent: config.get<boolean>('debugLogContent', false),
    },
    import: {
      outputDirectory: config.get<string>('import.outputDirectory', DEFAULT_IMPORT_DIRECTORY),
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
    language: settings.language,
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

export interface LanguageSettingsInput {
  primaryLang?: string;
  secondLang?: string;
}

export async function saveLanguageSettings(input: LanguageSettingsInput): Promise<void> {
  const values: Record<string, unknown> = {};
  if (input.primaryLang !== undefined) {
    const value = input.primaryLang.trim();
    if (value.length === 0) {
      values['language.primaryLang'] = '';
    } else {
      const normalized = normalizeLangCode(value);
      if (normalized) {
        values['language.primaryLang'] = normalized;
      }
    }
  }
  if (input.secondLang !== undefined) {
    const value = input.secondLang.trim();
    if (value.length === 0) {
      values['language.secondLang'] = '';
    } else {
      const normalized = normalizeLangCode(value);
      if (normalized) {
        values['language.secondLang'] = normalized;
      }
    }
  }
  await saveSettingValues(values);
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
