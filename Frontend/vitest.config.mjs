import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.js'

// Unit and screen tests for the customer web shop (src/modules/WebShop).
// Server replies are faked per test (test/server.js); nothing calls a real API.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      include: ['src/modules/WebShop/**/*.test.{js,jsx}', 'src/modules/auth/**/*.test.{js,jsx}', 'src/modules/LandingPage/**/*.test.{js,jsx}'],
      setupFiles: ['src/modules/WebShop/test/setup.js'],
      css: false,
      restoreMocks: true,
    },
  }),
)
