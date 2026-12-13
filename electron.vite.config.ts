import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Default entry points: src/main/index.ts, src/preload/index.ts, src/renderer/index.html
export default defineConfig({
  // Minified like the interface, so the shipped code is not laid out for reading. V8 bytecode (`build.bytecode`)
  // is not used: the V8 in Electron 45 checks a code cache against the text of its source, so bytecode without
  // the source is rejected when the app starts.
  main: { build: { minify: true } },
  preload: { build: { minify: true } },
  renderer: { plugins: [react()] },
})
