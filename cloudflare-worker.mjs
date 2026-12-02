import app from "./.open-next/worker.js";

// Only the shared homepage document is eligible. The cart renders client-side.
// Keep account, order, API, query-string and RSC requests on the normal path.
async function publicHomepage(request, env, ctx, url) {
  const version = env.CF_VERSION_METADATA?.id;
  const edge = globalThis.caches?.default;
  const headers = request.headers;
  if (!version || !edge || !env.NEXT_PUBLIC_SITE_URL || !env.NEXT_PUBLIC_SUPABASE_URL ||
      request.method !== "GET" || url.pathname !== "/" || url.search ||
      url.origin !== new URL(env.NEXT_PUBLIC_SITE_URL).origin ||
      !headers.get("accept")?.includes("text/html") ||
      ["cookie", "authorization", "range", "rsc", "next-action", "next-url", "next-router-state-tree",
        "next-router-prefetch", "next-router-segment-prefetch"].some(name => headers.has(name))) {
    return app.fetch(request, env, ctx);
  }

  const project = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname;
  const key = new URL("/__catalog-cache/document/" + project + "/" + version, url.origin).href;
  const hit = await edge.match(key).catch(() => undefined);
  if (hit) {
    const response = new Response(hit.body, hit);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Store-Document-Cache", "hit");
    return response;
  }
  const live = await app.fetch(request, env, ctx);
  if (live.status === 200 && live.headers.get("Content-Type")?.startsWith("text/html") && !live.headers.has("Set-Cookie")) {
    const cached = new Response(live.clone().body, live);
    cached.headers.set("Cache-Control", "public, max-age=30");
    cached.headers.set("Cache-Tag", "catalog-" + url.hostname + "-" + project);
    ctx.waitUntil(edge.put(key, cached).catch(() => {}));
  }
  return live;
}

const worker = {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && ["/launch", "/launch.html"].includes(url.pathname)) {
      return Response.redirect(new URL("/", url), 302);
    }
    return publicHomepage(request, env, ctx, url);
  },
  async scheduled(_event, env, ctx) {
    if (!env.CRON_SECRET) throw new Error("CRON_SECRET is required for order maintenance");
    const request = new Request(new URL("/api/cron/keepalive", env.NEXT_PUBLIC_SITE_URL), {
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
    });
    const response = await app.fetch(request, env, ctx);
    if (!response.ok) throw new Error(`Order maintenance failed (HTTP ${response.status})`);
  },
};

export default worker;
