"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck, Check, QrCode, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/misc";
import { formatDate, formatINR } from "@/lib/format";
import type { QrInfo } from "@/lib/payment-qr";
import { setPaid } from "./actions";
import { getPaymentQr, reviewPaymentQr } from "./qr-actions";
import type { PayrollRow } from "./payroll-sheet";

/** Payroll only: the employee's payment QR, to scan and pay their salary. New QRs sent by the employee are approved here. */
export function QrModal({ row, monthName, today, onClose, onMarkPaid }: { row: PayrollRow; monthName: string; today: string; onClose: () => void; onMarkPaid: () => void }) {
  const router = useRouter();
  const [qr, setQr] = useState<QrInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();

  const load = () =>
    getPaymentQr(row.employeeId).then((res) => {
      if (res.ok) setQr(res.qr);
      else setError(res.error);
    });
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.employeeId]);

  const review = (approve: boolean) =>
    start(async () => {
      if (!qr?.pending) return;
      const res = await reviewPaymentQr(qr.pending.id, approve, note);
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message ?? "Done");
      setNote("");
      await load();
      router.refresh();
    });

  const canMarkPaid = row.status === "published" && row.paymentStatus !== "paid";
  const [paying, startPay] = useTransition();

  // One click after scanning: marks it paid today, then closes.
  const paymentDone = () =>
    startPay(async () => {
      const res = await setPaid(row.payslipId!, true, today, "");
      if (!res.ok) return void toast.error(res.error ?? "Could not mark as paid");
      toast.success(`${row.name} marked as paid · ${formatINR(row.net ?? 0)}`);
      onClose();
      router.refresh();
    });
  const amount = row.net ?? null;

  return (
    <Modal
      open
      size={qr?.pending ? "lg" : "md"}
      onClose={() => !pending && !paying && onClose()}
      title={`Pay ${row.name}`}
      description={`${row.empCode} · ${monthName}`}
      footer={
        <>
          <Link href={`/admin/employees/${row.employeeId}`} className="btn-secondary h-10">
            Open profile
          </Link>
          {canMarkPaid && (
            <Button variant="secondary" onClick={onMarkPaid} disabled={pending || paying}>
              Other date / add reference
            </Button>
          )}
        </>
      }
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-app px-4 py-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-body">Net pay</p>
          <p className="text-2xl font-extrabold tabular-nums text-ink">{amount == null ? "Not saved yet" : formatINR(amount)}</p>
        </div>
        {row.paymentStatus === "paid" ? (
          <Badge tone="success" dot>Paid{row.paidOn ? ` ${formatDate(row.paidOn)}` : ""}</Badge>
        ) : canMarkPaid ? (
          <Button onClick={paymentDone} loading={paying} disabled={pending} className="!bg-success hover:!bg-success/90 hover:!shadow-none">
            <BadgeCheck className="h-4 w-4" /> Payment done
          </Button>
        ) : row.status === "draft" ? (
          <span className="text-right">
            <Badge tone="warning" dot>Draft</Badge>
            <span className="mt-1 block text-xs text-body">Publish the payslip to mark it paid</span>
          </span>
        ) : null}
      </div>

      {error && <p className="rounded-2xl bg-tint-2 px-4 py-3 text-sm font-medium text-brand">{error}</p>}
      {!qr && !error && <Skeleton className="mx-auto h-64 w-64 rounded-2xl" />}

      {qr && (
        <div className={qr.pending ? "grid gap-6 sm:grid-cols-2" : ""}>
          <div className="text-center">
            {qr.pending && <p className="mb-2 text-sm font-bold text-ink">In use now</p>}
            {qr.active?.url ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qr.active.url} alt={`Payment QR for ${row.name}`} className="mx-auto aspect-square w-full max-w-[280px] rounded-2xl border border-line bg-white object-contain p-2" />
                <p className="mt-2 text-xs text-body">Scan with any UPI app · on file since {formatDate(qr.active.since)}</p>
                {qr.active.selfApproved && (
                  <p className="mt-2">
                    <Badge tone="warning">Self-approved by HR</Badge>
                  </p>
                )}
              </>
            ) : (
              <div className="mx-auto grid aspect-square w-full max-w-[280px] place-items-center rounded-2xl border border-dashed border-line px-6 text-sm text-body">
                <div>
                  <QrCode className="mx-auto mb-2 h-8 w-8" />
                  No payment QR yet. Upload one from their profile, or ask them to add it on theirs.
                </div>
              </div>
            )}
          </div>

          {qr.pending && (
            <div className="text-center">
              <p className="mb-2 text-sm font-bold text-warning">New QR waiting for approval</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {qr.pending.url && <img src={qr.pending.url} alt={`New QR sent by ${row.name}`} className="mx-auto aspect-square w-full max-w-[280px] rounded-2xl border-2 border-dashed border-warning bg-white object-contain p-2" />}
              <p className="mt-2 text-xs text-body">Sent by {row.name.split(" ")[0]} on {formatDate(qr.pending.sentAt)}</p>
              <div className="mt-3 space-y-2 text-left">
                <Input label="Note (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. QR is blurry" />
                <div className="flex gap-2">
                  <Button variant="secondary" className="flex-1" onClick={() => review(false)} loading={pending}>
                    <X className="h-4 w-4" /> Refuse
                  </Button>
                  <Button className="flex-1" onClick={() => review(true)} loading={pending}>
                    <Check className="h-4 w-4" /> Approve
                  </Button>
                </div>
                <p className="text-xs text-body">Approving makes it the QR used for payment. The old one is kept in the records.</p>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
