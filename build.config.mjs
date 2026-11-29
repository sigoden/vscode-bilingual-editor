/**
 * Shared esbuild configuration. Kept in one place so the production bundle and
 * the webview bundle smoke test use the exact same options.
 */

/** @typedef {{ production?: boolean }} BuildInput */
/** @typedef {{ production?: boolean, outfile?: string }} WebviewBuildInput */

/** @param {BuildInput} input */
function extensionBuildOptions({ production = false } = {}) {
  return {
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    sourcemap: !production,
    minify: production,
    external: ['vscode'],
    logLevel: 'info',
  };
}

/**
 * The webview uses the automatic JSX runtime: components never import React.
 * esbuild must be told explicitly because it does not read tsconfig.webview.json.
 *
 * @param {WebviewBuildInput} input
 */
export function webviewBuildOptions({ production = false, outfile = 'dist/webview.js' } = {}) {
  return {
    entryPoints: ['webview/src/main.tsx'],
    outfile,
    bundle: true,
    platform: 'browser',
    target: 'es2022',
    format: 'iife',
    jsx: 'automatic',
    jsxImportSource: 'react',
    sourcemap: !production,
    minify: production,
    loader: { '.css': 'css' },
    define: { 'process.env.NODE_ENV': production ? '"production"' : '"development"' },
    logLevel: 'info',
  };
}

/**
 * @param {BuildInput} input
 * @returns {import('esbuild').BuildOptions[]}
 */
export function allBuildOptions({ production = false } = {}) {
  return [extensionBuildOptions({ production }), webviewBuildOptions({ production })];
}
