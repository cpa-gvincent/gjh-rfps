// Node: "Select Curated (__TRACK__)" (Code). Rows with Status=Curated and no ClickUpTaskID -> ClickUp task payloads.
const TRACK = '__TRACK__';
const CF = __CF__;          // custom-field ids (config/pipeline.json clickup.custom_fields); {} when the list has none
const SHEET_URL = '__SHEET_URL__';
const out = [];
for (const it of $('__READ_NODE__').all()) {
  const r = it.json; if (!r || !r.UniqueID) continue;
  if (String(r.Status || '').trim() !== 'Curated' || String(r.ClickUpTaskID || '').trim()) continue;
  const due = normDate(r.DueDate); const score = Number(r.FitScore) || 0;
  const fields = [];
  const put = (k, v) => { if (CF[k] && v !== '' && v != null) fields.push({ id: CF[k], value: v }); };
  put('UniqueID', r.UniqueID); put('Agency', r.Agency || r.Customer || ''); put('Source', r.Source || ''); put('FitScore', score);
  put('LicenseType', r.SetAside_LicenseType || r.EngagementType || ''); put('SheetRowLink', SHEET_URL); put('SolicitationLink', r.Link || '');
  const val = Number(String(r.EstimatedValue || '').replace(/[^0-9.]/g, '')); if (val) put('EstimatedValue', val);
  const lines = ['**' + (r.Title || r.UniqueID) + '**', '', '- Track: ' + TRACK, '- Account: ' + (r.Agency || r.Customer || ''), '- Partner: ' + (r.Partner || ''), '- Source: ' + (r.Source || ''),
    '- Link: ' + (r.Link || ''), '- Due: ' + (due || 'n/a'), '- Est. value: ' + (r.EstimatedValue || 'n/a'), '- FitScore: ' + score,
    TRACK === 'project' ? '- Stage: ' + (r.Stage || '') + ' / ' + (r.EngagementType || '') + '\n- Next step: ' + (r.NextStep || '') : '- License/set-aside: ' + (r.SetAside_LicenseType || ''),
    '', 'Notes: ' + (r.Notes || ''), '', 'Sheet: ' + SHEET_URL + ' (UniqueID ' + r.UniqueID + ')'];
  out.push({ json: { UniqueID: r.UniqueID, name: '[' + (r.Partner || r.Source || TRACK) + '] ' + String(r.Title || r.UniqueID).slice(0, 120), content: lines.join('\n'),
    dueDateIso: due ? due + 'T17:00:00.000Z' : '', priority: score >= 85 ? 1 : score >= 70 ? 2 : 3, customFieldsJson: JSON.stringify(fields) } });
}
return out;
