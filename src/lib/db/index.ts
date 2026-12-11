import { LocalSqliteRepository } from "@/lib/db/adapters/local-sqlite-adapter";
import { PostgresRepository } from "@/lib/db/adapters/postgres-adapter";
import { SupabaseRepository } from "@/lib/db/adapters/supabase-adapter";
import { getPostgresConnectionString } from "@/lib/db/postgres-schema";
import type { DataRepository } from "@/lib/db/repository";
import type { DataMode } from "@/types/domain";

let cachedRepo: DataRepository | null = null;
let cachedMode: DataMode | null = null;

export function getDataMode(): DataMode {
  const explicitMode = process.env.DATA_MODE?.trim().toLowerCase();
  const hasPostgresUrl = Boolean(getPostgresConnectionString());
  const hasSupabaseCreds =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes("your-project-ref") &&
    Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) &&
    !process.env.SUPABASE_SERVICE_ROLE_KEY?.includes("placeholder");

  if (explicitMode === "local") {
    return "local";
  }
  if (explicitMode === "postgres" && hasPostgresUrl) {
    return "postgres";
  }
  if (explicitMode === "supabase") {
    if (hasPostgresUrl) return "postgres";
    if (hasSupabaseCreds) return "supabase";
  }
  // Automatically prefer persistent PostgreSQL when configured (e.g., Vercel + Supabase Postgres)
  if (hasPostgresUrl) {
    return "postgres";
  }
  return "local";
}

export function isDemoMode(): boolean {
  // Demo hints/banner only appear in local demo mode or when explicitly enabled via DEMO_MODE=true
  if (getDataMode() === "postgres") {
    return process.env.DEMO_MODE === "true";
  }
  return getDataMode() === "local" && process.env.DEMO_MODE !== "false";
}

export function getRepository(): DataRepository {
  const mode = getDataMode();
  if (cachedRepo && cachedMode === mode) {
    return cachedRepo;
  }
  if (mode === "postgres") {
    cachedRepo = new PostgresRepository();
  } else if (mode === "supabase") {
    cachedRepo = new SupabaseRepository();
  } else {
    cachedRepo = new LocalSqliteRepository();
  }
  cachedMode = mode;
  return cachedRepo;
}
