import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    host: true
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normId = id.replace(/\\/g, '/');
          if (!normId.includes('node_modules/')) return undefined;
          if (normId.includes('node_modules/react/') || normId.includes('node_modules/react-dom/') || normId.includes('node_modules/react-router')) {
            return 'react-vendor';
          }
          if (normId.includes('node_modules/@supabase/')) {
            return 'supabase-vendor';
          }
          if (normId.includes('node_modules/firebase/') || normId.includes('node_modules/@firebase/')) {
            return 'firebase-vendor';
          }
          if (normId.includes('node_modules/recharts/') || normId.includes('node_modules/d3-') || normId.includes('node_modules/victory-vendor/')) {
            return 'charts-vendor';
          }
          if (normId.includes('node_modules/lucide-react/')) {
            return 'icons-vendor';
          }
          return undefined;
        }
      }
    }
  }
})
