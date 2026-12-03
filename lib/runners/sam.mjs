// lib/runners/sam.mjs — SAM.gov Opportunities API, at most `calls` requests (daily budget enforced by the api runner plan + cursor).
export async function fetchSam(s, { env = process.env, fetchImpl = globalThis.fetch, cursor = {}, now = new Date(), core, plan } = {}) {
  const w = s.request.window; const today = now.toISOString().slice(0, 10);
  const lastOk = cursor.since_date ? new Date(cursor.since_date + 'T00:00:00Z') : new Date(now.getTime() - (w.lookback_days || 1) * 86400000);
  const from = new Date(Math.max(lastOk.getTime(), now.getTime() - (w.max_days || 365) * 86400000));
  const params = core.samQueryParams(from, now);
  const url = s.request.url + '?' + new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: env[plan.credential.env] });
  const r = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  const used = (cursor.calls_date === today ? cursor.calls_today || 0 : 0) + 1;
  const budgetCursor = { calls_date: today, calls_today: used };
  if (!r.ok) { const e = new Error('SAM.gov HTTP ' + r.status); e.cursor = { ...cursor, ...budgetCursor }; throw e; }
  const sam = core.samRecords([await r.json()]);
  return { records: sam.records, notes: sam.notes, cursor: { since_date: today, ...budgetCursor }, counts: { api_calls: 1, fetched: sam.records.length, skipped: sam.skipped } };
}
