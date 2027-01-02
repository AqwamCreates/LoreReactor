// vite.config.ts

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import os from 'node:os';

function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

export default defineConfig(({ command }) => ({
  // '/' in dev server so HMR & proxies work normally;
  // './' in production builds so the app works on GitHub Pages (/repo-name/),
  // local static servers (http://localhost:xxxx/), and Tauri desktop builds.
  base: command === 'build' ? './' : '/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      devOptions: { enabled: false },
      includeAssets: [],
      manifest: {
        name: 'LoreReactor',
        short_name: 'LoreReactor',
        description: 'Local All-In-One LLM Roleplay App',
        theme_color: '#0f0f0f',
        background_color: '#0f0f0f',
        display: 'standalone',
        orientation: 'portrait-primary',
        scope: './',
        start_url: './',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 5242880,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/huggingface\.co\/.*\.onnx$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'hf-models',
              expiration: { maxEntries: 20, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: 4444,
    // ✅ ADD THESE HEADERS FOR SHARED ARRAY BUFFER / WASM MULTI-THREADING
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    watch: {
      ignored: [
        '**/src-tauri/**',
        '**/src/backend_src/**',
        '**/user_data/**',
        '**/sync_conflicts/**',
        '**/replica_state.json',
        '**/local_model_backends/**',
        '**/dist/**',
      ],
    },
    // Keep saved data (including API keys) from being served as project files.
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/user_data/**', '**/sync_conflicts/**', '**/paired_devices.json'] },
  },
  preview: {
    host: '0.0.0.0',
    port: 4444,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  optimizeDeps: {
    entries: ['index.html'],
    exclude: ['large-json-files', '@huggingface/transformers', 'pdfjs-dist'],
    include: ['@dagrejs/dagre'],
  },
  ssr: {
    noExternal: ['@dagrejs/dagre'],
  },
  build: {
    // esbuild (MIT) minifies CSS; lightningcss (MPL-2.0) is stubbed out in package.json.
    cssMinify: 'esbuild',
    target: 'esnext',
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      onwarn(warning, defaultHandler) {
        if (warning.code === 'INEFFECTIVE_DYNAMIC_IMPORT') return;
        defaultHandler(warning);
      },
      output: {
        manualChunks: (id) => {
          if (id.includes('@huggingface/transformers') || id.includes('onnxruntime-web')) {
            return 'transformers';
          }
          if (id.includes('@dagrejs/dagre')) {
            return 'dagre';
          }
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom') || id.includes('node_modules/zustand')) {
            return 'vendor';
          }
        },
      },
    },
  },
  define: {
    'import.meta.env.VITE_HOST_IP': JSON.stringify(getLocalIP()),
  },
}));