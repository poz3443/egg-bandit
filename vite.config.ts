import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    proxy: {
      // Preserve the browser-facing Host so the backend's same-origin check
      // matches localhost, 127.0.0.1 and Vite's selected development port.
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: false },
      '/stake-local': { target: 'http://127.0.0.1:3001', changeOrigin: false },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
});
