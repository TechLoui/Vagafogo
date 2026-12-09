import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react-swc'

export default defineConfig({
  plugins: [react()],
  esbuild: { drop: ['console', 'debugger'] },
  server: {
    port: 8080,
    host: true
  },
  build: {
    manifest: true,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: undefined
      }
    }
  }
})
