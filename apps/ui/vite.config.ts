/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `pnpm dev` talks to a running studio: COPPERLINE_URL=http://127.0.0.1:<port> pnpm dev, then open /?token=...
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: process.env.COPPERLINE_URL ?? 'http://127.0.0.1:4317', ws: true } } },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  test: { environment: 'jsdom', include: ['test/**/*.test.{ts,tsx}'] },
});
