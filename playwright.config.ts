import { defineConfig, devices } from "@playwright/test";

/**
 * ブラウザでの画面のテスト。アプリの画面を、偽物のバックエンド（src/test/fakeBackend.ts）で動かす。
 * Rust と本物の Firestore は通らない（そちらは cargo test と Emulator のテストで確かめる）。
 *
 *   pnpm test:e2e        … テストを動かす（スクリーンショットは e2e/screenshots/ に出る）
 *   pnpm dev:mock        … 同じ画面を http://localhost:1430 で開いて、手で確かめる
 */
export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://localhost:1430",
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    trace: "retain-on-failure",
  },
  // macOS のアプリは WebKit、Windows のアプリは Chromium（WebView2）で動く
  projects: [
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: "pnpm dev:mock",
    url: "http://localhost:1430",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
