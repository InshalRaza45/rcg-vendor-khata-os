import { requireSessionUser } from "@/lib/auth/server";
import { getDataMode, getRepository, isDemoMode } from "@/lib/db";
import { ExportBackupClient } from "@/components/exports/export-backup-client";

export default async function ExportBackupPage() {
  const user = await requireSessionUser();
  const repo = getRepository();

  const [organization, vendorsRes, backups] = await Promise.all([
    repo.getOrganization(user.organizationId),
    repo.listVendors(user.organizationId, { page: 1, pageSize: 200 }),
    user.role === "admin" ? repo.listBackups(user.organizationId) : Promise.resolve([]),
  ]);

  return (
    <ExportBackupClient
      user={user}
      organization={organization}
      vendors={vendorsRes.items}
      initialBackups={backups}
      isDemoMode={isDemoMode()}
      dataMode={getDataMode()}
    />
  );
}
