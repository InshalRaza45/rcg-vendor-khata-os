import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSessionToken, getSessionSecret, verifySessionToken } from "@/lib/auth/session";
import { getLocalDataDir } from "@/lib/storage/attachments";

describe("local data directory and Vercel fallback resolution", () => {
  const originalEnv = {
    LOCAL_DATA_DIR: process.env.LOCAL_DATA_DIR,
    VERCEL: process.env.VERCEL,
    AWS_LAMBDA_FUNCTION_NAME: process.env.AWS_LAMBDA_FUNCTION_NAME,
    APP_SESSION_SECRET: process.env.APP_SESSION_SECRET,
  };

  afterEach(() => {
    for (const [k, v] of Object.entries(originalEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  });

  it("preserves workspace .data path for local writable environments", () => {
    delete process.env.LOCAL_DATA_DIR;
    delete process.env.VERCEL;
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;

    expect(getLocalDataDir()).toBe(path.join(process.cwd(), ".data"));
  });

  it("honors explicit absolute LOCAL_DATA_DIR", () => {
    const customDir = path.join(os.tmpdir(), "rcg-explicit-data-dir");
    process.env.LOCAL_DATA_DIR = customDir;
    delete process.env.VERCEL;

    expect(getLocalDataDir()).toBe(customDir);
  });

  it("falls back to os.tmpdir() on Vercel when LOCAL_DATA_DIR is unset or relative", () => {
    process.env.VERCEL = "1";
    delete process.env.LOCAL_DATA_DIR;

    expect(getLocalDataDir()).toBe(path.join(os.tmpdir(), "rcg-khata-data"));

    process.env.LOCAL_DATA_DIR = ".data";
    const resolvedRelative = getLocalDataDir();
    expect(resolvedRelative.startsWith(os.tmpdir())).toBe(true);
    expect(resolvedRelative).not.toBe(path.join(process.cwd(), ".data"));
  });

  it("ignores .env.example placeholder secrets and verifies signed session tokens in tmp dir", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcg-secret-test-"));
    try {
      process.env.VERCEL = "1";
      process.env.LOCAL_DATA_DIR = tmpDir;
      process.env.APP_SESSION_SECRET = "replace-with-strong-random-session-secret-min-32-chars";

      const secret = getSessionSecret();
      expect(secret).not.toContain("replace-with-");
      expect(secret.length).toBeGreaterThanOrEqual(32);

      const token = createSessionToken("user-1", "org-1");
      const verified = verifySessionToken(token);
      expect(verified).not.toBeNull();
      expect(verified?.userId).toBe("user-1");
      expect(verified?.orgId).toBe("org-1");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
