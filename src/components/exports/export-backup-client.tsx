"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ArchiveRestore,
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  FileText,
  HardDriveDownload,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { formatDateTimePK } from "@/lib/format";
import type { BackupRecord, DataMode, Organization, SessionUser, VendorSummary } from "@/types/domain";

interface ExportBackupClientProps {
  user: SessionUser;
  organization: Organization;
  vendors: VendorSummary[];
  initialBackups: BackupRecord[];
  isDemoMode: boolean;
  dataMode: DataMode;
}

export function ExportBackupClient({
  user,
  organization,
  vendors,
  initialBackups,
  isDemoMode,
  dataMode,
}: ExportBackupClientProps) {
  const { toast } = useToast();
  const [vendorId, setVendorId] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [backups, setBackups] = useState<BackupRecord[]>(initialBackups);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [backupNote, setBackupNote] = useState("");

  const [restoreTarget, setRestoreTarget] = useState<BackupRecord | null>(null);
  const [restorePhrase, setRestorePhrase] = useState("");
  const [restoreReason, setRestoreReason] = useState("");
  const [restoring, setRestoring] = useState(false);

  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const canExport = user.role === "admin" || user.canExport;
  const isAdmin = user.role === "admin";

  function buildExportUrl(format: "xlsx" | "csv" | "pdf", scope: string) {
    const qs = new URLSearchParams({ format, scope });
    if (vendorId && vendorId !== "all") qs.set("vendorId", vendorId);
    if (dateFrom) qs.set("dateFrom", dateFrom);
    if (dateTo) qs.set("dateTo", dateTo);
    return `/api/exports?${qs.toString()}`;
  }

  async function refreshBackups() {
    if (!isAdmin) return;
    const res = await fetch("/api/backups");
    if (res.ok) {
      const d = await res.json();
      setBackups(d.backups || []);
    }
  }

  async function handleCreateBackup() {
    setCreatingBackup(true);
    try {
      const res = await fetch("/api/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: backupNote || undefined }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: "Backup failed", description: d.error });
        return;
      }
      toast({
        variant: "success",
        title: dataMode === "postgres" ? "Database Backup Snapshot Created" : "Local Backup Snapshot Created",
        description: `${d.backup.filePath} (${(d.backup.sizeBytes / 1024).toFixed(1)} KB)`,
      });
      setBackupNote("");
      await refreshBackups();
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleRestore(e: React.FormEvent) {
    e.preventDefault();
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      const res = await fetch("/api/backups/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          backupId: restoreTarget.id,
          confirmationPhrase: restorePhrase,
          reason: restoreReason,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: "Restore failed", description: d.error });
        setRestoring(false);
        return;
      }
      toast({
        variant: "success",
        title: "Backup Restored",
        description: "Database and attachments restored safely (pre-restore snapshot saved).",
      });
      setRestoreTarget(null);
      setRestorePhrase("");
      setRestoreReason("");
      await refreshBackups();
    } finally {
      setRestoring(false);
    }
  }

  async function handleResetDemo() {
    setResetting(true);
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      const d = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: "Reset failed", description: d.error });
        return;
      }
      toast({
        variant: "success",
        title: "Demo Data Reset",
        description: "Restored clean fictional RCG demo dataset.",
      });
      setResetDialogOpen(false);
      await refreshBackups();
    } finally {
      setResetting(false);
    }
  }

  const lastLocalSnapshot = backups.find((b) => !b.isSimulated && b.status === "success");
  const lastSimulatedCloud = backups.find((b) => b.isSimulated);

  return (
    <div className="space-y-6">
      {/* One-Click Export Center */}
      <Card className="border-t-4 border-t-blue-700">
        <CardHeader className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <FileSpreadsheet className="h-5 w-5 text-blue-700" />
              Export Center (Analysis &amp; Accounting Sharing)
            </CardTitle>
            <CardDescription>
              Export multi-sheet Excel workbooks, structured CSVs, and printable PDF reports. Note: Excel export is for analysis/sharing — use Backup &amp; Restore below for full database recovery.
            </CardDescription>
          </div>
          {canExport ? (
            <Button
              size="lg"
              onClick={() => window.open(buildExportUrl("xlsx", "all"), "_blank")}
            >
              <Download className="h-4 w-4" /> Export All Data (8-Sheet XLSX)
            </Button>
          ) : (
            <Badge variant="danger">Export disabled for your account by Admin</Badge>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
            <div>
              <Label>Filter by Vendor</Label>
              <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                <option value="all">All Vendors</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Date From</Label>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </div>
            <div>
              <Label>Date To</Label>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </div>
          </div>

          {canExport ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-xl border border-slate-200 p-4">
                <div className="text-sm font-semibold text-slate-900">Complete Multi-Sheet Workbook</div>
                <p className="mt-1 text-xs text-slate-500">
                  Sheets: Vendors, Opening Balances, Purchases, Purchase Items, Payments, Allocations, Ledger, Categories.
                </p>
                <Button
                  size="sm"
                  className="mt-3 w-full"
                  onClick={() => window.open(buildExportUrl("xlsx", "all"), "_blank")}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Download XLSX Workbook
                </Button>
              </div>

              <div className="rounded-xl border border-slate-200 p-4">
                <div className="text-sm font-semibold text-slate-900">Structured CSV Exports</div>
                <p className="mt-1 text-xs text-slate-500">
                  PKR formatted with export timestamp &amp; filters.
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(buildExportUrl("csv", "purchases"), "_blank")}
                  >
                    Purchases CSV
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(buildExportUrl("csv", "payments"), "_blank")}
                  >
                    Payments CSV
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(buildExportUrl("csv", "ledger"), "_blank")}
                  >
                    Ledger CSV
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(buildExportUrl("csv", "outstanding"), "_blank")}
                  >
                    Outstanding CSV
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(buildExportUrl("csv", "aging"), "_blank")}
                  >
                    Aging CSV
                  </Button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-4">
                <div className="text-sm font-semibold text-slate-900">Printable PDF Reports</div>
                <p className="mt-1 text-xs text-slate-500">
                  Human-readable vendor statements, registers, and outstanding/aging summaries.
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(buildExportUrl("pdf", "outstanding"), "_blank")}
                  >
                    <FileText className="h-3.5 w-3.5" /> Outstanding &amp; Aging PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(buildExportUrl("pdf", "purchases"), "_blank")}
                  >
                    <FileText className="h-3.5 w-3.5" /> Purchases PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(buildExportUrl("pdf", "payments"), "_blank")}
                  >
                    <FileText className="h-3.5 w-3.5" /> Payments PDF
                  </Button>
                  {vendorId !== "all" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => window.open(buildExportUrl("pdf", "statement"), "_blank")}
                    >
                      <FileText className="h-3.5 w-3.5" /> Selected Vendor Statement PDF
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Backup & Restore Center */}
      <Card className="border-t-4 border-t-slate-800">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <DatabaseBackup className="h-5 w-5 text-slate-800" />
                Database Backup &amp; Safe Restore (Admin Only)
              </CardTitle>
              <CardDescription>
                Preserves full SQLite/PostgreSQL relationships and uploaded private attachments.
              </CardDescription>
            </div>
            <Badge variant={isDemoMode ? "warning" : "primary"}>
              {dataMode === "local" ? "LOCAL SNAPSHOT + SIMULATED CLOUD" : "SUPABASE CLOUD"}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {!isAdmin ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <strong>Accountant Role Restriction:</strong> Backup creation, backup downloads,
                database restore, and Demo Data reset are restricted to Admin/Owner accounts.
              </div>
            </div>
          ) : (
            <>
              {/* Honest Demo vs Production Cloud Backup Banner */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Local Full Snapshot (Real ZIP Archive)
                    </span>
                    <Badge variant="success">REAL LOCAL FILE</Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {lastLocalSnapshot
                      ? `Last Snapshot: ${formatDateTimePK(lastLocalSnapshot.createdAt)} (${(
                          lastLocalSnapshot.sizeBytes / 1024
                        ).toFixed(1)} KB)`
                      : "No manual local snapshot taken yet."}
                  </p>
                  <div className="mt-3 flex gap-2">
                    <Input
                      placeholder="Optional snapshot note..."
                      className="h-8 text-xs"
                      value={backupNote}
                      onChange={(e) => setBackupNote(e.target.value)}
                    />
                    <Button
                      size="sm"
                      onClick={handleCreateBackup}
                      disabled={creatingBackup}
                    >
                      {creatingBackup ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <HardDriveDownload className="h-3.5 w-3.5" />
                      )}
                      Create Backup
                    </Button>
                  </div>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-950">
                      Backup Storage Policy ({organization.preferences.backupRetentionDays}d retention)
                    </span>
                    <Badge variant={dataMode === "postgres" ? "success" : "warning"}>
                      {dataMode === "postgres" ? "PERSISTENT POSTGRES" : "SIMULATED IN DEMO"}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-amber-900">
                    {dataMode === "postgres"
                      ? "Your data is stored persistently in PostgreSQL. Manual ZIP snapshots include all relational tables and private attachments."
                      : lastSimulatedCloud
                      ? `SIMULATED check at ${formatDateTimePK(
                          lastSimulatedCloud.createdAt
                        )}. In local demo mode, offsite cloud replication is SIMULATED — connect Supabase + PostgreSQL for persistent cloud storage.`
                      : "Offsite cloud backup is simulated in local demo mode."}
                  </p>
                  {isDemoMode && dataMode === "local" ? (
                    <div className="mt-3 flex justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-rose-300 text-rose-700 hover:bg-rose-50"
                        onClick={() => setResetDialogOpen(true)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Reset Demo Data
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Backup History Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Timestamp</th>
                      <th className="px-4 py-2.5 font-semibold">Type</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Details / Note</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Size</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {backups.map((b) => (
                      <tr key={b.id}>
                        <td className="px-4 py-2.5 text-slate-600">
                          {formatDateTimePK(b.createdAt)}
                        </td>
                        <td className="px-4 py-2.5">
                          {b.isSimulated ? (
                            <Badge variant="warning">SIMULATED CLOUD</Badge>
                          ) : (
                            <Badge variant="primary">LOCAL ZIP SNAPSHOT</Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={b.status === "success" ? "success" : "danger"}>
                            {b.status.toUpperCase()}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">
                          <div>{b.note || "—"}</div>
                          <div className="text-[10px] text-slate-400">By {b.createdByName}</div>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {b.sizeBytes > 0 ? `${(b.sizeBytes / 1024).toFixed(1)} KB` : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {!b.isSimulated && b.filePath ? (
                            <div className="flex justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  window.open(
                                    `/api/backups/${encodeURIComponent(b.id)}/download`,
                                    "_blank"
                                  )
                                }
                              >
                                <Download className="h-3 w-3" /> ZIP
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => setRestoreTarget(b)}
                              >
                                <ArchiveRestore className="h-3 w-3" /> Restore
                              </Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Simulated status</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Strong Restore Confirmation Modal */}
      <Dialog
        open={Boolean(restoreTarget)}
        onOpenChange={(o) => {
          if (!o) {
            setRestoreTarget(null);
            setRestorePhrase("");
            setRestoreReason("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-700">
              <AlertTriangle className="h-5 w-5" /> Confirm Database Restore
            </DialogTitle>
            <DialogDescription>
              Restoring replaces live database records with snapshot{" "}
              <strong>{restoreTarget?.filePath}</strong>. An automatic pre-restore safety snapshot
              will be created first.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleRestore} className="space-y-3">
            <div>
              <Label>Type &quot;RESTORE RCG DATA&quot; exactly *</Label>
              <Input
                required
                placeholder="RESTORE RCG DATA"
                value={restorePhrase}
                onChange={(e) => setRestorePhrase(e.target.value)}
              />
            </div>
            <div>
              <Label>Reason for Restore (Logged in Audit History) *</Label>
              <Input
                required
                minLength={5}
                placeholder="e.g. Recovering from accidental test entries"
                value={restoreReason}
                onChange={(e) => setRestoreReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setRestoreTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={restoring || restorePhrase !== "RESTORE RCG DATA"}
              >
                {restoring ? "Restoring..." : "Restore Snapshot Now"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Demo Data Confirmation */}
      <Dialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-amber-600" /> Reset Demo Data
            </DialogTitle>
            <DialogDescription>
              This replaces all current local database records with the original fictional RCG demo
              vendors, bills, and payments.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setResetDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleResetDemo} disabled={resetting}>
              {resetting ? "Resetting..." : "Confirm Reset Demo Data"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
