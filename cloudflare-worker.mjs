import app from "./.open-next/worker.js";

import { publicHomepage } from "./cloudflare-home-cache.mjs";

const worker = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const staging = env.ZOMORUDA_STAGING === "1";
    if (staging && ["/robots.txt", "/sitemap.xml"].includes(url.pathname)) {
      const robots = url.pathname === "/robots.txt";
      return new Response(robots ? "User-agent: *\nDisallow: /\n" : null, {
        status: robots ? 200 : 404,
        headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex, nofollow" },
      });
    }
    if (request.method === "GET" && ["/launch", "/launch.html"].includes(url.pathname)) {
      return Response.redirect(new URL("/", url), 302);
    }
    const privateRoute = /^\/(?:admin|order|track|checkout|cart|api)(?:\/|$)/.test(url.pathname);
    const live = await (privateRoute ? app.fetch(request, env, ctx) : publicHomepage(request, env, ctx, url, app.fetch.bind(app)));
    if (!privateRoute && !staging) return live;
    const response = new Response(live.body, live);
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    if (privateRoute) {
      response.headers.set("Cache-Control", "private, no-store");
      response.headers.set("Referrer-Policy", "no-referrer");
    }
    return response;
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
