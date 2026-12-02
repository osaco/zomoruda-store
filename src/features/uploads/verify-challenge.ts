import "server-only";

export async function validUploadChallenge(token: FormDataEntryValue | null, hostname: string) {
  return validChallenge(token, hostname, "customer_upload", process.env.TURNSTILE_SECRET_KEY, process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
}

export async function validCheckoutChallenge(token: unknown, hostname: string) {
  return validChallenge(token, hostname, "checkout", process.env.CHECKOUT_TURNSTILE_SECRET_KEY, process.env.NEXT_PUBLIC_CHECKOUT_TURNSTILE_SITE_KEY);
}

async function validChallenge(token: unknown, hostname: string, action: string, secret?: string, siteKey?: string) {
  if (!secret && !siteKey) return true;
  if (!secret || typeof token !== "string" || !token || token.length > 2048) return false;
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST", body: new URLSearchParams({ secret, response: token }),
    signal: AbortSignal.timeout(5000), cache: "no-store",
  });
  if (!response.ok) throw new Error("Verification service unavailable");
  const result = await response.json();
  return result.success === true && result.action === action && result.hostname === hostname;
}
