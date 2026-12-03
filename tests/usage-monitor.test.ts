import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const fakeProvider = `
  globalThis.fetch = async (url, options) => {
    if (url === "https://api.cloudflare.com/client/v4/graphql") {
      return Response.json({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: [{
        sum: { requests: Number(process.env.FIXTURE_REQUESTS), errors: 0 },
        quantiles: { cpuTimeP50: 4000, cpuTimeP99: 6000 }
      }] }] } } });
    }
    if (url === "https://monitor.fixture.invalid/") {
      if (process.env.STAGING_BASIC_AUTH && options.headers.get("authorization") !== "Basic dGVzdDpmaXh0dXJl") {
        return new Response(null, { status: 401 });
      }
      if (process.env.CF_ACCESS_CLIENT_ID &&
          (options.headers.get("cf-access-client-id") !== "fixture" ||
           options.headers.get("cf-access-client-secret") !== "fixture" || options.redirect !== "error")) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, {status: Number(process.env.FIXTURE_SITE_STATUS)});
    }
    if (["/", "/robots.txt"].includes(url.pathname)) {
      return new Response(null, {status: 401, headers:{"WWW-Authenticate":"Basic realm=fixture"}});
    }
    if (url.pathname === "/logo.webp") {
      return new Response(null, {status: 200});
    }
    throw new Error("Unrecognized fixture URL");
  };
`;

function monitor(requests: number, siteStatus: number, { access = false, basic = false, requestsOnly = false } = {}) {
  const args = requestsOnly ? ["--requests-only"] : [];
  const result = spawnSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(fakeProvider), "scripts/usage-check.mjs", ...args], {
    env: { ...process.env, CF_ANALYTICS_TOKEN: "fixture", CF_ACCOUNT_ID: "fixture", CF_R2_BUCKET: "",
      CF_ACCESS_CLIENT_ID: access ? "fixture" : "", CF_ACCESS_CLIENT_SECRET: access ? "fixture" : "",
      STAGING_BASIC_AUTH: basic ? "test:fixture" : "",
      MONITOR_SITE_URL: "https://monitor.fixture.invalid/", FIXTURE_REQUESTS: String(requests), FIXTURE_SITE_STATUS: String(siteStatus) },
    encoding: "utf8", timeout: 4000,
  });
  expect(result.stderr).toBe("");
  return { exit: result.status, logs: result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)) };
}

function hostedLoad(requests: number) {
  return spawnSync(process.execPath, ["scripts/staging-load.mjs", "https://zomoruda-store-staging-free.osaco-zomoruda.workers.dev"], {
    env: { ...process.env, CF_ANALYTICS_TOKEN: "fixture", CF_ACCOUNT_ID: "fixture",
      STAGING_BASIC_AUTH: "test:fixture", FIXTURE_REQUESTS: String(requests),
      NODE_OPTIONS: "--import=data:text/javascript," + encodeURIComponent(fakeProvider) },
    encoding: "utf8", timeout: 10000,
  });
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

  it("returns the account request count for a load-test budget", () => {
    const run = monitor(69999, 503, { requestsOnly: true });
    expect(run.exit).toBe(0);
    expect(run.logs).toEqual([{ fromUTC: expect.any(String), requests: 69999 }]);
  });

  it("checks Access-protected staging with both headers and redirect protection", () => {
    const run = monitor(1000, 200, { access: true });
    expect(run.exit).toBe(0);
    expect(run.logs[1]).toEqual({ metric: "public_site_http_status", status: 200 });
  });

  it("checks Basic-protected staging", () => {
    expect(monitor(1000, 200, { basic: true }).exit).toBe(0);
  });
});

describe("hosted load preflight", () => {
  it("stops before requesting staging when account headroom is insufficient", () => {
    const run = hostedLoad(69999);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Staging load would exceed the shared 70,000-request safety threshold");
  });

  it("stops when anonymous visitors can fetch the static assets", () => {
    const run = hostedLoad(1000);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Basic Authentication did not challenge /logo.webp");
  });
});
