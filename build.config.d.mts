import type { BuildOptions } from 'esbuild';

export interface BuildInput {
  production?: boolean;
}

export interface WebviewBuildInput extends BuildInput {
  outfile?: string;
}

export function webviewBuildOptions(input?: WebviewBuildInput): BuildOptions;
export function allBuildOptions(input?: BuildInput): BuildOptions[];
