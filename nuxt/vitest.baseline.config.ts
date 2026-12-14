import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Opt-in checks against captured evaluation evidence that is not part of the repository.
// Usage: WCAGGER_BASELINE_DIR=<evidence directory> npx vitest run --config vitest.baseline.config.ts
export default defineConfig({
  resolve: {
    alias: { '~~': fileURLToPath(new URL('./', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/baseline/**/*.baseline.ts'],
    testTimeout: 900000,
    hookTimeout: 300000,
    fileParallelism: false,
  },
})
