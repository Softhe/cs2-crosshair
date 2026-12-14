import { defineConfig } from 'vite';
import { securityHeaders } from './server/security-headers.ts';
export default defineConfig({
  server: { proxy: { '/api': 'http://127.0.0.1:4181' } },
  // The browser tests run against `vite preview`, so it serves the production headers (CSP included).
  // The dev server does not: Vite's HMR client needs inline scripts and a WebSocket.
  preview: { proxy: { '/api': 'http://127.0.0.1:4181' }, headers: { ...securityHeaders } },
  build: {
    target: 'es2020',
    cssMinify: true,
    rollupOptions: {
      // This is a browser-only entry. Lucide's React Server Components boundary has no effect here.
      onwarn(warning, forward) {
        if (
          warning.code === 'MODULE_LEVEL_DIRECTIVE' &&
          warning.message.includes('"use client"') &&
          /lucide-react\/dist\/esm\/(Icon|context)\.mjs/.test(warning.message.replaceAll('\\', '/'))
        )
          return;
        forward(warning);
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('/react') || id.includes('/react-dom') || id.includes('scheduler'))
              return 'vendor-react';
            return 'vendor';
          }
        },
      },
    },
  },
});
