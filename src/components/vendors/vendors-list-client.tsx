"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowUpDown, ChevronLeft, ChevronRight, RotateCcw, Search, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { VendorFormDialog } from "@/components/vendors/vendor-form-dialog";
import { formatDatePK, formatPKRAbs, formatVendorBalance } from "@/lib/format";
import type { Organization, VendorCategory, VendorSummary } from "@/types/domain";

interface VendorsListClientProps {
  initialVendors: VendorSummary[];
  initialTotal: number;
  categories: VendorCategory[];
  organization: Organization;
}

export function VendorsListClient({
  initialVendors,
  initialTotal,
  categories,
  organization,
}: VendorsListClientProps) {
  const [vendors, setVendors] = useState<VendorSummary[]>(initialVendors);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("all");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [balanceFilter, setBalanceFilter] = useState<"all" | "payable" | "advance" | "settled">("all");
  const [loading, setLoading] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const reqSeqRef = useRef(0);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  const fetchVendors = useCallback(
    async (opts?: {
      page?: number;
      search?: string;
      categoryId?: string;
      status?: string;
      balanceFilter?: string;
    }) => {
      const reqId = ++reqSeqRef.current;
      setLoading(true);
      try {
        const p = opts?.page ?? page;
        const qs = new URLSearchParams({
          page: String(p),
          pageSize: String(pageSize),
          search: opts?.search ?? search,
          categoryId: opts?.categoryId ?? categoryId,
          status: opts?.status ?? status,
          balanceFilter: opts?.balanceFilter ?? balanceFilter,
        });
        const res = await fetch(`/api/vendors?${qs.toString()}`);
        if (res.ok && reqId === reqSeqRef.current) {
          const d = await res.json();
          setVendors(d.items || []);
          setTotal(d.total || 0);
          setPage(d.page || 1);
        }
      } finally {
        if (reqId === reqSeqRef.current) setLoading(false);
      }
    },
    [page, search, categoryId, status, balanceFilter]
  );

  const hasActiveFilters =
    search.trim().length > 0 || categoryId !== "all" || status !== "all" || balanceFilter !== "all";

  function clearFilters() {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    setSearch("");
    setCategoryId("all");
    setStatus("all");
    setBalanceFilter("all");
    fetchVendors({ page: 1, search: "", categoryId: "all", status: "all", balanceFilter: "all" });
  }

  const columns = useMemo<ColumnDef<VendorSummary>[]>(
    () => [
      {
        accessorKey: "name",
        header: ({ column }) => (
          <button
            type="button"
            className="inline-flex items-center gap-1 font-semibold"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Vendor <ArrowUpDown className="h-3.5 w-3.5" />
          </button>
        ),
        cell: ({ row }) => {
          const v = row.original;
          return (
            <div>
              <Link
                href={`/vendors/${v.id}`}
                className="font-semibold text-blue-700 hover:underline"
              >
                {v.name}
              </Link>
              <div className="text-[11px] text-slate-500">
                {v.company || "—"} {v.phone ? `• ${v.phone}` : ""}
              </div>
            </div>
          );
        },
      },
      {
        id: "categories",
        header: "Categories",
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.categories.map((c) => (
              <Badge key={c.id} variant="default">
                {c.name}
              </Badge>
            ))}
          </div>
        ),
      },
      {
        accessorKey: "totalPurchasesPaisa",
        header: ({ column }) => (
          <button
            type="button"
            className="inline-flex items-center gap-1 font-semibold"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Purchases <ArrowUpDown className="h-3.5 w-3.5" />
          </button>
        ),
        cell: ({ row }) => (
          <span className="tabular-nums text-slate-700">
            {formatPKRAbs(row.original.totalPurchasesPaisa)}
          </span>
        ),
      },
      {
        accessorKey: "totalPaymentsPaisa",
        header: "Payments",
        cell: ({ row }) => (
          <span className="tabular-nums text-slate-700">
            {formatPKRAbs(row.original.totalPaymentsPaisa)}
          </span>
        ),
      },
      {
        accessorKey: "currentBalancePaisa",
        header: ({ column }) => (
          <button
            type="button"
            className="inline-flex items-center gap-1 font-semibold"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Khata Balance <ArrowUpDown className="h-3.5 w-3.5" />
          </button>
        ),
        cell: ({ row }) => {
          const bal = formatVendorBalance(row.original.currentBalancePaisa);
          return (
            <div className="text-right">
              <div
                className={`font-bold tabular-nums ${
                  bal.direction === "advance"
                    ? "text-emerald-700"
                    : bal.direction === "payable"
                    ? "text-slate-900"
                    : "text-slate-400"
                }`}
              >
                {bal.amountFormatted}
              </div>
              <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                {bal.badgeLabel}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "latestTransactionDate",
        header: "Last Activity",
        cell: ({ row }) => (
          <span className="text-xs text-slate-500">
            {formatDatePK(row.original.latestTransactionDate)}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <div className="flex items-center gap-1">
            <Badge variant={row.original.status === "active" ? "success" : "default"}>
              {row.original.status}
            </Badge>
            {row.original.isDemo ? <Badge variant="warning">DEMO</Badge> : null}
          </div>
        ),
      },
    ],
    []
  );

  const table = useReactTable({
    data: vendors,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      {/* Filter & Create Header */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search name, phone, company..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                const val = e.target.value;
                setSearch(val);
                if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
                searchTimerRef.current = setTimeout(() => {
                  fetchVendors({ page: 1, search: val });
                }, 180);
              }}
            />
          </div>
          <Select
            aria-label="Filter by category"
            className="w-40"
            value={categoryId}
            onChange={(e) => {
              const val = e.target.value;
              setCategoryId(val);
              fetchVendors({ page: 1, categoryId: val });
            }}
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by vendor status"
            className="w-32"
            value={status}
            onChange={(e) => {
              const val = e.target.value as "all" | "active" | "inactive";
              setStatus(val);
              fetchVendors({ page: 1, status: val });
            }}
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </Select>
          <Select
            aria-label="Filter by khata balance"
            className="w-40"
            value={balanceFilter}
            onChange={(e) => {
              const val = e.target.value as "all" | "payable" | "advance" | "settled";
              setBalanceFilter(val);
              fetchVendors({ page: 1, balanceFilter: val });
            }}
          >
            <option value="all">All Balances</option>
            <option value="payable">Outstanding Payable</option>
            <option value="advance">Vendor Advance</option>
            <option value="settled">Settled (Rs. 0)</option>
          </Select>
          {hasActiveFilters ? (
            <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
              <RotateCcw className="h-3.5 w-3.5" /> Clear
            </Button>
          ) : null}
        </div>

        <Button onClick={() => setCreateOpen(true)}>
          <UserPlus className="h-4 w-4" /> Add Vendor
        </Button>
      </div>

      {/* Vendors Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => (
                    <th key={header.id} className="px-4 py-3 font-semibold">
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-400">
                    Loading vendors...
                  </td>
                </tr>
              ) : table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-400">
                    No vendors match your filters.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/80">
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-middle">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <div>
            Showing {vendors.length} of {total} vendor(s)
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => fetchVendors({ page: page - 1 })}
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= totalPages}
              onClick={() => fetchVendors({ page: page + 1 })}
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <VendorFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        categories={categories}
        allowMultipleCategories={organization.preferences.allowMultipleCategoriesPerVendor}
        onSaved={() => fetchVendors({ page: 1 })}
      />
    </div>
  );
}
