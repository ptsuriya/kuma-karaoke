/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// Built straight into the Laravel public dir so it's served at /guest/
// with no CORS: same origin as the api/ routes it polls.
export default defineConfig({
  plugins: [react()],
  base: '/guest/',
  build: {
    outDir: '../backend-laravel/public/guest',
    emptyOutDir: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
  },
})
