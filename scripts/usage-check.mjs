// Read-only account totals since midnight UTC. Exit 2 can trigger a scheduler alert.
import assert from "node:assert/strict";

function quota(metric, used, budget) {
  const pct = +(100 * used / budget).toFixed(2);
  const alert = [95, 85, 70].find(threshold => used * 100 >= threshold * budget) ?? null;
  if (alert) process.exitCode = 2;
  return { metric, used, budget, pct, alert };
}

if (process.argv.includes("--self-test")) {
  for (const [used, expected] of [[69999, null], [70000, 70], [85000, 85], [95000, 95]]) {
    assert.equal(quota("requests", used, 100000).alert, expected);
  }
  process.exit(0);
}

const { CF_ANALYTICS_TOKEN: token, CF_ACCOUNT_ID: account, MONITOR_SITE_URL: site, CF_R2_BUCKET: bucket } = process.env;
if (!token || !account) throw new Error("Configure Account Analytics Read and CF_ACCOUNT_ID");
const requestsOnly = process.argv.includes("--requests-only");
const end = new Date();
const start = new Date(end);
start.setUTCHours(0, 0, 0, 0);

async function analytics(query, variables) {
  const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15000), body: JSON.stringify({ query, variables: { account, ...variables } }),
  });
  const data = await response.json();
  const result = data.data?.viewer?.accounts?.[0];
  if (!response.ok || data.errors?.length || !result) throw new Error("Analytics unavailable. Check token scope, account and dataset.");
  return result;
}

const workers = await analytics(`query($account: string!, $start: Time!, $end: Time!) {
    viewer { accounts(filter: {accountTag: $account}) {
      workersInvocationsAdaptive(limit: 1, filter: { datetime_geq: $start, datetime_leq: $end }) {
        ${requestsOnly ? "sum { requests }" : "sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 }"}
      }
    }}
  }`, { start: start.toISOString(), end: end.toISOString() });
const { sum, quantiles } = workers.workersInvocationsAdaptive[0] ?? { sum: { requests: 0, errors: 0 }, quantiles: {} };
if (requestsOnly) {
  if (!Number.isFinite(sum.requests) || sum.requests < 0) throw new Error("Cloudflare account request count unavailable");
  console.log(JSON.stringify({ fromUTC: start.toISOString(), requests: sum.requests }));
} else {
  console.log(JSON.stringify({ fromUTC: start.toISOString(), errors: sum.errors, cpuTimeP50Us: quantiles.cpuTimeP50,
    requests: quota("worker_requests", sum.requests, 100000),
    cpuP99: quantiles.cpuTimeP99 == null ? null : quota("worker_cpu_p99_us", quantiles.cpuTimeP99, 10_000) }));
  if (sum.errors > 0) process.exitCode = 2;
}

if (bucket && !requestsOnly) {
  const month = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  const r2 = await analytics(`query($account: string!, $start: Time!, $end: Time!, $bucket: string!) {
    viewer { accounts(filter: {accountTag: $account}) {
      r2OperationsAdaptiveGroups(limit: 100, filter: { datetime_geq: $start, datetime_leq: $end, bucketName: $bucket }) {
        sum { requests } dimensions { actionType }
      }
      r2StorageAdaptiveGroups(limit: 1, filter: { datetime_geq: $start, datetime_leq: $end, bucketName: $bucket }, orderBy: [datetime_DESC]) {
        max { payloadSize metadataSize } dimensions { datetime }
      }
    }}
  }`, { start: month.toISOString(), end: end.toISOString(), bucket });
  const counts = { a: 0, b: 0 };
  const otherOperations = {};
  for (const { dimensions: { actionType }, sum: { requests } } of r2.r2OperationsAdaptiveGroups) {
    const action = actionType.toLowerCase().replace(/[^a-z]/g, "");
    if (/^(putobject|copyobject|listobjects(?:v[12])?|listbuckets|createmultipartupload|completemultipartupload|uploadpart(?:copy)?|listparts|listmultipartuploads)$/.test(action)) counts.a += requests;
    else if (/^(getobject|headobject|headbucket)$/.test(action)) counts.b += requests;
    else otherOperations[actionType] = requests;
  }
  const snapshot = r2.r2StorageAdaptiveGroups[0];
  console.log(JSON.stringify({ bucket, monthUTC: month.toISOString(), otherOperations,
    operationsA: quota("r2_class_a_observed", counts.a, 1_000_000),
    operationsB: quota("r2_class_b_observed", counts.b, 10_000_000),
    snapshotUTC: snapshot?.dimensions.datetime,
    storage: snapshot ? quota("r2_snapshot_bytes", snapshot.max.payloadSize + snapshot.max.metadataSize, 10_000_000_000) : null }));
}

if (site && !requestsOnly) {
  const { CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET } = process.env;
  const basic = process.env.STAGING_BASIC_AUTH;
  if (Boolean(CF_ACCESS_CLIENT_ID) !== Boolean(CF_ACCESS_CLIENT_SECRET)) throw new Error("Configure both Access credentials for the site probe");
  const headers = new Headers();
  if (basic) {
    if (new URL(site).protocol !== "https:" || !basic.includes(":")) throw new Error("Basic site probe requires HTTPS and username:password");
    headers.set("Authorization", `Basic ${Buffer.from(basic).toString("base64")}`);
  } else if (CF_ACCESS_CLIENT_ID && CF_ACCESS_CLIENT_SECRET) {
    if (new URL(site).protocol !== "https:") throw new Error("The Access site probe requires HTTPS");
    headers.set("CF-Access-Client-Id", CF_ACCESS_CLIENT_ID);
    headers.set("CF-Access-Client-Secret", CF_ACCESS_CLIENT_SECRET);
  }
  let status = 0;
  try {
    const response = await fetch(site, { headers, redirect: "error", signal: AbortSignal.timeout(10000) });
    status = response.status;
    await response.body?.cancel();
  } catch { /* Status zero signals a connection error. */ }
  if (status !== 200) process.exitCode = 2;
  console.log(JSON.stringify({ metric: "public_site_http_status", status }));
}
