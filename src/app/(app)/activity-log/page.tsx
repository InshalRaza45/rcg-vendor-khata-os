import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { ActivityLogClient } from "@/components/admin/activity-log-client";

export default async function ActivityLogPage() {
  const user = await requireSessionUser();
  if (user.role !== "admin") {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-rose-200 bg-rose-50 p-6 text-center">
        <ShieldAlert className="mx-auto mb-2 h-8 w-8 text-rose-600" />
        <h2 className="text-base font-bold text-rose-900">Admin Permission Required</h2>
        <p className="mt-1 text-xs text-rose-800">
          The Audit &amp; Activity Log is restricted to RCG Admin/Owner accounts.
        </p>
        <Link
          href="/dashboard"
          className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white"
        >
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const repo = getRepository();
  const logsRes = await repo.listAuditLogs(user.organizationId, { page: 1, pageSize: 40 });

  return <ActivityLogClient initialLogs={logsRes.items} initialTotal={logsRes.total} />;
}
