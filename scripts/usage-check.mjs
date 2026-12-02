// Read-only account totals since midnight UTC. Exit 2 can trigger a scheduler alert.
const { CF_ANALYTICS_TOKEN: token, CF_ACCOUNT_ID: account } = process.env;
if (!token || !account) throw new Error("Configure Account Analytics Read and CF_ACCOUNT_ID");
const start = new Date();
start.setUTCHours(0, 0, 0, 0);
const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
  method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
  signal: AbortSignal.timeout(15000),
  body: JSON.stringify({ query: `query($account: string!, $start: Time!, $end: Time!) {
    viewer { accounts(filter: {accountTag: $account}) {
      workersInvocationsAdaptive(limit: 1, filter: { datetime_geq: $start, datetime_leq: $end }) {
        sum { requests errors } quantiles { cpuTimeP99 }
      }
    }}
  }`, variables: { account, start: start.toISOString(), end: new Date().toISOString() } }),
});
const data = await response.json();
const rows = data.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
if (!response.ok || data.errors?.length || !Array.isArray(rows)) throw new Error("Analytics unavailable. Check token scope and account.");
const result = rows[0] ?? { sum: { requests: 0, errors: 0 }, quantiles: {} };
console.log(JSON.stringify({ fromUTC: start.toISOString(), ...result }));
if (result.sum.requests >= 80000 || result.sum.errors > 0) process.exitCode = 2;
