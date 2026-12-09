import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  optimizeDeps: {
    include: ['html2canvas'],
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3033',
        changeOrigin: true,
        secure: false,
      },
      '/uploads': {
        target: 'http://localhost:3033',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:3033',
        changeOrigin: true,
        ws: true,
      },
    },
  },
})
