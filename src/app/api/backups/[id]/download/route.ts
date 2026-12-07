import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { getLocalBackupsDir } from "@/lib/storage/attachments";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const { id } = await context.params;
    const repo = getRepository();
    const record = await repo.getBackupRecord(user.organizationId, id);
    if (!record || record.isSimulated || !record.filePath) {
      return NextResponse.json({ error: "Downloadable backup archive not found" }, { status: 404 });
    }
    const baseDir = path.resolve(getLocalBackupsDir());
    const fullPath = path.resolve(baseDir, path.basename(record.filePath));
    if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath)) {
      return NextResponse.json({ error: "Backup archive missing on disk" }, { status: 404 });
    }
    const buf = fs.readFileSync(fullPath);
    await repo.recordAuditEvent(
      user,
      "export",
      "backup_archive",
      id,
      null,
      { fileName: path.basename(record.filePath) },
      "Downloaded backup ZIP archive"
    );
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${path.basename(record.filePath)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
