import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Only ever run the TypeScript sources. Without this, a `tsc` build leaves
    // compiled copies in dist/ and vitest would pick those up too.
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
  },
})
