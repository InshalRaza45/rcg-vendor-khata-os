"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { formatDateTimePK } from "@/lib/format";
import type { AuditLogEntry } from "@/types/domain";

interface ActivityLogClientProps {
  initialLogs: AuditLogEntry[];
  initialTotal: number;
}

export function ActivityLogClient({ initialLogs, initialTotal }: ActivityLogClientProps) {
  const [logs, setLogs] = useState<AuditLogEntry[]>(initialLogs);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(1);
  const pageSize = 40;

  const [search, setSearch] = useState("");
  const [action, setAction] = useState("all");
  const [entityType, setEntityType] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [loading, setLoading] = useState(false);
  const reqSeqRef = useRef(0);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  const fetchLogs = useCallback(
    async (opts?: {
      page?: number;
      search?: string;
      action?: string;
      entityType?: string;
      dateFrom?: string;
      dateTo?: string;
    }) => {
      const reqId = ++reqSeqRef.current;
      setLoading(true);
      try {
        const p = opts?.page ?? page;
        const qs = new URLSearchParams({
          page: String(p),
          pageSize: String(pageSize),
          search: opts?.search ?? search,
          action: opts?.action ?? action,
          entityType: opts?.entityType ?? entityType,
        });
        const df = opts?.dateFrom ?? dateFrom;
        const dt = opts?.dateTo ?? dateTo;
        if (df) qs.set("dateFrom", df);
        if (dt) qs.set("dateTo", dt);
        const res = await fetch(`/api/audit-logs?${qs.toString()}`);
        if (res.ok && reqId === reqSeqRef.current) {
          const d = await res.json();
          setLogs(d.items || []);
          setTotal(d.total || 0);
          setPage(d.page || 1);
        }
      } finally {
        if (reqId === reqSeqRef.current) setLoading(false);
      }
    },
    [page, search, action, entityType, dateFrom, dateTo]
  );

  const hasActiveFilters =
    search.trim().length > 0 || action !== "all" || entityType !== "all" || Boolean(dateFrom) || Boolean(dateTo);

  function clearFilters() {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    setSearch("");
    setAction("all");
    setEntityType("all");
    setDateFrom("");
    setDateTo("");
    fetchLogs({ page: 1, search: "", action: "all", entityType: "all", dateFrom: "", dateTo: "" });
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search actor, reason, action..."
            className="pl-9"
            value={search}
            onChange={(e) => {
              const val = e.target.value;
              setSearch(val);
              if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
              searchTimerRef.current = setTimeout(() => {
                fetchLogs({ page: 1, search: val });
              }, 180);
            }}
          />
        </div>
        <Select
          aria-label="Filter by audit action"
          className="w-44"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            fetchLogs({ page: 1, action: e.target.value });
          }}
        >
          <option value="all">All Actions</option>
          <option value="create">Create</option>
          <option value="update">Update</option>
          <option value="receive_goods">Goods Receipt</option>
          <option value="cancel">Cancel PO</option>
          <option value="void">Void / Reversal</option>
          <option value="export">Export</option>
          <option value="backup">Backup</option>
          <option value="restore">Restore</option>
          <option value="permission_change">Permission Change</option>
          <option value="settings_update">Settings Update</option>
          <option value="login">Login</option>
          <option value="demo_reset">Demo Reset</option>
        </Select>
        <Select
          aria-label="Filter by entity type"
          className="w-44"
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            fetchLogs({ page: 1, entityType: e.target.value });
          }}
        >
          <option value="all">All Entities</option>
          <option value="vendor">Vendor</option>
          <option value="opening_balance">Opening Balance</option>
          <option value="purchase_order">Purchase Order</option>
          <option value="purchase_bill">Purchase Bill</option>
          <option value="payment">Payment</option>
          <option value="payment_allocation">Payment Allocation</option>
          <option value="user">User / Role</option>
          <option value="backup_record">Backup / Restore</option>
          <option value="organization">Organization</option>
        </Select>
        <Input
          aria-label="Audit date from"
          type="date"
          className="w-34 text-xs"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            fetchLogs({ page: 1, dateFrom: e.target.value });
          }}
        />
        <Input
          aria-label="Audit date to"
          type="date"
          className="w-34 text-xs"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            fetchLogs({ page: 1, dateTo: e.target.value });
          }}
        />
        {hasActiveFilters ? (
          <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
            <RotateCcw className="h-3.5 w-3.5" /> Clear
          </Button>
        ) : null}
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
              <tr>
                <th className="px-4 py-3 font-semibold">Timestamp (PKT)</th>
                <th className="px-4 py-3 font-semibold">Actor</th>
                <th className="px-4 py-3 font-semibold">Action</th>
                <th className="px-4 py-3 font-semibold">Entity</th>
                <th className="px-4 py-3 font-semibold">Reason &amp; Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    Loading audit logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No audit records found.
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                      {formatDateTimePK(l.timestamp)}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{l.actorName}</div>
                      <div className="text-[10px] uppercase text-slate-400">{l.actorRole}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        variant={
                          l.action === "void" || l.action === "restore"
                            ? "danger"
                            : l.action === "export" || l.action === "backup"
                            ? "primary"
                            : "default"
                        }
                      >
                        {l.action}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700">
                      {l.entityType}
                      {l.entityId ? ` (${l.entityId.slice(0, 8)}...)` : ""}
                    </td>
                    <td className="max-w-md px-4 py-2.5 text-slate-700">
                      <div>{l.reason || "—"}</div>
                      {l.afterJson ? (
                        <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                          {l.afterJson}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <div>
            Showing {logs.length} of {total} audit event(s)
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => fetchLogs({ page: page - 1 })}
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
              onClick={() => fetchLogs({ page: page + 1 })}
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
