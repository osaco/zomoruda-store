"use client";

import { useState } from "react";
import { CheckCircle2, ImagePlus, Loader2 } from "lucide-react";
import { TurnstileField } from "@/features/uploads/TurnstileField";

export function PhotoUploadField({
  label,
  kind,
  value,
  onChange,
}: {
  label: string;
  kind: "receipt" | "photo";
  value: string | null;
  onChange: (path: string | null) => void;
}) {
  const [state, setState] = useState<"idle" | "uploading" | "error">("idle");
  const [error, setError] = useState("");

  const sitekey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const [token, setToken] = useState("");
  const [verificationAttempt, setVerificationAttempt] = useState(0);
  return (
    <div className="space-y-1.5">
      {sitekey && <TurnstileField key={verificationAttempt} siteKey={sitekey} action="customer_upload" onToken={setToken} />}
      <span className="text-sm font-medium text-ink">{label}</span>
      <label className="flex cursor-pointer items-center gap-3 rounded-input border border-dashed border-primary/30 bg-primary-light/40 px-4 py-3 text-sm text-primary hover:bg-primary-light">
        {state === "uploading" ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : value ? (
          <CheckCircle2 className="h-5 w-5 text-success" />
        ) : (
          <ImagePlus className="h-5 w-5" />
        )}
        <span>{state === "uploading" ? "جاري الرفع..." : value ? "تم رفع الصورة — اضغطي للتغيير" : "اختاري صورة من الجهاز"}</span>
        <input
          disabled={state === "uploading" || Boolean(sitekey && !token)}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setState("uploading");
            try {
              const { uploadImage } = await import("@/features/uploads/client");
              onChange(await uploadImage(file, kind, token));
              setState("idle");
            } catch (err) {
              setError(err instanceof Error ? err.message : "تعذّر الرفع");
              setState("error");
            } finally {
              if (sitekey) { setToken(""); setVerificationAttempt((attempt) => attempt + 1); }
            }
          }}
        />
      </label>
      {state === "error" && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
