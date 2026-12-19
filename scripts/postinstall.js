#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function isTruthyEnv(name) {
  const value = (process.env[name] || '').trim().toLowerCase();
  return value === '1' || value === 'true';
}

function shouldSkipBrowserInstall() {
  if (
    isTruthyEnv('CI') ||
    isTruthyEnv('LIOAPPLY_SKIP_BROWSER_DOWNLOAD') ||
    isTruthyEnv('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD') ||
    Boolean((process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '').trim()) ||
    !process.stdout.isTTY
  ) {
    return true;
  }

  // Skip during local repo development (`pnpm install` in git checkout).
  return fs.existsSync(path.resolve(__dirname, '..', '.git'));
}

function installPlaywrightChromium() {
  if (shouldSkipBrowserInstall()) {
    return;
  }

  try {
    const playwrightCli = require.resolve('playwright/cli');
    const result = spawnSync(
      process.execPath,
      [playwrightCli, 'install', 'chromium'],
      {
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );

    if (result.status !== 0) {
      console.warn(
        '[lioapply] Warning: Chromium browser download did not complete. Run `npx playwright install chromium` manually if you plan to use browser scraping or auto-apply.',
      );
    }
  } catch (error) {
    console.warn(
      `[lioapply] Warning: Could not run Playwright Chromium installer (${error instanceof Error ? error.message : String(error)}). Run \`npx playwright install chromium\` manually if needed.`,
    );
  }
}

installPlaywrightChromium();
