import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import pkg from './package.json'

// Vite config for Tauri builds (separate from electron.vite.config.ts)
// IMPORTANT: crossorigin must be disabled — Tauri serves assets via tauri:// protocol
// where crossorigin attributes cause CORS failures and blank screens in release builds.
export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  },
  root: 'src/renderer',
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    // Disable crossorigin attribute on script/link tags for Tauri compatibility
    crossOriginLoading: false
  },
  html: {
    // Disable crossorigin attribute in HTML output
    cspNonce: undefined
  },
  server: {
    port: 5173,
    strictPort: true
  },
  css: {
    postcss: resolve(__dirname, 'postcss.config.js')
  }
})
