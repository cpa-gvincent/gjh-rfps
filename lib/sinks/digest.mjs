// lib/sinks/digest.mjs — daily digest HTML (same sections the n8n Daily Digest sends).
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const days = (iso) => (iso ? Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z')) / 864e5) : null);
export function digestHtml(registry, result) {
  const L = result.rows.license, P = result.rows.project;
  const open = (t, r) => !registry.tracks[t].closed_statuses.includes(r.Status);
  const dueSoon = L.filter((r) => open('license', r) && days(r.DueDate) != null && days(r.DueDate) >= 0 && days(r.DueDate) <= 14).sort((a, b) => a.DueDate.localeCompare(b.DueDate));
  const table = (rows, cols) => `<table border="1" cellpadding="4" cellspacing="0"><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr>${rows.map((r) => `<tr>${cols.map((c) => `<td>${c === 'Title' && r.Link ? `<a href="${esc(r.Link)}">${esc(r.Title)}</a>` : esc(r[c])}</td>`).join('')}</tr>`).join('')}</table>`;
  return `<h2>Opportunity Pipeline — ${new Date().toISOString().slice(0, 10)}</h2>
<h3>Licenses due in 14 days (${dueSoon.length})</h3>${table(dueSoon, ['DueDate', 'FitScore', 'Title', 'Agency', 'Status', 'PartnerStatus'])}
<h3>Top open licenses</h3>${table(L.filter((r) => open('license', r)).slice(0, 10), ['FitScore', 'Title', 'Agency', 'DueDate', 'Status'])}
<h3>Partner projects</h3>${table(P.filter((r) => open('project', r) && !['program_change', 'enablement'].includes(r.EngagementType)), ['FitScore', 'Partner', 'Title', 'Customer', 'Stage', 'NextStep'])}
<h3>Changes this run (${result.changes.length})</h3>${table(result.changes.filter((c) => c.Field !== 'FitScore').slice(0, 40), ['UniqueID', 'Field', 'OldValue', 'NewValue', 'Source'])}`;
}
