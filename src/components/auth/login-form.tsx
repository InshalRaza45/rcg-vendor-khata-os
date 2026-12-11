"use client";

import React, { useState } from "react";
import { BookOpenCheck, ShieldCheck, Lock, Mail, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

import type { DataMode } from "@/types/domain";

interface LoginFormProps {
  dataMode: DataMode;
  isDemoMode: boolean;
  demoHints: {
    adminEmail: string;
    adminPassword: string;
    accountantEmail: string;
    accountantPassword: string;
  } | null;
}

export function LoginForm({ dataMode, isDemoMode, demoHints }: LoginFormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sign in failed");
        setLoading(false);
        return;
      }
      window.location.replace("/dashboard");
    } catch {
      setError("Network error while signing in");
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-slate-900 px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600 text-white shadow-lg">
            <BookOpenCheck className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            RCG Purchasing &amp; Vendor Khata OS
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Factory Supplier Register, Bills, Payments &amp; Running Ledgers
          </p>
          <div className="mt-3 flex items-center justify-center gap-2">
            <Badge variant={dataMode === "postgres" ? "success" : isDemoMode ? "warning" : "primary"}>
              {dataMode === "postgres" ? "POSTGRESQL • PERSISTENT" : isDemoMode ? "DEMO / LOCAL MODE" : dataMode.toUpperCase()}
            </Badge>
            <span className="text-xs text-slate-400">PKR • Asia/Karachi</span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="email">Email Address</Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  className="pl-9"
                  placeholder="name@rcg-demo.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  className="pl-9"
                  placeholder="Enter password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            {error ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {error}
              </div>
            ) : null}

            <Button type="submit" className="w-full" size="lg" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Signing in...
                </>
              ) : (
                "Sign In to Khata OS"
              )}
            </Button>
          </form>

          {isDemoMode && demoHints ? (
            <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50/70 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <ShieldCheck className="h-4 w-4 text-amber-700" />
                LOCAL DEMO ACCOUNTS ONLY (Not for Production)
              </div>
              <p className="mt-1 text-[11px] text-amber-800">
                Click a role below to populate local development demo credentials:
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setEmail(demoHints.adminEmail);
                    setPassword(demoHints.adminPassword);
                    setError(null);
                  }}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-left text-xs transition hover:bg-amber-100/60"
                >
                  <div className="font-semibold text-slate-900">Admin / Owner</div>
                  <div className="truncate text-[11px] text-slate-600">{demoHints.adminEmail}</div>
                  <div className="text-[10px] text-amber-700">Full access, Audit, Backup</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(demoHints.accountantEmail);
                    setPassword(demoHints.accountantPassword);
                    setError(null);
                  }}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-left text-xs transition hover:bg-amber-100/60"
                >
                  <div className="font-semibold text-slate-900">Accountant</div>
                  <div className="truncate text-[11px] text-slate-600">
                    {demoHints.accountantEmail}
                  </div>
                  <div className="text-[10px] text-slate-500">Daily entries &amp; reports</div>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
