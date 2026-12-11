import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { createSignedAttachmentToken } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { sanitizeFileName, saveLocalAttachmentFile, validateAttachmentUpload } from "@/lib/storage/attachments";

export async function POST(req: Request) {
  try {
    const user = await requireSessionUser();
    const formData = await req.formData();
    const file = formData.get("file");
    const entityTypeRaw = String(formData.get("entityType") || "purchase_bill");
    const entityId = String(formData.get("entityId") || crypto.randomUUID());

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }
    if (!["purchase_bill", "payment", "vendor"].includes(entityTypeRaw)) {
      return NextResponse.json({ error: "Invalid attachment entity type" }, { status: 400 });
    }

    validateAttachmentUpload(file.name, file.type, file.size);
    const buffer = Buffer.from(await file.arrayBuffer());
    const repo = getRepository();

    let storagePath: string;
    let safeName: string;
    if (repo.getMode() === "local") {
      const saved = saveLocalAttachmentFile(user.organizationId, file.name, buffer);
      storagePath = saved.storagePath;
      safeName = saved.safeName;
    } else {
      safeName = sanitizeFileName(file.name);
      storagePath = `pgblob/${user.organizationId}/${crypto.randomUUID()}_${safeName}`;
    }

    const attachment = await repo.createAttachmentRecord(user, {
      entityType: entityTypeRaw as "purchase_bill" | "payment" | "vendor",
      entityId,
      storagePath,
      fileName: safeName,
      mimeType: file.type,
      sizeBytes: file.size,
      content: buffer,
    });

    await repo.recordAuditEvent(
      user,
      "create",
      "attachment",
      attachment.id,
      null,
      { fileName: safeName, mimeType: file.type, sizeBytes: file.size },
      "Uploaded private attachment"
    );

    const token = createSignedAttachmentToken(attachment.id, user.organizationId, 300);
    return NextResponse.json(
      {
        attachment,
        signedUrl: `/api/attachments/download?token=${encodeURIComponent(token)}`,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
