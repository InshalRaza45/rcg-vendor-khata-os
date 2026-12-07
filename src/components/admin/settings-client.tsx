"use client";

import React, { useState } from "react";
import { Loader2, Plus, Save, ShieldCheck, Tag, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type {
  Organization,
  OrganizationPreferences,
  SessionUser,
  UserProfile,
  UserRole,
  VendorCategory,
} from "@/types/domain";

interface SettingsClientProps {
  currentUser: SessionUser;
  initialOrganization: Organization;
  initialUsers: UserProfile[];
  initialCategories: VendorCategory[];
}

export function SettingsClient({
  currentUser,
  initialOrganization,
  initialUsers,
  initialCategories,
}: SettingsClientProps) {
  const { toast } = useToast();
  const [prefs, setPrefs] = useState<OrganizationPreferences>(initialOrganization.preferences);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const [users, setUsers] = useState<UserProfile[]>(initialUsers);
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserRole, setNewUserRole] = useState<UserRole>("accountant");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserCanExport, setNewUserCanExport] = useState(true);
  const [creatingUser, setCreatingUser] = useState(false);

  const [categories, setCategories] = useState<VendorCategory[]>(initialCategories);
  const [newCatName, setNewCatName] = useState("");
  const [creatingCat, setCreatingCat] = useState(false);

  async function savePreferences(e: React.FormEvent) {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
      const d = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: "Failed to save settings", description: d.error });
        return;
      }
      setPrefs(d.organization.preferences);
      toast({
        variant: "success",
        title: "Organization Preferences Saved",
        description: "Accountant-configurable settings updated and logged.",
      });
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newUserName,
          email: newUserEmail,
          role: newUserRole,
          canExport: newUserCanExport,
          password: newUserPassword,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: "Failed to create user", description: d.error });
        return;
      }
      setUsers((prev) => [...prev, d.user]);
      setNewUserName("");
      setNewUserEmail("");
      setNewUserPassword("");
      toast({ variant: "success", title: "User created", description: d.user.email });
    } finally {
      setCreatingUser(false);
    }
  }

  async function updateUserField(
    userId: string,
    patch: { role?: UserRole; active?: boolean; canExport?: boolean; reason: string }
  ) {
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const d = await res.json();
    if (!res.ok) {
      toast({ variant: "error", title: "Permission update failed", description: d.error });
      return;
    }
    setUsers((prev) => prev.map((u) => (u.id === userId ? d.user : u)));
    toast({ variant: "success", title: "User permissions updated" });
  }

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setCreatingCat(true);
    try {
      const res = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newCatName }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: "Category failed", description: d.error });
        return;
      }
      setCategories((prev) => [...prev, d.category]);
      setNewCatName("");
      toast({ variant: "success", title: `Added category "${d.category.name}"` });
    } finally {
      setCreatingCat(false);
    }
  }

  async function toggleCategory(cat: VendorCategory) {
    const res = await fetch(`/api/categories/${encodeURIComponent(cat.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !cat.active }),
    });
    const d = await res.json();
    if (!res.ok) {
      toast({ variant: "error", title: "Failed", description: d.error });
      return;
    }
    setCategories((prev) => prev.map((c) => (c.id === cat.id ? d.category : c)));
  }

  return (
    <div className="space-y-6">
      {/* 1. Configurable Accounting Preferences (Section 15) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-blue-700" />
            RCG Organization &amp; Accountant-Configurable Preferences
          </CardTitle>
          <CardDescription>
            Customize terminology, category rules, bill fields, PO depth, aging thresholds and receipt headers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={savePreferences} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <Label>Ledger Debit Column Label</Label>
                <Input
                  value={prefs.debitLabel}
                  onChange={(e) => setPrefs({ ...prefs, debitLabel: e.target.value })}
                />
              </div>
              <div>
                <Label>Ledger Credit Column Label</Label>
                <Input
                  value={prefs.creditLabel}
                  onChange={(e) => setPrefs({ ...prefs, creditLabel: e.target.value })}
                />
              </div>
              <div>
                <Label>Payment Voucher Header Note</Label>
                <Input
                  value={prefs.receiptHeaderNote}
                  onChange={(e) => setPrefs({ ...prefs, receiptHeaderNote: e.target.value })}
                />
              </div>
              <div>
                <Label>Aging Bucket 1 (Days)</Label>
                <Input
                  type="number"
                  min={1}
                  value={prefs.agingThresholds[0]}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      agingThresholds: [
                        Number(e.target.value),
                        prefs.agingThresholds[1],
                        prefs.agingThresholds[2],
                      ],
                    })
                  }
                />
              </div>
              <div>
                <Label>Aging Bucket 2 (Days)</Label>
                <Input
                  type="number"
                  min={2}
                  value={prefs.agingThresholds[1]}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      agingThresholds: [
                        prefs.agingThresholds[0],
                        Number(e.target.value),
                        prefs.agingThresholds[2],
                      ],
                    })
                  }
                />
              </div>
              <div>
                <Label>Aging Bucket 3 (Days)</Label>
                <Input
                  type="number"
                  min={3}
                  value={prefs.agingThresholds[2]}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      agingThresholds: [
                        prefs.agingThresholds[0],
                        prefs.agingThresholds[1],
                        Number(e.target.value),
                      ],
                    })
                  }
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.allowMultipleCategoriesPerVendor}
                  onChange={(e) =>
                    setPrefs({ ...prefs, allowMultipleCategoriesPerVendor: e.target.checked })
                  }
                  className="h-4 w-4 rounded"
                />
                Allow multiple categories per vendor
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.requireVendorBillNumber}
                  onChange={(e) =>
                    setPrefs({ ...prefs, requireVendorBillNumber: e.target.checked })
                  }
                  className="h-4 w-4 rounded"
                />
                Require supplier bill number on purchase entry
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.enablePurchaseOrders}
                  onChange={(e) =>
                    setPrefs({ ...prefs, enablePurchaseOrders: e.target.checked })
                  }
                  className="h-4 w-4 rounded"
                />
                Enable optional Purchase Orders module in sidebar
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefs.autoAllocateOldestFirst}
                  onChange={(e) =>
                    setPrefs({ ...prefs, autoAllocateOldestFirst: e.target.checked })
                  }
                  className="h-4 w-4 rounded"
                />
                Default to oldest-first bill allocation helper
              </label>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={savingPrefs}>
                {savingPrefs ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Save Organization Preferences
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 2. Categories Management */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Tag className="h-5 w-5 text-slate-700" />
            Purchasing Categories
          </CardTitle>
          <CardDescription>
            Configure material categories used across vendor profiles, bills, and analytics.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleAddCategory} className="flex max-w-md gap-2">
            <Input
              placeholder="New category name (e.g. Zippers)"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
            />
            <Button type="submit" variant="secondary" disabled={creatingCat}>
              <Plus className="h-4 w-4" /> Add
            </Button>
          </form>

          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <div
                key={c.id}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <span className={c.active ? "font-semibold text-slate-900" : "text-slate-400 line-through"}>
                  {c.name}
                </span>
                <button
                  type="button"
                  onClick={() => toggleCategory(c)}
                  className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                    c.active
                      ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {c.active ? "Active" : "Disabled"}
                </button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 3. Users & Role Permissions */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-slate-700" />
            Users &amp; Role Permissions
          </CardTitle>
          <CardDescription>
            Manage Admin/Owner and Accountant accounts. Accountants cannot manage users, restore backups, or change security settings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Name</th>
                  <th className="px-4 py-2.5 font-semibold">Email</th>
                  <th className="px-4 py-2.5 font-semibold">Role</th>
                  <th className="px-4 py-2.5 font-semibold">Export Permission</th>
                  <th className="px-4 py-2.5 font-semibold">Account Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  return (
                    <tr key={u.id}>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        {u.name} {isSelf ? <Badge variant="primary">You</Badge> : null}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{u.email}</td>
                      <td className="px-4 py-2.5">
                        <Select
                          className="h-8 w-32 text-xs"
                          disabled={isSelf}
                          value={u.role}
                          onChange={(e) =>
                            updateUserField(u.id, {
                              role: e.target.value as UserRole,
                              reason: `Changed role for ${u.email} to ${e.target.value}`,
                            })
                          }
                        >
                          <option value="admin">Admin</option>
                          <option value="accountant">Accountant</option>
                        </Select>
                      </td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          disabled={u.role === "admin"}
                          onClick={() =>
                            updateUserField(u.id, {
                              canExport: !u.canExport,
                              reason: `${!u.canExport ? "Enabled" : "Disabled"} export for ${u.email}`,
                            })
                          }
                          className={`rounded px-2.5 py-1 text-[11px] font-semibold ${
                            u.role === "admin" || u.canExport
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {u.role === "admin"
                            ? "Always Allowed"
                            : u.canExport
                            ? "Enabled"
                            : "Disabled"}
                        </button>
                      </td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() =>
                            updateUserField(u.id, {
                              active: !u.active,
                              reason: `${!u.active ? "Activated" : "Deactivated"} ${u.email}`,
                            })
                          }
                          className={`rounded px-2.5 py-1 text-[11px] font-semibold ${
                            u.active
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-rose-50 text-rose-700"
                          }`}
                        >
                          {u.active ? "Active" : "Inactive"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleCreateUser}
            className="grid grid-cols-1 items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-5"
          >
            <div>
              <Label>Full Name *</Label>
              <Input
                required
                placeholder="e.g. Bilal Ahmed"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
              />
            </div>
            <div>
              <Label>Email *</Label>
              <Input
                type="email"
                required
                placeholder="bilal@rcg-demo.local"
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
              />
            </div>
            <div>
              <Label>Role</Label>
              <Select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
              >
                <option value="accountant">Accountant</option>
                <option value="admin">Admin</option>
              </Select>
            </div>
            <div>
              <Label>Temporary Password (min 8 chars) *</Label>
              <Input
                type="password"
                required
                minLength={8}
                placeholder="••••••••"
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={newUserCanExport}
                  onChange={(e) => setNewUserCanExport(e.target.checked)}
                />
                Allow Export
              </label>
              <Button type="submit" disabled={creatingUser}>
                <Plus className="h-4 w-4" /> Add User
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
