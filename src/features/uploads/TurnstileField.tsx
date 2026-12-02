"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

type Turnstile = {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
};

declare global { interface Window { turnstile?: Turnstile } }

export function TurnstileField({ siteKey, action, onToken }: {
  siteKey: string;
  action: "customer_upload" | "checkout";
  onToken: (token: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const api = window.turnstile;
    if (!ready || !api || !container.current) return;
    const id = api.render(container.current, {
      sitekey: siteKey,
      action,
      size: "flexible",
      callback: (token: string) => { setError(false); onToken(token); },
      "expired-callback": () => onToken(""),
      "error-callback": () => { setError(true); onToken(""); },
    });
    return () => { api.remove(id); onToken(""); };
  }, [ready, siteKey, action, onToken]);

  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onLoad={() => setReady(true)} onReady={() => setReady(true)} onError={() => setError(true)} />
      <div ref={container} />
      {error && <p role="status" className="text-xs text-danger">تعذّر التحقق. تأكدي من الاتصال وحاولي مجدداً.</p>}
    </>
  );
}
