import assert from "node:assert/strict";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:4173");
const local = origin.hostname === "127.0.0.1";
assert.equal(origin.href, origin.origin + "/", "Provide the origin only");
assert(local || origin.protocol === "https:", "Hosted staging requires HTTPS");

const { CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET } = process.env;
assert.equal(Boolean(CF_ACCESS_CLIENT_ID), Boolean(CF_ACCESS_CLIENT_SECRET), "Configure both Access credentials");
const headers = { accept: "text/html" };
if (!local && CF_ACCESS_CLIENT_ID) {
  headers["CF-Access-Client-Id"] = CF_ACCESS_CLIENT_ID;
  headers["CF-Access-Client-Secret"] = CF_ACCESS_CLIENT_SECRET;
}
const load = (path) => fetch(new URL(path, origin), { headers, redirect: "manual", signal: AbortSignal.timeout(12000) });

if (!local) {
  const robots = await load("/robots.txt");
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get("x-robots-tag") ?? "", /noindex/);
  assert.match(await robots.text(), /^Disallow: \/$/m, "Staging robots guard missing");
}
const fixturePath = "/product/fixture-product-1";
const fixture = await load(fixturePath);
assert.equal(fixture.status, 200, "The synthetic catalog must be present");
assert.match(await fixture.text(), /هدية تجريبية 1/);

const routes = [
  ["/", 200], ["/categories/fixture-category-1", 200], ["/search?q=fixture", 200],
  [fixturePath, 200], ["/cart", 200], ["/checkout", 200], ["/track", 200], ["/admin", 307],
];
for (const concurrency of [5, 10, 25, 50, 100]) {
  const times = [];
  let errors = 0;
  let homeHits = 0;
  let homeRequests = 0;
  let transferredBytes = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async (_, client) => {
    for (let i = 0; i < routes.length; i++) {
      const [path, expected] = routes[(client + i) % routes.length];
      const sent = performance.now();
      try {
        const response = await load(path);
        transferredBytes += (await response.arrayBuffer()).byteLength;
        if (response.status !== expected) errors++;
        if (path === "/") {
          homeRequests++;
          if (response.headers.get("x-store-document-cache") === "hit") homeHits++;
        }
      } catch {
        errors++;
      } finally {
        times.push(performance.now() - sent);
      }
    }
  }));
  times.sort((a, b) => a - b);
  const percentile = (p) => Math.round(times[Math.ceil(times.length * p) - 1]);
  console.log(JSON.stringify({ concurrency, requests: times.length, errors, homeHits, homeRequests,
    p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
    requestsPerSecond: +(times.length * 1000 / (performance.now() - start)).toFixed(1), transferredBytes }));
  if (errors / times.length > 0.01) {
    process.exitCode = 2;
    break;
  }
}
