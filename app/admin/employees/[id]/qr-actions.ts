"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { qrError, uploadQrImage, type QrResult } from "@/lib/payment-qr";

/** Admin uploads an employee's payment QR. It is used straight away; the old one is kept as history. */
export async function adminSetQr(employeeId: string, formData: FormData): Promise<QrResult> {
  const { supabase } = await requireRole("admin");
  if (!z.string().uuid().safeParse(employeeId).success) return { ok: false, error: "Employee not found." };
  const up = await uploadQrImage(supabase, employeeId, formData.get("qr"));
  if ("error" in up) return { ok: false, error: up.error };
  const { error } = await supabase.rpc("admin_set_payment_qr", { p_employee: employeeId, p_path: up.path });
  if (error) return { ok: false, error: qrError(error) };
  revalidatePath(`/admin/employees/${employeeId}`);
  revalidatePath("/admin/payroll");
  return { ok: true, message: "Payment QR saved" };
}
