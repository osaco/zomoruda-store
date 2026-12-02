import "server-only";

export async function validUploadChallenge(token: FormDataEntryValue | null, hostname: string) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret && !process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) return true;
  if (!secret || typeof token !== "string" || !token || token.length > 2048) return false;
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST", body: new URLSearchParams({ secret, response: token }),
    signal: AbortSignal.timeout(5000), cache: "no-store",
  });
  if (!response.ok) throw new Error("Verification service unavailable");
  const result = await response.json();
  return result.success === true && result.action === "customer_upload" && result.hostname === hostname;
}
