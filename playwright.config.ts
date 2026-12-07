import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const e2eDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcg-khata-e2e-"));

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45000,
  use: {
    baseURL: "http://127.0.0.1:3099",
    trace: "on-first-retry",
    acceptDownloads: true,
  },
  projects: [
    {
      name: "chrome",
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
      },
    },
  ],
  webServer: {
    command: "node node_modules/next/dist/bin/next start -p 3099 -H 127.0.0.1",
    url: "http://127.0.0.1:3099/login",
    reuseExistingServer: false,
    timeout: 60000,
    env: {
      ...process.env,
      LOCAL_DATA_DIR: e2eDataDir,
      DEMO_MODE: "true",
    },
  },
});
