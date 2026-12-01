import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Backend runs separately (`npm run dev:server`, port 3001 by
      // default — packages/server/.env). Proxying avoids CORS entirely in
      // dev rather than configuring it server-side for a personal-use app.
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
