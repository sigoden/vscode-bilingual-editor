import * as esbuild from 'esbuild';
import { allBuildOptions } from './build.config.mjs';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

const builds = allBuildOptions({ production });

if (watch) {
  const contexts = await Promise.all(builds.map((options) => esbuild.context(options)));
  await Promise.all(contexts.map((context) => context.watch()));
  console.log('Watching extension and webview bundles...');
} else {
  await Promise.all(builds.map((options) => esbuild.build(options)));
}
