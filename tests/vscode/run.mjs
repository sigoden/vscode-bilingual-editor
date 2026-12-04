import { mkdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { runTests } from '@vscode/test-electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bundle = path.join(root, 'dist', 'test-suite.js');
const workspace = path.join(os.tmpdir(), `bilingual-editor-workspace-${Date.now()}`);

await mkdir(path.join(workspace, '.vscode'), { recursive: true });
await writeFile(
  path.join(workspace, '.vscode', 'settings.json'),
  JSON.stringify(
    {
      'bilingualEditor.provider.kind': 'mock',
      'bilingualEditor.translation.autoTranslateOnEdit': true,
      'bilingualEditor.language.primaryLang': 'en',
      'bilingualEditor.language.secondLang': 'zh-CN',
    },
    null,
    2,
  ),
);

await esbuild.build({
  entryPoints: [path.join(root, 'tests', 'vscode', 'suite', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['vscode'],
  outfile: bundle,
  logLevel: 'info',
});

try {
  const code = await runTests({
    extensionDevelopmentPath: root,
    extensionTestsPath: bundle,
    launchArgs: [workspace, '--disable-extensions'],
  });
  process.exit(code);
} finally {
  await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
}
