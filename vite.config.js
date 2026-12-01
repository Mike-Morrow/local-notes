import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev:client` proxies API calls to `npm run dev:server` (port 4747).
export default defineConfig({
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1500 },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:4747',
      '/vault-file': 'http://127.0.0.1:4747',
    },
  },
});
