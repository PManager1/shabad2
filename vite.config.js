import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  server: {
    port: 7000,
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        player: resolve(__dirname, 'player.html'),
        playerI: resolve(__dirname, 'playeri.html'),
        detail: resolve(__dirname, 'detail.html'),
        deal: resolve(__dirname, 'deal.html'),
      },
    },
  },
});