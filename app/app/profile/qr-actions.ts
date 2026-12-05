"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { qrError, uploadQrImage, type QrResult } from "@/lib/payment-qr";

/** Employee sends a new payment QR. It waits for an admin; the current one stays in use until then. */
export async function submitMyQr(formData: FormData): Promise<QrResult> {
  const { supabase, profile } = await requireRole("employee");
  const up = await uploadQrImage(supabase, profile.id, formData.get("qr"));
  if ("error" in up) return { ok: false, error: up.error };
  const { error } = await supabase.rpc("submit_payment_qr", { p_path: up.path });
  if (error) return { ok: false, error: qrError(error) };
  revalidatePath("/app/profile");
  revalidatePath("/admin/payroll");
  return { ok: true, message: "Sent. An admin will check it, then it will be used for your salary." };
}
