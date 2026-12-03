import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:4173");
const local = origin.hostname === "127.0.0.1";
assert.equal(origin.href, origin.origin + "/", "Provide the origin only");
assert(local || origin.origin === "https://zomoruda-store-staging-free.osaco-zomoruda.workers.dev",
  "Use only the designated staging Worker");

const { STAGING_BASIC_AUTH } = process.env;
const headers = { accept: "text/html" };

function checkAccountBudget(plannedRequests) {
  const monitor = fileURLToPath(new URL("./usage-check.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [monitor, "--requests-only"], { encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, 0, "Hosted load requires current account-wide Workers Analytics");
  const { requests } = JSON.parse(result.stdout);
  assert(Number.isFinite(requests) && requests >= 0 && requests + plannedRequests <= 70000,
    "Staging load would exceed the shared 70,000-request safety threshold");
  console.log(JSON.stringify({ accountRequestsToday: requests, plannedRequests, safetyThreshold: 70000 }));
}

if (!local) {
  assert(STAGING_BASIC_AUTH?.includes(":"), "Hosted load requires STAGING_BASIC_AUTH (username:password)");
  checkAccountBudget(7);
  for (const path of ["/", "/robots.txt", "/logo.webp", "/api/admin/upload"]) {
    const denied = await fetch(new URL(path, origin), {
      headers, redirect: "manual", signal: AbortSignal.timeout(12000),
    });
    assert(denied.status === 401 && denied.headers.get("www-authenticate")?.startsWith("Basic "),
      `Basic Authentication did not challenge ${path}`);
    await denied.body?.cancel();
  }
  headers.authorization = `Basic ${Buffer.from(STAGING_BASIC_AUTH).toString("base64")}`;
}
const load = (path) => fetch(new URL(path, origin), { headers, redirect: "manual", signal: AbortSignal.timeout(12000) });

if (!local) {
  const robots = await load("/robots.txt");
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get("x-robots-tag") ?? "", /noindex/);
  assert.match(await robots.text(), /^Disallow: \/$/m, "Staging robots guard missing");
  const asset = await load("/logo.webp");
  assert.equal(asset.status, 200, "Authorized static asset must be served");
  assert.match(asset.headers.get("cache-control") ?? "", /private, no-store/);
  await asset.body?.cancel();
}
const fixturePath = "/product/fixture-product-1";
const fixture = await load(fixturePath);
assert.equal(fixture.status, 200, "The synthetic catalog must be present");
assert.match(await fixture.text(), /هدية تجريبية 1/);

const routes = [
  ["/", 200], ["/categories/fixture-category-1", 200], ["/search?q=fixture", 200],
  [fixturePath, 200], ["/cart", 200], ["/checkout", 200], ["/track", 200], ["/admin", 307],
];

function percentiles(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const at = (quantile) => Math.round(ordered[Math.ceil(ordered.length * quantile) - 1]);
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}

let plannedSoFar = 7;
const rounds = process.argv.includes("--repeat") ? 2 : 1;
async function runPhase(round, concurrency) {
  if (!local) {
    plannedSoFar += concurrency * routes.length;
    // Include our previous phases too because provider analytics can lag.
    checkAccountBudget(plannedSoFar);
  }
  const fromUTC = new Date().toISOString();
  const times = [];
  const statsByRoute = new Map(routes.map(([path]) => [path, {
    times: [], headers: [], status: {}, failures: {}, documentHits: 0, resourceErrors: 0,
  }]));
  let errors = 0;
  let homeHits = 0;
  let homeRequests = 0;
  let transferredBytes = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async (_, client) => {
    for (let i = 0; i < routes.length; i++) {
      const [path, expected] = routes[(client + i) % routes.length];
      const stats = statsByRoute.get(path);
      const sent = performance.now();
      try {
        const response = await load(path);
        stats.headers.push(performance.now() - sent);
        stats.status[response.status] = (stats.status[response.status] ?? 0) + 1;
        const body = await response.arrayBuffer();
        if (response.headers.get("x-store-document-cache") === "hit") stats.documentHits++;
        transferredBytes += body.byteLength;
        if (response.status >= 500) {
          const message = new TextDecoder().decode(body).replace(/<[^>]+>/g, " ");
          if (/\bError(?:\s+code)?\s+1102\b/i.test(message)) stats.resourceErrors++;
        }
        if (response.status !== expected) errors++;
        if (path === "/") {
          homeRequests++;
          if (response.headers.get("x-store-document-cache") === "hit") homeHits++;
        }
      } catch (error) {
        const kind = error instanceof Error ? error.name : "UnknownError";
        stats.failures[kind] = (stats.failures[kind] ?? 0) + 1;
        errors++;
      } finally {
        const elapsed = performance.now() - sent;
        times.push(elapsed);
        stats.times.push(elapsed);
      }
    }
  }));
  const elapsedMs = performance.now() - start;
  const byRoute = Object.fromEntries([...statsByRoute].map(([path, stats]) => [path, {
    status: stats.status, failures: stats.failures, resourceErrors: stats.resourceErrors, documentHits: stats.documentHits,
    durationMs: percentiles(stats.times), timeToHeadersMs: percentiles(stats.headers),
  }]));
  console.log(JSON.stringify({ round, concurrency, fromUTC, untilUTC: new Date().toISOString(), requests: times.length,
    errors, homeHits, homeRequests, durationMs: percentiles(times),
    requestsPerSecond: +(times.length * 1000 / elapsedMs).toFixed(1), transferredBytes, byRoute }));
  if (errors / times.length > 0.01 || Object.values(byRoute).some(stats => stats.resourceErrors > 0)) {
    process.exitCode = 2;
  }
}

for (let round = 1; round <= rounds; round++) {
  for (const concurrency of [1, 5, 10, 25, 50, 100]) {
    await runPhase(round, concurrency);
    if (process.exitCode) break;
  }
  if (process.exitCode) break;
}
