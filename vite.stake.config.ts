import { resolve } from 'node:path';
import { defineConfig } from 'vite';
export default defineConfig({
  root: 'stake', base: './', publicDir: '../public',
  build: { outDir: '../release/stake/frontend', emptyOutDir: true, sourcemap: false,
    rollupOptions: { input: resolve('stake/index.html') } },
});
