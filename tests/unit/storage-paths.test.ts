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

  it("requires configured APP_SESSION_SECRET on Vercel and signs/verifies local secrets safely", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcg-secret-test-"));
    try {
      // On Vercel, placeholder or missing APP_SESSION_SECRET must fail loudly instead of causing cross-lambda redirect loops
      process.env.VERCEL = "1";
      process.env.LOCAL_DATA_DIR = tmpDir;
      process.env.APP_SESSION_SECRET = "replace-with-strong-random-session-secret-min-32-chars";
      expect(() => getSessionSecret()).toThrow(/APP_SESSION_SECRET/i);

      // With a valid APP_SESSION_SECRET on Vercel, signing & verification work identically across serverless instances
      process.env.APP_SESSION_SECRET = "prod-verified-strong-session-secret-min-32-characters";
      expect(getSessionSecret()).toBe("prod-verified-strong-session-secret-min-32-characters");
      const prodToken = createSessionToken("user-1", "org-1");
      const prodVerified = verifySessionToken(prodToken);
      expect(prodVerified?.userId).toBe("user-1");
      expect(prodVerified?.orgId).toBe("org-1");

      // Locally (non-Vercel), missing env secret continues using .dev-secrets.json cleanly
      delete process.env.VERCEL;
      delete process.env.AWS_LAMBDA_FUNCTION_NAME;
      delete process.env.APP_SESSION_SECRET;

      const localSecret = getSessionSecret();
      expect(localSecret).not.toContain("replace-with-");
      expect(localSecret.length).toBeGreaterThanOrEqual(32);

      const localToken = createSessionToken("user-2", "org-2");
      const localVerified = verifySessionToken(localToken);
      expect(localVerified?.userId).toBe("user-2");
      expect(localVerified?.orgId).toBe("org-2");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
