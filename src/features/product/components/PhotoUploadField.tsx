"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ImagePlus, Loader2 } from "lucide-react";

type UploadChallenge = {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
  reset(id: string): void;
};
declare global { interface Window { turnstile?: UploadChallenge } }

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
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<string | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState("");
  useEffect(() => {
    const api = window.turnstile;
    if (!ready || !sitekey || !api || !container.current) return;
    const id = api.render(container.current, {
      sitekey, action: "customer_upload", callback: setToken, "expired-callback": () => setToken(""),
      "error-callback": () => { setError("تعذّر التحقق من الرفع. أعيدي المحاولة."); setState("error"); setToken(""); },
    });
    widget.current = id;
    return () => { api.remove(id); widget.current = undefined; };
  }, [ready, sitekey]);
  return (
    <div className="space-y-1.5">
      {sitekey && <>
        <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" onReady={() => setReady(true)}
          onError={() => { setError("تعذّر تحميل التحقق. تأكدي من الاتصال وأعيدي فتح الصفحة."); setState("error"); }} />
        <div ref={container} />
      </>}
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
              if (widget.current !== undefined) { setToken(""); window.turnstile?.reset(widget.current); }
            }
          }}
        />
      </label>
      {state === "error" && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
