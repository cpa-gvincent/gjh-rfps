// lib/monitor/run.mjs — daily site monitor: re-check health + fingerprint of every enabled site source, log URL/status changes.
import { checkMany } from './check.mjs';
import { diffCheck } from './sites.mjs';

const baseline = (registry, id) => { const s = registry.sites.find((x) => x.id === id); return s && s.monitor ? { health: s.monitor.health, final_url: s.monitor.final_url || s.url, fingerprint: s.monitor.fingerprint } : undefined; };   // first run: compare with the import snapshot
export async function runSiteMonitor({ registry, state, runId, fetchImpl = globalThis.fetch, dryRun = false, only = null, limit = null, checker = checkMany }) {
  const cfg = (registry.pipeline && registry.pipeline.site_monitor) || {};
  const out = { enabled: cfg.enabled !== false, checked: 0, working: 0, redirected: 0, broken: 0, needs_browser_check: 0, robots_disallowed: 0, fingerprint_changed: 0, url_changed: 0, health_changed: 0, changes: [], errors: [] };
  if (!out.enabled) return out;
  let sites = (registry.sites || []).filter((s) => s.enabled !== false && (!only || only.includes('sites') || only.includes(s.id)));
  if (limit) sites = sites.slice(0, limit);
  if (!sites.length) return out;
  const prev = await state.getSourceHealth();
  const results = await checker(sites.map((s) => ({ id: s.id, url: (prev[s.id] && prev[s.id].url) || s.url })), { concurrency: cfg.concurrency || 4, hostDelayMs: cfg.host_delay_ms || 2000, timeoutMs: cfg.timeout_ms || 15000, fetchImpl });
  const checks = [];
  for (const r of results) {
    const d = diffCheck(r.id, prev[r.id] || baseline(registry, r.id), r);
    out.checked++; out[r.health] = (out[r.health] || 0) + 1;
    if (d.fingerprint_changed) out.fingerprint_changed++; if (d.url_changed) out.url_changed++; if (d.health_changed) out.health_changed++;
    out.changes.push(...d.changes);
    checks.push({ id: r.id, health: r.health, reason: r.reason, http_status: r.http_status ?? null, final_url: r.final_url || null, checked_at: r.checked_at, fingerprint: r.fingerprint || null });
  }
  if (!dryRun) await state.recordSourceHealth(runId, checks, out.changes);
  return out;
}
export function siteMonitorMarkdown(m) {
  if (!m || !m.checked) return '';
  const L = ['### Site monitor', '', `Checked ${m.checked}: working ${m.working}, redirected ${m.redirected}, broken ${m.broken}, needs browser ${m.needs_browser_check}, robots ${m.robots_disallowed}. Listing changed (fingerprint): ${m.fingerprint_changed}. URL changes: ${m.url_changed}. Health changes: ${m.health_changed}.`, ''];
  for (const c of m.changes.slice(0, 40)) L.push(`- \`${c.id}\` ${c.field}: ${c.old_value} → ${c.new_value}`);
  return L.concat('').join('\n');
}
