import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const fakeProvider = `
  globalThis.fetch = async (url) => {
    if (url === "https://api.cloudflare.com/client/v4/graphql") {
      return Response.json({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: [{
        sum: { requests: Number(process.env.FIXTURE_REQUESTS), errors: 0 },
        quantiles: { cpuTimeP50: 4000, cpuTimeP99: 6000 }
      }] }] } } });
    }
    if (url === "https://monitor.fixture.invalid/") {
      return new Response(null, {status: Number(process.env.FIXTURE_SITE_STATUS)});
    }
    throw new Error("Unrecognized fixture URL");
  };
`;

function monitor(requests: number, siteStatus: number) {
  const result = spawnSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(fakeProvider), "scripts/usage-check.mjs"], {
    env: { ...process.env, CF_ANALYTICS_TOKEN: "fixture", CF_ACCOUNT_ID: "fixture", CF_R2_BUCKET: "",
      MONITOR_SITE_URL: "https://monitor.fixture.invalid/", FIXTURE_REQUESTS: String(requests), FIXTURE_SITE_STATUS: String(siteStatus) },
    encoding: "utf8", timeout: 4000,
  });
  expect(result.stderr).toBe("");
  return { exit: result.status, logs: result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)) };
}

describe("scheduled usage check exit codes", () => {
  it("reports healthy usage and a healthy site", () => {
    const run = monitor(69999, 200);
    expect(run.exit).toBe(0);
    expect(run.logs[0].requests.alert).toBeNull();
    expect(run.logs[1]).toEqual({ metric: "public_site_http_status", status: 200 });
  });

  it("signals elevated quota usage and HTTP failure separately", () => {
    const quota = monitor(85000, 200);
    expect(quota.exit).toBe(2);
    expect(quota.logs[0].requests.alert).toBe(85);
    const offline = monitor(100, 503);
    expect(offline.exit).toBe(2);
    expect(offline.logs[1]).toEqual({ metric: "public_site_http_status", status: 503 });
  });
});
