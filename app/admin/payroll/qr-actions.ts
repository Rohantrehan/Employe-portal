"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { loadQr, qrError, type QrInfo, type QrResult } from "@/lib/payment-qr";

/** The QR to pay this employee with (and any new one waiting for approval). */
export async function getPaymentQr(employeeId: string): Promise<{ ok: true; qr: QrInfo } | { ok: false; error: string }> {
  const { supabase } = await requireRole("admin");
  if (!z.string().uuid().safeParse(employeeId).success) return { ok: false, error: "Employee not found." };
  return { ok: true, qr: await loadQr(supabase, employeeId, { images: true }) };
}

export async function reviewPaymentQr(id: string, approve: boolean, note: string): Promise<QrResult> {
  const { supabase } = await requireRole("admin");
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "QR not found." };
  const { error } = await supabase.rpc("review_payment_qr", { p_id: id, p_approve: approve, p_note: note.trim().slice(0, 300) || null });
  if (error) return { ok: false, error: qrError(error) };
  revalidatePath("/admin/payroll");
  revalidatePath("/admin/employees", "layout");
  return { ok: true, message: approve ? "New QR approved. It is now used for payment." : "QR refused. The old one stays in use." };
}
