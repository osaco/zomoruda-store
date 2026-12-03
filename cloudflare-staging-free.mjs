import { timingSafeEqual } from "node:crypto";
import worker from "./cloudflare-worker.mjs";

const stagingWorker = {
  ...worker,
  async fetch(request, env, ctx) {
    const credential = Buffer.from(request.headers.get("Authorization") ?? "");
    const expected = env.STAGING_BASIC_AUTH && Buffer.from(`Basic ${Buffer.from(env.STAGING_BASIC_AUTH).toString("base64")}`);
    if (!expected || credential.length !== expected.length || !timingSafeEqual(credential, expected)) {
      return new Response("Staging authentication required", { status: 401, headers: {
        "WWW-Authenticate": 'Basic realm="Zomoruda staging", charset="UTF-8"',
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
      } });
    }

    const clean = new Request(request);
    clean.headers.delete("Authorization");
    const { pathname } = new URL(clean.url);
    const generated = ["/robots.txt", "/sitemap.xml", "/launch.html"].includes(pathname);
    let live;
    if (!generated && /^(GET|HEAD)$/.test(clean.method) && /\.[^/]+$/.test(pathname)) {
      const asset = await env.ASSETS.fetch(clean);
      if (asset.status !== 404) live = asset;
      else await asset.body?.cancel();
    }
    live ??= await worker.fetch(clean, env, ctx);
    const response = new Response(live.body, live);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  },
};

export default stagingWorker;
