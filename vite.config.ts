import { defineConfig } from 'vite-plus';
import { playwright } from 'vite-plus/test/browser-playwright';

// One config for the whole toolchain (Vite+):
//   vp dev    serves the demo page (index.html)
//   vp check  formats (Oxfmt), lints (Oxlint) and type-checks
//   vp test   runs the unit tests in Node and the browser tests in headless Chromium
// The package ships its TypeScript source (src/), which the host page's bundler compiles.
export default defineConfig({
  fmt: {
    singleQuote: true,
    printWidth: 120,
    ignorePatterns: ['bun.lock'],
  },
  lint: {
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    rules: { 'vite-plus/prefer-vite-plus-imports': 'error' },
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'browser',
          include: ['tests/browser/**/*.test.ts'],
          testTimeout: 20_000,
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            provider: playwright({
              // A fake camera and software WebGL, so the tests need no webcam or GPU.
              launchOptions: {
                args: [
                  '--use-fake-ui-for-media-stream',
                  '--use-fake-device-for-media-stream',
                  '--enable-unsafe-swiftshader',
                  '--ignore-gpu-blocklist',
                ],
              },
              contextOptions: { permissions: ['camera'] },
            }),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
