import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// In development the API runs on :4000 and is proxied, so no CORS setup is needed.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': { target: process.env.API_TARGET || 'http://localhost:4000', changeOrigin: true } } },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 900 },
});
