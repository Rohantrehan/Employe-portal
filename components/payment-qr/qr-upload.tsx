"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ImageUp, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

type Result = { ok: true; message?: string } | { ok: false; error: string };

/** Pick a QR image, preview it, send it. Used on the employee profile and the admin employee page. */
export function QrUpload({ action, label, submitLabel }: { action: (fd: FormData) => Promise<Result>; label: string; submitLabel: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const pick = (f: File | null) => {
    setError(null);
    if (preview) URL.revokeObjectURL(preview);
    if (f && !["image/png", "image/jpeg", "image/webp"].includes(f.type)) {
      setFile(null);
      setPreview(null);
      return setError("Use a PNG, JPG or WebP image of the QR code.");
    }
    if (f && f.size > 2 * 1024 * 1024) {
      setFile(null);
      setPreview(null);
      return setError("The image must be 2 MB or smaller.");
    }
    setFile(f);
    setPreview(f ? URL.createObjectURL(f) : null);
  };

  const clear = () => {
    pick(null);
    if (input.current) input.current.value = "";
  };

  const send = () =>
    start(async () => {
      if (!file) return;
      const fd = new FormData();
      fd.set("qr", file);
      const res = await action(fd);
      if (!res.ok) return void setError(res.error);
      toast.success(res.message ?? "Saved");
      clear();
      router.refresh();
    });

  return (
    <div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
      {preview ? (
        <div className="flex flex-wrap items-end gap-4">
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="New QR preview" className="h-40 w-40 rounded-2xl border border-line bg-white object-contain p-2" />
            <button
              type="button"
              onClick={clear}
              aria-label="Remove this image"
              className="absolute -right-2 -top-2 grid h-7 w-7 cursor-pointer place-items-center rounded-full border border-line bg-white text-body shadow-sm hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <Button onClick={send} loading={pending}>
            {submitLabel}
          </Button>
        </div>
      ) : (
        <Button variant="secondary" onClick={() => input.current?.click()}>
          <ImageUp className="h-4 w-4" /> {label}
        </Button>
      )}
      {error && <p className="mt-2 text-sm font-medium text-brand">{error}</p>}
      <p className="mt-2 text-xs text-body">PNG, JPG or WebP, up to 2 MB. A clear screenshot of the QR from your UPI app works best.</p>
    </div>
  );
}
