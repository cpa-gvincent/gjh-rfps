// core/50_filter.js — per-track keep/drop rules; every regex lives in config/tracks/<track>.json.
function filterRow(row, source, ctx) {
  const meta = row._meta || {};
  if (meta.close) return { keep: true, reason: 'status update (' + meta.close + ')' };
  const t = trackCfg(row.Track), f = t.filters || {};
  const subj = (ctx && ctx.subject) || '';
  if (row.Track === 'license') {
    const hay = [row.Title, row.NAICS_Keywords, row.Notes, row.SetAside_LicenseType].join(' ');
    if (row.Partner && source && source.partner) return { keep: true, reason: 'partner deal registration' };
    if (re(f.exclude_marketing_re).test(subj) && !/\b(rfq|rfp|bid|solicitation)\b/i.test(subj)) return { keep: false, reason: 'marketing subject' };
    if (re(f.exclude_award_re).test(row.Title)) return { keep: false, reason: 'award notice' };
    if (re(f.exclude_scope_re).test(row.Title) && !re(f.strong_license_re).test(hay)) return { keep: false, reason: 'out-of-scope goods/services' };
    if (!f.keep_non_license_from_portals && !re(f.license_re).test(hay)) return { keep: false, reason: 'no license/software signal' };
    if (row.DueDate && daysUntil(row.DueDate) < -1 && !(ctx && ctx.keepPast)) return { keep: false, reason: 'already past due' };
    return { keep: true, reason: 'license signal' };
  }
  const hay = [row.Title, row.NextStep, row.Notes].join(' ');
  if (row.EngagementType === 'program_change' || row.EngagementType === 'enablement') return f.keep_program_signals ? { keep: true, reason: 'partner program signal' } : { keep: false, reason: 'program signal (disabled)' };
  if (!row.EngagementType && !re(f.project_re).test(hay)) return { keep: false, reason: 'no project signal' };
  return { keep: true, reason: 'project signal: ' + row.EngagementType };
}
