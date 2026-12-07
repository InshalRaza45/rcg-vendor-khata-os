import { LocalSqliteRepository } from "@/lib/db/adapters/local-sqlite-adapter";
import { SupabaseRepository } from "@/lib/db/adapters/supabase-adapter";
import type { DataRepository } from "@/lib/db/repository";

let cachedRepo: DataRepository | null = null;

export function getDataMode(): "local" | "supabase" {
  const mode = process.env.DATA_MODE?.toLowerCase();
  const hasSupabaseCreds =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes("your-project-ref") &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) &&
    !process.env.SUPABASE_SERVICE_ROLE_KEY?.includes("placeholder");

  if (mode === "supabase" && hasSupabaseCreds) {
    return "supabase";
  }
  return "local";
}

export function isDemoMode(): boolean {
  return getDataMode() === "local" && process.env.DEMO_MODE !== "false";
}

export function getRepository(): DataRepository {
  if (cachedRepo) return cachedRepo;
  if (getDataMode() === "supabase") {
    cachedRepo = new SupabaseRepository();
  } else {
    cachedRepo = new LocalSqliteRepository();
  }
  return cachedRepo;
}
