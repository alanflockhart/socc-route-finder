import fs from 'node:fs';
import { defineConfig, chromium } from '@playwright/test';

function resolveChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  try {
    const defaultExec = chromium.executablePath();
    if (defaultExec && fs.existsSync(defaultExec)) {
      return undefined;
    }
  } catch {
    // ignore lookup failure and fall back to system chromium
  }
  if (fs.existsSync('/usr/bin/chromium')) {
    return '/usr/bin/chromium';
  }
  return undefined;
}

const resolvedExecutable = resolveChromiumExecutable();
const chromiumLaunchOptions = resolvedExecutable ? { executablePath: resolvedExecutable } : undefined;

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  expect: {
    timeout: 10000,
  },
  fullyParallel: false,
  retries: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3000/socc-route-finder/',
    actionTimeout: 10000,
    trace: 'on-first-retry',
    ...(chromiumLaunchOptions ? { launchOptions: chromiumLaunchOptions } : {}),
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        ...(chromiumLaunchOptions ? { launchOptions: chromiumLaunchOptions } : {}),
      },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000/socc-route-finder/',
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
