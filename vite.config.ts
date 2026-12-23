import { defineConfig } from 'vitest/config';
import solid from 'vite-plugin-solid';

export default defineConfig({
  plugins: [solid()],
  server: { port: 5180 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
