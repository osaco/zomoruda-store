import "server-only";
import { env } from "@/lib/env";

const origin = new URL(env.NEXT_PUBLIC_SITE_URL);
const project = env.NEXT_PUBLIC_SUPABASE_URL ? new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname : "demo";
const tag = "catalog-" + origin.hostname + "-" + project;

export async function invalidatePublicCatalog() {
  const zone = process.env.CATALOG_CACHE_ZONE_ID;
  const token = process.env.CATALOG_CACHE_PURGE_TOKEN;
  if (!zone || !token) return;
  try {
    const result = await fetch("https://api.cloudflare.com/client/v4/zones/" + zone + "/purge_cache", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ tags: [tag] }), signal: AbortSignal.timeout(3000), cache: "no-store",
    });
    const payload = await result.json() as { success?: boolean };
    if (!result.ok || payload.success !== true) throw new Error("purge failed");
  } catch { console.warn("[catalog] Cache purge unavailable; cached data expires within 60 seconds"); }
}

// Cache only explicitly public reads. Order placement always uses the live repositories.
export async function publicCatalogRead<T>(key: string, read: () => Promise<T>): Promise<T> {
  const edge = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  if (!edge) return read();
  const url = new URL("/__catalog-cache/v2/" + project + "/" + encodeURIComponent(key), origin).href;
  try {
    const hit = await edge.match(url);
    if (hit) return await hit.json() as T;
  } catch { /* A cache failure falls back to the catalog. */ }
  const value = await read();
  try {
    await edge.put(url, Response.json(value, { headers: { "Cache-Control": "public, max-age=60", "Cache-Tag": tag } }));
  } catch { /* Keep serving the live result. */ }
  return value;
}
