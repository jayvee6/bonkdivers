import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    exclude: [
      'node_modules',
      'dist',
      'src/renderer.ts',
      'src/main.ts',
      'src/audio.ts',
      'src/controls.ts',
    ],
  },
});
