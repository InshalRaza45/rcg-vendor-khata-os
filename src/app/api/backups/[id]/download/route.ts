import path from "node:path";
import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";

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
    const buf = await repo.getBackupBlob(user.organizationId, id);
    if (!buf) {
      return NextResponse.json({ error: "Backup archive missing from storage" }, { status: 404 });
    }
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
