import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Built into server/static/app and served by Flask at /app/.
export default defineConfig({
  base: '/app/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  build: { outDir: '../server/static/app', emptyOutDir: true },
  server: { proxy: { '^/(messages|send|whoami|health)': 'http://127.0.0.1:8080' } },
})
