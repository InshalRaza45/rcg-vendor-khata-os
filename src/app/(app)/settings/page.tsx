import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { SettingsClient } from "@/components/admin/settings-client";

export default async function SettingsPage() {
  const user = await requireSessionUser();
  if (user.role !== "admin") {
    return (
      <div className="mx-auto max-w-lg rounded-xl border border-rose-200 bg-rose-50 p-6 text-center">
        <ShieldAlert className="mx-auto mb-2 h-8 w-8 text-rose-600" />
        <h2 className="text-base font-bold text-rose-900">Admin Permission Required</h2>
        <p className="mt-1 text-xs text-rose-800">
          User management, role permissions, and organization settings are restricted to RCG Admin/Owner accounts.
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
  const [organization, users, categories] = await Promise.all([
    repo.getOrganization(user.organizationId),
    repo.listUsers(user.organizationId),
    repo.listCategories(user.organizationId, true),
  ]);

  return (
    <SettingsClient
      currentUser={user}
      initialOrganization={organization}
      initialUsers={users}
      initialCategories={categories}
    />
  );
}
