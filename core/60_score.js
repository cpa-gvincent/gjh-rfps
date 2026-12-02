// core/60_score.js — FitScore per track. Factor logic is code; weights, thresholds and keyword lists are config.
function weighted(W, f) { let s = 0; for (const k of Object.keys(W)) s += W[k] * (f[k] == null ? 0 : f[k]); return Math.round(s); }
function scoreLicense(row) {
  const t = trackCfg('license'), e = t.eligibility, W = t.scoring.weights;
  const notes = String(row.Notes || '').replace(/FitScore \d+:[\s\S]*$/i, '');   // v1 notes embed the old score breakdown
  const text = [row.Title, row.NAICS_Keywords, notes, row.SetAside_LicenseType].join('\n');
  const f = {};
  const brandHit = (e.our_brands || []).some((b) => new RegExp('\\b' + b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(text));
  const pscHit = (e.psc_license || []).some((p) => new RegExp('PSC ' + p, 'i').test(text));
  f.license_match = brandHit ? 1.0 : (pscHit || re(t.filters.strong_license_re).test(text)) ? 0.7 : re(t.filters.license_re).test(text) ? 0.4 : 0.2;
  const sa = detectSetAside(text); let ineligible = false;
  if (sa === '' || sa == null) f.setaside_eligibility = sa === '' ? 1.0 : 0.6; else if ((e.our_setasides || []).includes(sa)) f.setaside_eligibility = 1.0; else { f.setaside_eligibility = 0; ineligible = true; }
  const vm = text.match(new RegExp(CONFIG.VEHICLE_RE.source, 'gi'));
  f.contract_vehicle = vm ? (vm.some((x) => (e.our_vehicles || []).some((v) => v.toLowerCase() === x.toLowerCase())) ? 1.0 : 0.2) : (row.PartnerRef ? 0.7 : 0.4);
  const v = parseFloat(String(row.EstimatedValue || '').replace(/[^0-9.]/g, '')); const val = isNaN(v) ? null : v;
  f.value = val == null ? 0.4 : val > 1e6 ? 1.0 : val >= 250000 ? 0.8 : val >= 50000 ? 0.6 : val >= 10000 ? 0.4 : 0.2;
  const d = daysUntil(normDate(row.DueDate));
  f.time_to_due = d == null ? 0.4 : d > 14 ? 1.0 : d >= 7 ? 0.7 : d >= 3 ? 0.4 : d >= 0 ? 0.1 : 0;
  const gjh = /@gjh-inc\.com/i.test(row.Source || '');
  f.buyer_relationship = gjh ? 1.0 : (e.known_agencies || []).some((a) => new RegExp(a, 'i').test(row.Agency || '')) ? 0.6 : row.PartnerRef ? 0.6 : 0.3;
  const sole = /sole[- ]source|brand[- ]name only|brand name specified/i.test(text);
  f.competition_brand = sole && brandHit ? 1.0 : /brand[- ]name or equal/i.test(text) ? 0.7 : (sole || brandHit) ? 0.7 : 0.4;
  f.effort = /\b(rfp|proposal|technical volume|demonstration|oral presentation)\b/i.test(text) && !/\brfq\b/i.test(text) ? 0.3 : /\b(rfq|request for quot|quote request|quotation|renewal|deal registration)\b/i.test(text) ? 1.0 : 0.6;
  let total = weighted(W, f);
  if (row.PartnerRef && /approved|rfp participant|submitted|under review/i.test(row.PartnerStatus || '')) total += t.scoring.partner_registered_bonus || 0;
  if (/denied|returned/i.test(row.PartnerStatus || '')) total -= 10;
  if (ineligible) total = Math.min(total, t.scoring.ineligible_cap || 39);
  total = Math.max(0, Math.min(100, total));
  return { score: total, factors: f, ineligible, brandHit };
}
function scoreProject(row) {
  const t = trackCfg('project'), W = t.scoring.weights;
  const p = partnerById(row.Partner) || {};
  const f = {};
  f.partner_priority = p.priority == null ? 0.3 : p.priority;
  f.engagement_stage = { Declined: 0.1, Signal: 0.3, Registered: 0.6, PoC: 0.8, Qualified: 0.8, Proposal: 0.9, Contracting: 1.0, Delivery: 1.0, Blocked: 0.2 }[row.Stage] ?? 0.3;
  f.customer_named = row.Customer ? 1.0 : 0.2;
  const v = parseFloat(String(row.EstimatedValue || '').replace(/[^0-9.]/g, ''));
  f.value = isNaN(v) ? 0.4 : v > 250000 ? 1.0 : v >= 50000 ? 0.8 : v >= 10000 ? 0.6 : 0.4;
  const age = row.LastActivity ? -daysUntil(normDate(row.LastActivity)) : null;
  f.recency = age == null ? 0.4 : age <= 7 ? 1.0 : age <= 21 ? 0.7 : age <= 45 ? 0.4 : 0.1;
  f.partner_engaged = /sales\.openai|partner account manager|channel partner|account executive|CAM|solutions engineer|partner support confirmed/i.test(row.Notes + ' ' + row.NextStep + ' ' + row.Title) || row.PartnerRef ? 0.8 : 0.4;
  f.effort = row.EngagementType === 'poc' ? 0.6 : row.EngagementType === 'proposal' ? 0.5 : 0.8;
  f.strategic_fit = ['zoom', 'anthropic', 'openai'].includes(row.Partner) ? 1.0 : 0.6;
  let total = weighted(W, f);
  if (['program_change', 'enablement'].includes(row.EngagementType)) total = Math.min(total, t.scoring.program_signal_cap || 45);
  return { score: Math.max(0, Math.min(100, total)), factors: f };
}
function scoreRow(row) { return row.Track === 'project' ? scoreProject(row) : scoreLicense(row); }
function statusFor(row, score) {
  const t = trackCfg(row.Track);
  if (row.Track === 'license' && row.DueDate && daysUntil(normDate(row.DueDate)) < 0 && !t.closed_statuses.includes(row.Status) && row.Status !== 'Submitted') {
    if (!/AUTO-CLOSED/.test(row.Notes || '')) row.Notes = 'AUTO-CLOSED: past due ' + normDate(row.DueDate) + ', no win recorded; ' + (row.Notes || '');
    return 'Closed';
  }
  if (row.Track === 'license' && !row.DueDate && row.PostedDate && daysUntil(normDate(row.PostedDate)) < -45 && !t.closed_statuses.includes(row.Status) && !/STALE/.test(row.Notes || ''))
    row.Notes = 'STALE: no due date and posted >45 days ago — confirm on portal; ' + (row.Notes || '');
  if (t.auto_curate && score >= t.thresholds.curate && ['New', 'Signal'].includes(row.Status)) return 'Curated';
  return row.Status || (row.Track === 'project' ? 'Signal' : 'New');
}
