import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // The app runs on 5173, one below the backend's 5174, and `--strictPort` in the dev
      // script makes that a promise rather than a preference.
      //
      // It used to ask for 3000, which is a port everything wants. When another project held
      // it Vite quietly moved here to 3001 and said so only in the line of startup output
      // nobody re-reads — so opening localhost:3000 served a completely different app, and
      // the montage "not working on web" was actually the montage not being there at all.
      // Failing to start beats starting somewhere unannounced.

      // The onboarding backend (server/index.ts) runs on 5174. Proxying keeps the frontend on
      // one origin, so no CORS and no absolute URLs baked into components.
      proxy: {
        '/api': 'http://localhost:5174',
        '/media': 'http://localhost:5174',
        // Decoded thumbnails. Easy to forget here, and the failure is quiet: unproxied paths
        // fall through to the dev server's SPA handler, so every <img> in the scan grid gets
        // an HTML page back and renders as a broken frame rather than an error.
        '/thumb': 'http://localhost:5174',
        '/out': 'http://localhost:5174',
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
