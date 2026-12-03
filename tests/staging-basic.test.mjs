import { expect, it, vi } from "vitest";

vi.mock("../cloudflare-worker.mjs", () => ({ default: {
  fetch: async (request) => new Response(request.headers.get("Authorization") ?? "rendered"),
} }));
import staging from "../cloudflare-staging-free.mjs";

it("challenges pages and assets, then serves them without forwarding the secret", async () => {
  const ASSETS = { fetch: vi.fn(async (request) => new Response(request.headers.get("Authorization") ?? "asset")) };
  const env = { ASSETS, STAGING_BASIC_AUTH: "stage:fixture" };
  const authorization = "Basic " + Buffer.from(env.STAGING_BASIC_AUTH).toString("base64");
  const request = (path, headers = {}) => new Request("https://stage.example.test" + path, { headers });
  for (const path of ["/", "/robots.txt", "/logo.webp", "/_next/static/chunk.js"]) {
    const denied = await staging.fetch(request(path), env, {});
    expect(denied.status).toBe(401);
    expect(denied.headers.get("WWW-Authenticate")).toMatch(/^Basic /);
  }
  expect(ASSETS.fetch).not.toHaveBeenCalled();
  expect((await staging.fetch(request("/", { authorization }), { ASSETS }, {})).status).toBe(401);
  expect((await staging.fetch(request("/", { authorization: "è".repeat(authorization.length) }), env, {})).status).toBe(401);
  const asset = await staging.fetch(request("/logo.webp", { authorization }), env, {});
  expect(await asset.text()).toBe("asset");
  expect(asset.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await (await staging.fetch(request("/", { authorization }), env, {})).text()).toBe("rendered");
});
