import { expect, it, vi } from "vitest";
import { publicHomepage } from "../cloudflare-home-cache.mjs";

it("isolates version and origin and stores only shared documents in each edge", async () => {
  const origin = "https://stage.example.test";
  const env = { NEXT_PUBLIC_SITE_URL: origin, NEXT_PUBLIC_SUPABASE_URL: "https://fixture-db.test", CF_VERSION_METADATA:{id:"one"} };
  const ctx = { waitUntil: vi.fn() };
  const render = vi.fn(async () => new Response("public HTML", {headers:{"Content-Type":"text/html"}}));
  const region = () => {
    const values = new Map();
    return {match: async key => values.get(key)?.clone(), put: async (key,response) => values.set(key,response)};
  };
  const edgeA = region(), edgeB = region();
  const get = (path="/", headers={}, options={}) => {
    const request = new Request(origin+path,{headers:{accept:"text/html",...headers}});
    return publicHomepage(request,{...env,...options},ctx,new URL(request.url),render);
  };
  try {
    vi.stubGlobal("caches",{ default: edgeA });
    expect((await get()).headers.has("X-Store-Document-Cache")).toBe(false);
    expect((await get()).headers.get("Cache-Control")).toBe("private, no-store");
    expect((await get("/track",{cookie:"session=example"})).headers.has("X-Store-Document-Cache")).toBe(false);
    expect((await get("/",{rsc:"1"})).headers.has("X-Store-Document-Cache")).toBe(false);
    expect((await get("/",{authorization:"Bearer example"})).headers.has("X-Store-Document-Cache")).toBe(false);
    expect((await get("/",{cookie:"bag=example"})).headers.has("X-Store-Document-Cache")).toBe(false);
    expect((await get("/",{}, {CF_VERSION_METADATA:{id:"two"}})).headers.has("X-Store-Document-Cache")).toBe(false);
    vi.stubGlobal("caches",{ default: edgeB });
    render.mockResolvedValueOnce(new Response("session response",{ headers:{"Content-Type":"text/html","Set-Cookie":"x=y"} }));
    expect(await (await get()).text()).toBe("session response");
    expect((await get()).headers.has("X-Store-Document-Cache")).toBe(false);
    expect((await get()).headers.get("X-Store-Document-Cache")).toBe("hit");
  } finally { vi.unstubAllGlobals(); }
});
