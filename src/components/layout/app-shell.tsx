"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  BookOpenCheck,
  ClipboardList,
  DatabaseBackup,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Settings,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatPKRAbs, formatVendorBalance } from "@/lib/format";
import type { DataMode, Organization, Payment, PurchaseBill, SessionUser, VendorSummary } from "@/types/domain";

interface AppShellProps {
  user: SessionUser;
  organization: Organization;
  isDemoMode: boolean;
  dataMode: DataMode;
  children: React.ReactNode;
}

export function AppShell({
  user,
  organization,
  isDemoMode,
  dataMode,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<{
    vendors: VendorSummary[];
    bills: PurchaseBill[];
    payments: Payment[];
  }>({ vendors: [], bills: [], payments: [] });
  const searchBoxRef = useRef<HTMLDivElement>(null);

  const navItems = [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, show: true },
    { href: "/vendors", label: "Vendors", icon: Users, show: true },
    { href: "/purchases", label: "Purchases", icon: FileText, show: true },
    { href: "/payments", label: "Payments", icon: Wallet, show: true },
    {
      href: "/purchase-orders",
      label: "Purchase Orders",
      icon: ClipboardList,
      show: organization.preferences.enablePurchaseOrders,
    },
    { href: "/reports", label: "Reports", icon: BarChart3, show: true },
    { href: "/export-backup", label: "Export & Backup", icon: DatabaseBackup, show: true },
    { href: "/activity-log", label: "Activity Log", icon: Activity, show: user.role === "admin" },
    { href: "/settings", label: "Settings", icon: Settings, show: user.role === "admin" },
  ].filter((item) => item.show);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults({
            vendors: data.vendors || [],
            bills: data.bills || [],
            payments: data.payments || [],
          });
          setSearchOpen(true);
        }
      } catch {
        // ignore transient search error
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.replace("/login");
  }

  const pageTitle =
    navItems.find((n) => pathname === n.href || pathname.startsWith(n.href + "/"))?.label ||
    "RCG Khata OS";

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      <div className="flex h-16 items-center gap-3 border-b border-slate-800 px-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white">
          <BookOpenCheck className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-bold tracking-tight text-white">RCG Khata OS</div>
          <div className="truncate text-[11px] text-slate-400">Purchasing &amp; Ledgers</div>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                active
                  ? "bg-blue-600 text-white shadow-xs"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-4 text-xs">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-slate-400">Storage Mode</span>
          <Badge variant={dataMode === "postgres" ? "success" : isDemoMode ? "warning" : "primary"} className="text-[10px]">
            {dataMode === "postgres" ? "POSTGRES • PERSISTENT" : isDemoMode ? "DEMO / LOCAL" : dataMode.toUpperCase()}
          </Badge>
        </div>
        <div className="rounded-lg bg-slate-800/80 p-2.5">
          <div className="truncate font-medium text-white">{user.name}</div>
          <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-400">
            <span className="capitalize">{user.role}</span>
            <span>PKR • KHI</span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block no-print">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden no-print">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64 max-w-[80vw]">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-4 rounded-md p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 no-print">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <h1 className="text-base font-semibold text-slate-900 sm:text-lg">{pageTitle}</h1>
            </div>
            {isDemoMode ? (
              <Badge variant="warning" className="hidden sm:inline-flex">
                DEMO DATA (LOCAL)
              </Badge>
            ) : null}
          </div>

          <div className="flex flex-1 items-center justify-end gap-3">
            {/* Global Search */}
            <div ref={searchBoxRef} className="relative w-full max-w-xs sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onFocus={() => {
                  if (searchQuery.trim().length >= 2) setSearchOpen(true);
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchQuery(val);
                  if (val.trim().length < 2) {
                    setSearchResults({ vendors: [], bills: [], payments: [] });
                    setSearchOpen(false);
                  }
                }}
                placeholder="Search vendor, bill #, voucher #..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              {searchOpen ? (
                <div className="absolute right-0 top-11 z-40 w-80 sm:w-96 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                  {searchResults.vendors.length === 0 &&
                  searchResults.bills.length === 0 &&
                  searchResults.payments.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-slate-500">
                      No matching vendors, bills, or payments found.
                    </div>
                  ) : (
                    <div className="max-h-80 space-y-2 overflow-y-auto text-xs">
                      {searchResults.vendors.length > 0 ? (
                        <div>
                          <div className="px-2 py-1 font-semibold uppercase tracking-wider text-slate-400">
                            Vendors
                          </div>
                          {searchResults.vendors.map((v) => (
                            <Link
                              key={v.id}
                              href={`/vendors/${v.id}`}
                              onClick={() => setSearchOpen(false)}
                              className="flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-slate-50"
                            >
                              <span className="font-medium text-slate-900">{v.name}</span>
                              <span className="tabular-nums text-slate-600">
                                {formatVendorBalance(v.currentBalancePaisa).shortLabel}
                              </span>
                            </Link>
                          ))}
                        </div>
                      ) : null}
                      {searchResults.bills.length > 0 ? (
                        <div>
                          <div className="px-2 py-1 font-semibold uppercase tracking-wider text-slate-400">
                            Purchase Bills
                          </div>
                          {searchResults.bills.map((b) => (
                            <Link
                              key={b.id}
                              href={`/purchases?billId=${b.id}`}
                              onClick={() => setSearchOpen(false)}
                              className="flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-slate-50"
                            >
                              <div>
                                <span className="font-medium text-slate-900">{b.internalRef}</span>
                                <span className="ml-1.5 text-slate-500">{b.vendorName}</span>
                              </div>
                              <span className="tabular-nums text-slate-700">
                                {formatPKRAbs(b.totalPaisa)}
                              </span>
                            </Link>
                          ))}
                        </div>
                      ) : null}
                      {searchResults.payments.length > 0 ? (
                        <div>
                          <div className="px-2 py-1 font-semibold uppercase tracking-wider text-slate-400">
                            Payments
                          </div>
                          {searchResults.payments.map((p) => (
                            <Link
                              key={p.id}
                              href={`/payments?paymentId=${p.id}`}
                              onClick={() => setSearchOpen(false)}
                              className="flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-slate-50"
                            >
                              <div>
                                <span className="font-medium text-slate-900">{p.voucherNumber}</span>
                                <span className="ml-1.5 text-slate-500">{p.vendorName}</span>
                              </div>
                              <span className="tabular-nums text-emerald-700">
                                {formatPKRAbs(p.amountPaisa)}
                              </span>
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            <div className="hidden items-center gap-2 border-l border-slate-200 pl-3 sm:flex">
              <div className="text-right">
                <div className="text-xs font-medium text-slate-900">{user.name}</div>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">
                  {user.role}
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={handleLogout} title="Sign Out">
                <LogOut className="h-4 w-4" />
                <span className="hidden md:inline">Sign Out</span>
              </Button>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleLogout}
              className="sm:hidden"
              title="Sign Out"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
