// lib/delta/run.mjs — daily delta orchestrator (GitHub Actions job + local). Pure dependencies are injected so tests run offline.
// Flow: registry -> plan every mailbox/source (runner interface) -> fetch since cursor -> core.runPipeline -> core.computeDelta (content hash)
//       -> ingest only new/changed/closed rows (rfps.ingest_batch) + change_log -> documents (classify, dedupe sha256, upload) -> cursors/hashes -> summary.
import crypto from 'node:crypto';
import { planFor } from '../runners/index.mjs';
import { runSiteMonitor, siteMonitorMarkdown } from '../monitor/run.mjs';

const CLOSED_FIELDS = new Set(['Status']);
export async function runDelta({ registry, core, store, state, env = process.env, fetchImpl = globalThis.fetch, now = new Date(), dryRun = false, only = null, extraMessages = [], log = () => {}, sites = true, siteChecker, siteLimit = null }) {
  const runId = crypto.randomUUID(); const nowIso = now.toISOString(); const today = nowIso.slice(0, 10);
  const summary = { run_id: runId, now: nowIso, dry_run: dryRun, store: store.describe(), state: state.describe(), targets: [], counts: {}, documents: { planned: 0, uploaded: 0, duplicate: 0, linked: 0, errors: 0 }, errors: [] };
  if ('runId' in store) store.runId = runId;   // ingest_batch rows share the run id
  if (!dryRun) await state.startRun(runId);
  const cursors = await state.getCursors();
  const existing = { license: (await store.load('license')) || [], project: (await store.load('project')) || [] };
  let prev = await state.loadHashes();
  const baseline = !Object.keys(prev.license || {}).length && !Object.keys(prev.project || {}).length;
  if (baseline) {   // first run: hash what is already stored so day one reports only real changes
    const b = core.computeDelta({}, existing); prev = { license: {}, project: {} };
    for (const h of b.hashes) prev[h.track][h.unique_id] = { content_hash: h.content_hash, status: h.status };
  }

  // ---- fetch ----
  const messages = [...extraMessages]; const records = []; const attachmentGetters = new Map(); const newCursors = [];
  const targets = [
    ...(registry.mailboxes || []).map((m) => ({ key: 'mailbox:' + m.id, kind: 'mailbox', t: m })),
    ...registry.sources.filter((s) => s.enabled !== false && s.type !== 'email_pattern').map((s) => ({ key: 'source:' + s.id, kind: 'source', t: s })),
  ].filter((x) => !only || only.includes(x.key) || only.includes(x.t.id));
  for (const { key, kind, t } of targets) {
    const cursor = (cursors[key] && cursors[key].cursor) || {};
    const plan = planFor(t, kind, { env, cursor, today });
    const row = { key, mode: plan.mode, allowed: plan.allowed, reason: plan.reason, counts: {} };
    summary.targets.push(row);
    if (!plan.allowed) { row.status = 'skipped'; continue; }
    if (dryRun && plan.mode === 'api') { row.status = 'skipped'; row.reason = 'dry-run: API budget not spent'; continue; }
    const started = new Date().toISOString();
    try {
      const ctx = { env, fetchImpl, cursor, nowMs: now.getTime(), now, registry, core, plan };
      const res = plan.mode === 'email' ? await import('../runners/gmail.mjs').then((g) => g.fetchGmail(t, ctx)) : await (await import('../runners/index.mjs')).RUNNERS[plan.mode].fetch(t, ctx);
      for (const m of res.messages || []) { m._mailbox = t.id; messages.push(m); if (res.getAttachment && (m.attachments || []).length) attachmentGetters.set(m.id, res.getAttachment); }
      records.push(...(res.records || []));
      row.counts = res.counts || {}; row.status = 'ok';
      newCursors.push({ key, cursor: { ...cursor, ...res.cursor }, status: 'ok', started });
    } catch (e) {
      row.status = 'failed'; row.error = String(e.message || e).slice(0, 300); summary.errors.push(key + ': ' + row.error);
      newCursors.push({ key, cursor: e.cursor || cursor, status: 'failed', started, error: row.error });
    }
  }

  // ---- pipeline + delta ----
  const uniq = new Map(); for (const m of messages) if (!uniq.has(m.id)) uniq.set(m.id, m);
  const res = core.runPipeline({ existing, messages: [...uniq.values()], records, now: nowIso });
  const rows = { license: res.rows.license.map(core.toSheetRow), project: res.rows.project.map(core.toSheetRow) };
  const delta = core.computeDelta(prev, rows);
  summary.counts = { messages: uniq.size, records: records.length, ...delta.counts, unrouted: res.unrouted.length, dropped: res.dropped.length, parser_errors: res.errors.length, baseline };
  const write = { license: [], project: [] };
  for (const r of [...delta.new, ...delta.changed, ...delta.closed, ...delta.reopened]) write[r.Track].push(core.toSheetRow(r));
  const changedIds = new Set(Object.values(write).flat().map((r) => r.UniqueID));
  const changes = res.changes.filter((c) => changedIds.has(c.UniqueID) && c.Field !== 'FitScore');
  summary.delta = { new: delta.new.map(brief), changed: delta.changed.map(brief), closed: delta.closed.map(brief), reopened: delta.reopened.map(brief) };
  if (!dryRun) {
    for (const T of ['license', 'project']) if (write[T].length) await store.saveAll(T, write[T]);
    if (changes.length) await store.appendChanges(changes);
  }

  // ---- documents ----
  const known = new Set([...rows.license, ...rows.project].map((r) => r.UniqueID));
  for (const m of uniq.values()) {
    const atts = m.attachments || []; const get = attachmentGetters.get(m.id);
    const metas = [];
    for (const a of atts) {
      let bytes = null;
      try { if (get && !dryRun) bytes = await get(m.id, a); } catch (e) { summary.documents.errors++; summary.errors.push('attachment ' + a.filename + ': ' + e.message); continue; }
      metas.push({ filename: a.filename, mime: a.mime, size: bytes ? bytes.length : a.size, sha256: bytes ? crypto.createHash('sha256').update(bytes).digest('hex') : null, _bytes: bytes });
    }
    const plan = core.documentsForMessage(m, metas.map(({ _bytes, ...x }) => x), { now: nowIso });
    if (!plan.unique_id || !known.has(plan.unique_id)) continue;
    for (const d of plan.docs) {
      summary.documents.planned++;
      if (dryRun) continue;
      if (d.storage_provider !== 'external_link' && !d.sha256) continue;   // nothing downloaded
      try {
        const reg = await state.registerDocument(d, runId);
        if (reg.duplicate) { summary.documents.duplicate++; continue; }
        if (d.storage_provider === 'external_link') { summary.documents.linked++; continue; }
        const meta = metas.find((x) => x.sha256 === d.sha256);
        await state.upload(reg.storage_path, meta._bytes, d.mime); summary.documents.uploaded++;
      } catch (e) { summary.documents.errors++; summary.errors.push('document ' + d.filename + ': ' + String(e.message).slice(0, 200)); }
    }
  }

  // ---- website monitor: health + fingerprint, URL/status changes -> change_log ----
  summary.sites = null;
  if (sites && (!only || only.includes('sites'))) {
    try { summary.sites = await runSiteMonitor({ registry, state, runId, fetchImpl, dryRun, only, limit: siteLimit, ...(siteChecker ? { checker: siteChecker } : {}) }); }
    catch (e) { summary.errors.push('site monitor: ' + String(e.message).slice(0, 200)); }
  }

  // ---- persist state ----
  const status = summary.errors.length ? (summary.targets.some((t) => t.status === 'ok') ? 'partial' : 'failed') : 'ok';
  summary.status = status;
  if (!dryRun) {
    await state.saveHashes(delta.hashes, runId);
    for (const c of newCursors) {
      await state.saveCursor(c.key, c.cursor, c.status, runId);
      const t = summary.targets.find((x) => x.key === c.key);
      await state.recordSourceRun({ run_id: runId, key: c.key, status: c.status, counts: t.counts, error: c.error || null, started_at: c.started, finished_at: new Date().toISOString() });
    }
    await state.finishRun(runId, status, summary.counts);
  }
  log(summaryMarkdown(summary) + siteMonitorMarkdown(summary.sites));
  return summary;
}
const brief = (r) => ({ track: r.Track, unique_id: r.UniqueID, title: String(r.Title || '').slice(0, 90), due: r.DueDate || '', status: r.Status, link: r.Link || '' });
export function summaryMarkdown(s) {
  const L = [`## GJH RFPs daily delta ${s.dry_run ? '(dry run)' : ''}`, '', `Run \`${s.run_id}\` at ${s.now} — status **${s.status}**`, '',
    `| new | changed | closed | reopened | unchanged | messages | records | unrouted |`, `|---|---|---|---|---|---|---|---|`,
    `| ${s.counts.new} | ${s.counts.changed} | ${s.counts.closed} | ${s.counts.reopened} | ${s.counts.unchanged} | ${s.counts.messages} | ${s.counts.records} | ${s.counts.unrouted} |`, '',
    '### Sources', '', '| target | mode | status | detail |', '|---|---|---|---|',
    ...s.targets.map((t) => `| ${t.key} | ${t.mode} | ${t.status} | ${(t.error || t.reason || '').replace(/\|/g, '/')} ${t.counts && t.counts.fetched != null ? `(fetched ${t.counts.fetched})` : ''} |`), '',
    `Documents: planned ${s.documents.planned}, uploaded ${s.documents.uploaded}, linked ${s.documents.linked}, duplicate ${s.documents.duplicate}, errors ${s.documents.errors}`, ''];
  for (const k of ['new', 'changed', 'closed', 'reopened']) if (s.delta[k].length) {
    L.push(`### ${k[0].toUpperCase() + k.slice(1)} (${s.delta[k].length})`, '');
    for (const r of s.delta[k].slice(0, 50)) L.push(`- [${r.track}] **${r.unique_id}** ${r.title.replace(/[\[\]]/g, '')}${r.due ? ' — due ' + r.due : ''} (${r.status})`);
    L.push('');
  }
  if (s.errors.length) L.push('### Errors', '', ...s.errors.map((e) => '- ' + e.replace(/[A-Za-z0-9_\-]{32,}/g, '[redacted]')), '');
  return L.join('\n');
}
