import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const adminToken = env.ADMIN_TOKEN || ''
  const targetUrl = env.GOOGLE_SCRIPT_URL || ''
  const useCloudflare = !process.env.VITEST && process.env.DOCKER_BUILD !== '1' && mode !== 'test'

  return {
    plugins: [
      vue(),
      ...(useCloudflare ? [cloudflare({ viteEnvironment: { name: 'worker' } })] : []),
    ],
    ...(useCloudflare
      ? {
          environments: {
            worker: { build: { sourcemap: true } },
          },
        }
      : {}),
    server: {
      proxy: targetUrl
        ? {
            '/api': {
              target: targetUrl,
              changeOrigin: true,
              followRedirects: true,
              rewrite: (path) => {
                const cleanPath = path.replace(/^\/api\/?/, '')
                const sep = cleanPath.includes('?') ? '&' : '?'
                if (!cleanPath.includes('apiToken=') && !cleanPath.includes('token=')) {
                  return `${cleanPath}${sep}apiToken=${adminToken}`
                }
                return cleanPath
              },
            },
          }
        : undefined,
    },
    build: {
      target: 'es2020',
      sourcemap: false,
      cssCodeSplit: true,
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks: {
            'vue-core': ['vue', 'vue-router', 'pinia'],
          },
        },
      },
    },
  }
})

