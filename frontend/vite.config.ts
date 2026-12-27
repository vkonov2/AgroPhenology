import { defineConfig } from 'vite'

const backend = { target: process.env.DACHA_DEV_API || 'http://127.0.0.1:8080', changeOrigin: false }
export default defineConfig({
  server: { proxy: { '/api': backend, '/media': backend } },
  build: {
    assetsInlineLimit: 0,
    rollupOptions: {
      // Reuse the framework when a new release only changes the calendar or illustrations.
      output: { manualChunks: { react: ['react', 'react-dom/client', 'react/jsx-runtime'] } },
    },
  },
})
