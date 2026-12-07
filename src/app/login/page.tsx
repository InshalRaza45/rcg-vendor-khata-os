import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/server";
import { getDataMode, isDemoMode } from "@/lib/db";
import { LOCAL_DEMO_CREDENTIALS } from "@/lib/db/seed-data";
import { LoginForm } from "@/components/auth/login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getCurrentSessionUser();
  if (user) {
    redirect("/dashboard");
  }

  const demoMode = isDemoMode();
  const dataMode = getDataMode();

  return (
    <LoginForm
      dataMode={dataMode}
      isDemoMode={demoMode}
      demoHints={
        demoMode
          ? {
              adminEmail: LOCAL_DEMO_CREDENTIALS.adminEmail,
              adminPassword: LOCAL_DEMO_CREDENTIALS.adminPassword,
              accountantEmail: LOCAL_DEMO_CREDENTIALS.accountantEmail,
              accountantPassword: LOCAL_DEMO_CREDENTIALS.accountantPassword,
            }
          : null
      }
    />
  );
}
