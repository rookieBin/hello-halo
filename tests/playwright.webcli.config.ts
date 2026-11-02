import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e/specs', testMatch: '**/webcli-host.spec.ts',
  timeout: 120000, expect: { timeout: 10000 }, workers: 1,
  reporter: [['list']], outputDir: './e2e/results/webcli',
})
