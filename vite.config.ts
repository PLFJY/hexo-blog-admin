import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  base: '/',
  // Only the local dev server receives this override; production builds do not.
  plugins: [react(), cloudflare(command === 'serve' ? { config: { vars: { LOCAL_DEV: 'true' } } } : {})],
}))
