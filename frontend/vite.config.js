import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5573,
    proxy: {
      '/api': {
        target: process.env.API_TARGET || 'http://localhost:5500',
        changeOrigin: true,
      },
    },
  },
});
