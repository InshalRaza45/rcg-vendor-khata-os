import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/server";
import { getDataMode, getRepository, isDemoMode } from "@/lib/db";
import { AppShell } from "@/components/layout/app-shell";

export const dynamic = "force-dynamic";

export default async function AuthenticatedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect("/login");
  }

  const repo = getRepository();
  const organization = await repo.getOrganization(user.organizationId);

  return (
    <AppShell
      user={user}
      organization={organization}
      isDemoMode={isDemoMode()}
      dataMode={getDataMode()}
    >
      {children}
    </AppShell>
  );
}
