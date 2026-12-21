import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages serves this project site from a sub-path
// (https://dukyyman.github.io/BloxdFilm-Studio/), so production asset URLs
// must be prefixed with /BloxdFilm-Studio/. Without this, the deployed
// index.html references /assets/... at the domain root and the page is blank.
// Local development (`vite`, mode === 'development') keeps serving from '/'.
export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? '/BloxdFilm-Studio/' : '/',
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
}));
