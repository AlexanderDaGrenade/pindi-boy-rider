import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Portrait-friendly game shell; uncommon port to avoid clashes.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'assets/**/*'],
      manifest: {
        name: 'PINDI BOY RIDER',
        short_name: 'PindiBoy',
        description: 'Pakistani traffic motorcycle dodging game',
        theme_color: '#1a0a2e',
        background_color: '#1a0a2e',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          {
            src: 'pwa-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,mp3,wav}'],
      },
    }),
  ],
  server: {
    host: '127.0.0.1',
    port: 4537,
    // Let phones on the same Wi-Fi use the Mac's Bonjour name (e.g. http://my-mac.local:4540),
    // which survives the router handing out a new IP address
    allowedHosts: ['.local'],
  },
  build: {
    target: 'es2020',
  },
})
