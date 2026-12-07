import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { verifySignedAttachmentToken } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { readLocalAttachmentFile } from "@/lib/storage/attachments";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const token = searchParams.get("token");
    const verified = verifySignedAttachmentToken(token);
    if (!verified || verified.orgId !== user.organizationId) {
      return NextResponse.json({ error: "Signed attachment link is invalid or expired" }, { status: 403 });
    }

    const repo = getRepository();
    const attachment = await repo.getAttachment(user.organizationId, verified.attachmentId);
    if (!attachment) {
      return NextResponse.json({ error: "Attachment not found" }, { status: 404 });
    }

    const fileBuf = readLocalAttachmentFile(attachment.storagePath);
    if (!fileBuf) {
      return NextResponse.json({ error: "Attachment file missing from storage" }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(fileBuf), {
      status: 200,
      headers: {
        "Content-Type": attachment.mimeType,
        "Content-Disposition": `inline; filename="${attachment.fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
