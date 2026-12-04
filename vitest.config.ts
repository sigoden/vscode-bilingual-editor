import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude: ['tests/vscode/**', 'node_modules/**'],
    environment: 'node',
    globals: false,
    restoreMocks: true,
  },
});
