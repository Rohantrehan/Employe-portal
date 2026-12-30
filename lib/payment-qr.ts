import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export const QR_BUCKET = "payment-qr";
const MAX = 2 * 1024 * 1024;
const TYPES: Record<string, "png" | "jpg" | "webp"> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export type QrResult = { ok: true; message?: string } | { ok: false; error: string };

/** Checks the real file bytes (PNG / JPG / WebP), so a renamed file can't slip through. */
async function checkImage(file: File): Promise<string | null> {
  if (!TYPES[file.type]) return "Use a PNG, JPG or WebP image of the QR code.";
  if (file.size === 0) return "The image is empty.";
  if (file.size > MAX) return "The image must be 2 MB or smaller.";
  const h = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const png = h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47;
  const jpg = h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff;
  const webp = h[0] === 0x52 && h[1] === 0x49 && h[2] === 0x46 && h[3] === 0x46 && h[8] === 0x57 && h[9] === 0x45 && h[10] === 0x42 && h[11] === 0x50;
  const ok = { "image/png": png, "image/jpeg": jpg, "image/webp": webp }[file.type];
  return ok ? null : "That file is not a real image.";
}

/** Uploads the QR image into the employee's folder. Never overwrites: every upload is a new file. */
export async function uploadQrImage(supabase: SupabaseClient, employeeId: string, file: unknown): Promise<{ path: string } | { error: string }> {
  if (!(file instanceof File)) return { error: "Choose an image of the QR code." };
  const bad = await checkImage(file);
  if (bad) return { error: bad };
  const path = `${employeeId}/${randomUUID()}.${TYPES[file.type]}`;
  const { error } = await supabase.storage.from(QR_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) return { error: "Could not upload the image. Please try again." };
  return { path };
}

export type QrInfo = {
  active: { id: string; url: string | null; since: string; byAdmin: boolean; selfApproved: boolean } | null;
  pending: { id: string; url: string | null; sentAt: string } | null;
  lastRejected: { note: string | null; at: string } | null;
};

/** Current, waiting and last-refused QR for one employee, with short-lived image links. */
export async function loadQr(supabase: SupabaseClient, employeeId: string, opts: { images: boolean }): Promise<QrInfo> {
  const { data } = await supabase
    .from("payment_qrs")
    .select("id, path, status, uploaded_by, reviewed_by, created_at, reviewed_at, review_note")
    .eq("employee_id", employeeId)
    .order("created_at", { ascending: false })
    .limit(20);
  const rows = data ?? [];
  const active = rows.find((r) => r.status === "active");
  const pending = rows.find((r) => r.status === "pending");
  const rejected = rows.find((r) => r.status === "rejected");
  const newest = rows.find((r) => r.status !== "withdrawn");

  const paths = opts.images ? [active?.path, pending?.path].filter((p): p is string => !!p) : [];
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await supabase.storage.from(QR_BUCKET).createSignedUrls(paths, 600);
    (signed ?? []).forEach((s) => s.path && s.signedUrl && urls.set(s.path, s.signedUrl));
  }
  return {
    active: active
      ? { id: active.id, url: urls.get(active.path) ?? null, since: active.reviewed_at ?? active.created_at, byAdmin: active.uploaded_by !== employeeId, selfApproved: active.uploaded_by === employeeId && active.reviewed_by === employeeId }
      : null,
    pending: pending ? { id: pending.id, url: urls.get(pending.path) ?? null, sentAt: pending.created_at } : null,
    // Only worth showing if nothing newer happened since.
    lastRejected: rejected && newest?.id === rejected.id ? { note: rejected.review_note, at: rejected.reviewed_at ?? rejected.created_at } : null,
  };
}

/** Messages written for people (P0001) are shown as they are; anything else gets a plain fallback. */
export function qrError(e: { code?: string; message: string }) {
  return e.code === "P0001" ? e.message : "Could not save the QR. Please try again.";
}
