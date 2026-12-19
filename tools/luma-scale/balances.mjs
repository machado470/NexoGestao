// Somente API local com seed.mjs e balances.sql. Não registrar tokens ou corpos de resposta.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { luma } = JSON.parse(readFileSync(process.env.TOKENS ?? "/work/tokens.json", "utf8"));
const elapsed = [];
async function get(index, path = "finance/open-balances", status = 200) {
  const start = performance.now();
  const response = await fetch("http://127.0.0.1:3000/v1/" + path, {
    headers: { authorization: "Bearer " + luma[index].token },
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  const body = await response.json();
  assert.equal(response.status, status);
  if (status === 200 && path.startsWith("finance") && index < 10) elapsed.push(performance.now()-start);
  return body.data?.data ?? body.data ?? body;
}
await get(2, undefined, 403);
await get(4, undefined, 403);
assert.equal((await get(10)).pending, 0);
const operations = await get(4, "dashboard/metrics?view=operations");
assert.deepEqual(operations, { totalCustomers: 3, openServiceOrders: 2, overdueServiceOrders: 2,
  inProgressOrders: 1, completedOrders: 1 });
assert.equal((await get(10, "dashboard/metrics?view=operations")).openServiceOrders, 0);
for (let wave = 0; wave < 5; wave++) {
  await Promise.all([0,1,3,5,6,8].map(async i => {
    const data = await get(i);
    assert.deepEqual(data, { currency: "BRL", mixed: true, pending: 60000000,
      overdueCharges: { count: 5000, totalAmountCents: 30000000 } });
    const metrics = await get(i, "dashboard/metrics");
    for (const [key,value] of Object.entries(operations)) assert.equal(metrics[key], value);
    assert.equal(metrics.weeklyRevenueInCents, 9999*4000);
    assert.equal(metrics.refundedWeeklyAmountInCents, 333000);
    assert.equal(metrics.netWeeklyRevenueInCents, 9999*4000-333000);
  }));
}
elapsed.sort((a,b) => a-b);
console.log(JSON.stringify({ balances: elapsed.length, dashboards: elapsed.length,
  p50: Math.round(elapsed[15]), p95: Math.round(elapsed[28]), p99: Math.round(elapsed[29]) }));
