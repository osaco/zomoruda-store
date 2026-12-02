// Both the browser and the bounded ramp target a local demo production build.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { performance } from "node:perf_hooks";

const port = Number(process.argv[2] ?? 4173);
assert(Number.isInteger(port) && port > 0 && port <= 65535);
const origin = "http://127.0.0.1:" + port;
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });
try {
  for (const width of [390, 820, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: "block" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    let bytes = 0;
    cdp.on("Network.loadingFinished", e => { bytes += e.encodedDataLength; });
    for (const path of ["/", "/product/name-necklace", "/track"]) {
      const before = bytes;
      const response = await page.goto(origin + path, { waitUntil: "networkidle" });
      assert.equal(response?.status(), 200);
      await page.waitForFunction(() => !document.documentElement.hasAttribute("data-zm-launch"));
      const metrics = await page.evaluate(() => {
        const resources = performance.getEntriesByType("resource");
        return {
          requests: resources.length + 1,
          scriptBytes: resources.filter(r => r.name.includes("/chunks/") && r.name.includes(".js")).reduce((sum, r) => sum + r.transferSize, 0),
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        };
      });
      assert.equal(metrics.overflow, false);
      console.log(JSON.stringify({ width, path, bytes: bytes - before, ...metrics }));
    }
    assert.deepEqual(errors, []);
    await page.context().close();
  }
} finally { await browser.close(); }

for (const concurrent of [1, 4, 12]) {
  const durations = [];
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrent }, async () => {
    for (let i = 0; i < 8; i++) {
      const t = performance.now();
      const res = await fetch(origin + (i % 2 ? "/product/name-necklace" : "/"), {redirect: "error"});
      assert.equal(res.status, 200);
      await res.arrayBuffer();
      durations.push(performance.now() - t);
    }
  }));
  durations.sort((a, b) => a - b);
  console.log(JSON.stringify({ concurrent, requests: durations.length, requestsPerSecond:
    +(durations.length * 1000 / (performance.now() - start)).toFixed(1),
    p95ms: Math.round(durations[Math.ceil(durations.length * 0.95) - 1]) }));
}
