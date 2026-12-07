import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentSessionUser();
  if (user) {
    redirect("/dashboard");
  }
  redirect("/login");
}
