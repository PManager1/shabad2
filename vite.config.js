import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  server: {
    port: 7000,
    proxy: { "/api": "http://127.0.0.1:3000" } 
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        player: resolve(__dirname, 'player.html'),
        playerI: resolve(__dirname, 'playeri.html'),
        detail: resolve(__dirname, 'detail.html'),
        deal: resolve(__dirname, 'deal.html'),
        stats: resolve(__dirname, "stats.html"),
      },
    },
  },
});