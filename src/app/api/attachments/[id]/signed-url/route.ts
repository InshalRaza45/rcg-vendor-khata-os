import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { createSignedAttachmentToken } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const repo = getRepository();
    const attachment = await repo.getAttachment(user.organizationId, id);
    if (!attachment) {
      return NextResponse.json({ error: "Attachment not found" }, { status: 404 });
    }
    const token = createSignedAttachmentToken(attachment.id, user.organizationId, 300);
    return NextResponse.json({
      signedUrl: `/api/attachments/download?token=${encodeURIComponent(token)}`,
      expiresInSeconds: 300,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
