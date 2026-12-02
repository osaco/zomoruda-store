import app from "./.open-next/worker.js";

import { publicHomepage } from "./cloudflare-home-cache.mjs";

const worker = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && ["/launch", "/launch.html"].includes(url.pathname)) {
      return Response.redirect(new URL("/", url), 302);
    }
    if (/^\/(?:admin|order|track|checkout|api)(?:\/|$)/.test(url.pathname)) {
      const live = await app.fetch(request, env, ctx);
      const response = new Response(live.body, live);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    return publicHomepage(request, env, ctx, url, app.fetch.bind(app));
  },
  async scheduled(event, env, ctx) {
    if (!env.CRON_SECRET) throw new Error("CRON_SECRET is required for order maintenance");
    const url = new URL("/api/cron/keepalive", env.NEXT_PUBLIC_SITE_URL);
    if (new Date(event.scheduledTime).getUTCHours() !== 18) url.searchParams.set("holdsOnly","1");
    const request = new Request(url, {
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
    });
    const response = await app.fetch(request, env, ctx);
    if (!response.ok) throw new Error(`Order maintenance failed (HTTP ${response.status})`);
  },
};

export default worker;
