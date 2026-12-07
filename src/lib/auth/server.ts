import { NextResponse } from "next/server";
import {
  AuthenticationError,
  AuthorizationError,
  getSessionPayloadFromCookies,
} from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import type { SessionUser } from "@/types/domain";

export async function getCurrentSessionUser(): Promise<SessionUser | null> {
  const payload = await getSessionPayloadFromCookies();
  if (!payload) return null;
  const repo = getRepository();
  return repo.getSessionUserById(payload.userId, payload.orgId);
}

export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getCurrentSessionUser();
  if (!user) {
    throw new AuthenticationError("Session expired or invalid. Please sign in.");
  }
  return user;
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AuthenticationError) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
  if (err instanceof AuthorizationError) {
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
  const message = err instanceof Error ? err.message : "Unexpected server error";
  const status = message.toLowerCase().includes("not found") ? 404 : 400;
  return NextResponse.json({ error: message }, { status });
}
