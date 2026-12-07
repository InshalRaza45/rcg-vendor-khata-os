import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

function isDirectoryWritable(dirPath: string): boolean {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function getLocalDataDir(): string {
  const configured = process.env.LOCAL_DATA_DIR?.trim();
  const cwd = process.cwd();
  const serverlessOrReadOnlyCwd =
    process.env.VERCEL === "1" ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) ||
    !isDirectoryWritable(cwd);

  if (configured) {
    if (path.isAbsolute(configured)) {
      return configured;
    }
    if (serverlessOrReadOnlyCwd) {
      const safeRelative = configured.replace(/^\.[\\/]+/, "").replace(/[^a-zA-Z0-9._-]/g, "_") || "rcg-khata-data";
      return path.join(os.tmpdir(), safeRelative);
    }
    return path.join(cwd, configured);
  }

  const defaultDir = path.join(cwd, ".data");
  if (
    serverlessOrReadOnlyCwd ||
    (fs.existsSync(defaultDir) && !isDirectoryWritable(defaultDir))
  ) {
    return path.join(os.tmpdir(), "rcg-khata-data");
  }

  return defaultDir;
}

export function getLocalAttachmentsDir(): string {
  const dir = path.join(getLocalDataDir(), "attachments");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function getLocalBackupsDir(): string {
  const dir = path.join(getLocalDataDir(), "backups");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function sanitizeFileName(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(0, 120) || "attachment.bin";
}

export function validateAttachmentUpload(
  fileName: string,
  mimeType: string,
  sizeBytes: number
): void {
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error("Unsupported file type. Allowed: PDF, PNG, JPG, WEBP.");
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new Error("Empty file cannot be uploaded.");
  }
  if (sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error("File exceeds maximum allowed size of 10 MB.");
  }
  if (!fileName || fileName.trim().length === 0) {
    throw new Error("File name is required.");
  }
}

export function saveLocalAttachmentFile(
  orgId: string,
  fileName: string,
  buffer: Buffer
): { storagePath: string; safeName: string } {
  const safeName = sanitizeFileName(fileName);
  const orgDir = path.join(getLocalAttachmentsDir(), orgId);
  if (!fs.existsSync(orgDir)) {
    fs.mkdirSync(orgDir, { recursive: true });
  }
  const uniqueName = `${Date.now()}_${crypto.randomUUID()}_${safeName}`;
  const fullPath = path.join(orgDir, uniqueName);
  fs.writeFileSync(fullPath, buffer);
  return {
    storagePath: path.join(orgId, uniqueName),
    safeName,
  };
}

export function readLocalAttachmentFile(storagePath: string): Buffer | null {
  const baseDir = path.resolve(getLocalAttachmentsDir());
  const resolved = path.resolve(baseDir, storagePath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error("Invalid attachment storage path");
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  return fs.readFileSync(resolved);
}
