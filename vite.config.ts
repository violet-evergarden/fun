import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  // 相对路径，兼容 GitHub Pages 项目页（/仓库名/）与自定义域名
  base: './',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    target: 'es2022',
    // three.js + rapier3d-compat (wasm embedded as base64) ship in the main chunk.
    chunkSizeWarningLimit: 6000,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
