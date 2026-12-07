import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cookies } from "next/headers";
import { getLocalDataDir } from "@/lib/storage/attachments";
import type { SessionUser } from "@/types/domain";

export const SESSION_COOKIE_NAME = "rcg_khata_session";
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

interface SecretStore {
  sessionSecret: string;
  attachmentSecret: string;
}

function getOrCreateLocalSecrets(): SecretStore {
  const dataDir = getLocalDataDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const secretPath = path.join(dataDir, ".dev-secrets.json");
  if (fs.existsSync(secretPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(secretPath, "utf8")) as Partial<SecretStore>;
      if (parsed.sessionSecret && parsed.attachmentSecret) {
        return {
          sessionSecret: parsed.sessionSecret,
          attachmentSecret: parsed.attachmentSecret,
        };
      }
    } catch {
      // regenerate below
    }
  }
  const generated: SecretStore = {
    sessionSecret: crypto.randomBytes(32).toString("hex"),
    attachmentSecret: crypto.randomBytes(32).toString("hex"),
  };
  fs.writeFileSync(secretPath, JSON.stringify(generated, null, 2), { mode: 0o600 });
  return generated;
}

function readConfiguredSecret(envVal: string | undefined): string | null {
  const trimmed = envVal?.trim();
  if (!trimmed || trimmed.startsWith("replace-with-")) {
    return null;
  }
  return trimmed;
}

function isServerlessDeployment(): boolean {
  return process.env.VERCEL === "1" || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
}

export function hasConfiguredSessionSecret(): boolean {
  return Boolean(readConfiguredSecret(process.env.APP_SESSION_SECRET));
}

export function getSessionSecret(): string {
  const configured = readConfiguredSecret(process.env.APP_SESSION_SECRET);
  if (configured) return configured;
  if (isServerlessDeployment()) {
    throw new Error(
      "APP_SESSION_SECRET environment variable is not configured. Set a strong 32+ character APP_SESSION_SECRET in Vercel Project Settings -> Environment Variables and redeploy."
    );
  }
  return getOrCreateLocalSecrets().sessionSecret;
}

export function getAttachmentSecret(): string {
  const configured = readConfiguredSecret(process.env.ATTACHMENT_SIGNING_SECRET);
  if (configured) return configured;
  if (isServerlessDeployment()) {
    throw new Error(
      "ATTACHMENT_SIGNING_SECRET environment variable is not configured in Vercel Environment Variables."
    );
  }
  return getOrCreateLocalSecrets().attachmentSecret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

interface SessionPayload {
  userId: string;
  orgId: string;
  exp: number;
}

function signPayload(payloadB64: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payloadB64).digest("base64url");
}

export function createSessionToken(userId: string, orgId: string): string {
  const payload: SessionPayload = {
    userId,
    orgId,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(payloadB64, getSessionSecret());
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  let secret: string;
  try {
    secret = getSessionSecret();
  } catch {
    return null;
  }
  const expectedSig = signPayload(payloadB64, secret);
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as SessionPayload;
    if (!parsed.userId || !parsed.orgId || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function setSessionCookie(userId: string, orgId: string): Promise<void> {
  const token = createSessionToken(userId, orgId);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
  });
}

export async function getSessionPayloadFromCookies(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export function createSignedAttachmentToken(attachmentId: string, orgId: string, ttlSeconds = 300): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadB64 = Buffer.from(JSON.stringify({ attachmentId, orgId, exp }), "utf8").toString("base64url");
  const sig = signPayload(payloadB64, getAttachmentSecret());
  return `${payloadB64}.${sig}`;
}

export function verifySignedAttachmentToken(
  token: string | null | undefined
): { attachmentId: string; orgId: string } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64, getAttachmentSecret());
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      attachmentId: string;
      orgId: string;
      exp: number;
    };
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return { attachmentId: parsed.attachmentId, orgId: parsed.orgId };
  } catch {
    return null;
  }
}

export function assertAdmin(user: SessionUser): void {
  if (user.role !== "admin") {
    throw new AuthorizationError("Admin permission required for this action");
  }
}

export function assertCanExport(user: SessionUser): void {
  if (user.role !== "admin" && !user.canExport) {
    throw new AuthorizationError("Export permission is disabled for your account");
  }
}

export class AuthorizationError extends Error {
  status = 403;
  constructor(message: string) {
    super(message);
    this.name = "AuthorizationError";
  }
}

export class AuthenticationError extends Error {
  status = 401;
  constructor(message = "Authentication required") {
    super(message);
    this.name = "AuthenticationError";
  }
}
