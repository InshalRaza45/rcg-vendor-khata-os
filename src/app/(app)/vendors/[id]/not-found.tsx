import Link from "next/link";
import { UserX } from "lucide-react";

export default function VendorNotFound() {
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
      <UserX className="mx-auto mb-3 h-10 w-10 text-slate-400" />
      <h2 className="text-base font-bold text-slate-900">Vendor Account Not Found</h2>
      <p className="mt-1 text-xs text-slate-500">
        The requested vendor khata ID does not exist or belongs to another organization.
      </p>
      <Link
        href="/vendors"
        className="mt-4 inline-block rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
      >
        Return to Vendors Directory
      </Link>
    </div>
  );
}
