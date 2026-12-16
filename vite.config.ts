import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// base './' makes every asset path relative, so the build works on GitHub Pages
// under any repo name (https://<user>.github.io/<repo>/) without configuration.
// Routing uses HashRouter for the same reason: Pages has no server-side rewrites.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
})
