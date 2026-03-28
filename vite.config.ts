import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import pkg from './package.json'

// Patch onnxruntime-web for Tauri webview compatibility.
//
// Problems in Tauri's webview:
// 1. No SharedArrayBuffer (no COOP/COEP headers) — polyfill crashes
// 2. Vite injects `process.env` — makes Node.js detection true, crashes import("worker_threads")
// 3. Pre-bundled ort does dynamic import("ort-wasm-simd-threaded.mjs") which fails
//    because the file isn't at the expected resolution path
//
// Solution:
// - Patch node_modules source files before Vite prebundles
// - Serve patched .mjs/.wasm via dev middleware at /@ort-wasm/
// - Frontend sets ort.env.wasm.wasmPaths = "/@ort-wasm/" so ORT finds them
// - Production build emits files as assets
function ortWasmPlugin(): Plugin {
  // Match SharedArrayBuffer detection — the property name is minified (shared, kc, etc.)
  // The closing may have extra parens like (new WebAssembly.Memory({...})).buffer.constructor
  const SAB_RE = () => /\(?new WebAssembly\.Memory\(\{\s*initial:\s*0,\s*maximum:\s*0,\s*\w+:\s*(?:!0|true)\s*\}\)\)?\.buffer\.constructor/g
  const SAB_REPLACEMENT = '(function(){try{return(new WebAssembly.Memory({initial:0,maximum:0,shared:true})).buffer.constructor}catch(e){return ArrayBuffer}}())'

  const NODE_RE = () => /(\w+)=globalThis\.process\?\.versions\?\.node&&(?:globalThis\.process\?\.type!="renderer"|"renderer"!=globalThis\.process\?\.type)/g

  function applyPatches(code: string): string {
    return code
      .replace(SAB_RE(), SAB_REPLACEMENT)
      .replace(NODE_RE(), (_m, varName) => `${varName}=false`)
  }

  const ORT_VIRTUAL_PREFIX = '/@ort-wasm/'

  const MJS_FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.jsep.mjs']
  const WASM_FILES = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.jsep.wasm']
  const PATCH_TARGETS = ['ort.wasm.bundle.min.mjs', 'ort.wasm.min.mjs', 'ort.wasm.min.js', ...MJS_FILES]

  return {
    name: 'ort-wasm-patch',
    // 1) Patch source files in node_modules before Vite reads them
    config() {
      const distDir = resolve(__dirname, 'node_modules/onnxruntime-web/dist')
      for (const file of PATCH_TARGETS) {
        const filePath = resolve(distDir, file)
        try {
          const content = readFileSync(filePath, 'utf-8')
          const patched = applyPatches(content)
          if (patched !== content) {
            writeFileSync(filePath, patched, 'utf-8')
            console.log(`[ortWasmPlugin] Patched: ${file}`)
          }
        } catch { /* file might not exist */ }
      }
    },
    // 2) Serve patched .mjs/.wasm via dev server middleware at /@ort-wasm/
    //    This avoids fragile file-copy into .vite/deps/ and works regardless of
    //    Vite's cache directory location.
    configureServer(server) {
      const distDir = resolve(__dirname, 'node_modules/onnxruntime-web/dist')

      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith(ORT_VIRTUAL_PREFIX)) return next()

        const fileName = req.url.slice(ORT_VIRTUAL_PREFIX.length)
        if (![...MJS_FILES, ...WASM_FILES].includes(fileName)) return next()

        const filePath = resolve(distDir, fileName)
        if (!existsSync(filePath)) return next()

        const content = readFileSync(filePath)
        const isMjs = fileName.endsWith('.mjs')

        res.setHeader('Content-Type', isMjs ? 'application/javascript' : 'application/wasm')
        res.setHeader('Cache-Control', 'no-cache')
        if (isMjs) {
          // Apply patches on-the-fly for .mjs files served in dev
          res.end(applyPatches(content.toString('utf-8')))
        } else {
          res.end(content)
        }
      })
    },
    // 3) Production build: emit patched .mjs + .wasm as assets
    generateBundle() {
      const distDir = resolve(__dirname, 'node_modules/onnxruntime-web/dist')
      for (const mjs of MJS_FILES) {
        this.emitFile({
          type: 'asset', fileName: mjs,
          source: applyPatches(readFileSync(resolve(distDir, mjs), 'utf-8')),
        })
      }
      for (const wasm of WASM_FILES) {
        this.emitFile({
          type: 'asset', fileName: wasm,
          source: readFileSync(resolve(distDir, wasm)),
        })
      }
    }
  }
}

// Vite config for Tauri builds (separate from electron.vite.config.ts)
// IMPORTANT: crossorigin must be disabled — Tauri serves assets via tauri:// protocol
// where crossorigin attributes cause CORS failures and blank screens in release builds.
export default defineConfig({
  plugins: [react(), ortWasmPlugin()],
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
  // Force Vite to re-prebundle after node_modules patches
  optimizeDeps: {
    force: true,
  },
  server: {
    port: 5173,
    strictPort: true
  },
  css: {
    postcss: resolve(__dirname, 'postcss.config.js')
  }
})
