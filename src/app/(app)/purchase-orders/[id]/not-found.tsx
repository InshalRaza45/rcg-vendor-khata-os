import Link from "next/link";
import { ClipboardX } from "lucide-react";

export default function PurchaseOrderNotFound() {
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
      <ClipboardX className="mx-auto mb-3 h-10 w-10 text-slate-400" />
      <h2 className="text-base font-bold text-slate-900">Purchase Order Not Found</h2>
      <p className="mt-1 text-xs text-slate-500">
        The requested Purchase Order ID does not exist or belongs to another organization.
      </p>
      <Link
        href="/purchase-orders"
        className="mt-4 inline-block rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
      >
        Return to Purchase Orders
      </Link>
    </div>
  );
}
