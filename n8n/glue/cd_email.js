// Node: "Build Alert Email" (Code). Input: Merge of [changes item, reminders item]. Emits [] (nothing to send) when both are empty.
let changes = [], reminders = [], overdue = [];
for (const it of $input.all()) {
  if (it.json.kind === 'changes') changes = it.json.changes || [];
  if (it.json.kind === 'reminders') { reminders = it.json.reminders || []; overdue = it.json.overdue || []; }
}
if (!changes.length && !reminders.length && !overdue.length) return [];
const td = 'style="padding:4px 8px;border:1px solid #ddd;"';
const a = (r) => r.Link ? '<a href="' + esc(r.Link) + '">' + esc(r.Title || r.UniqueID) + '</a>' : esc(r.Title || r.UniqueID);
let h = '<div style="font-family:Arial,sans-serif;font-size:14px">';
if (changes.length) {
  h += '<h3>Changes detected (' + changes.length + ')</h3><table style="border-collapse:collapse"><tr><th ' + td + '>Opportunity</th><th ' + td + '>Field</th><th ' + td + '>Old</th><th ' + td + '>New</th><th ' + td + '>Source</th></tr>';
  for (const c of changes) h += '<tr><td ' + td + '>' + a(c) + '</td><td ' + td + '>' + esc(c.Field) + '</td><td ' + td + '>' + esc(c.OldValue) + '</td><td ' + td + '><b>' + esc(c.NewValue) + '</b></td><td ' + td + '>' + esc(c.Source) + '</td></tr>';
  h += '</table>';
}
if (reminders.length) {
  h += '<h3 style="color:#b00020">Due within ' + 3 + ' days (' + reminders.length + ')</h3><table style="border-collapse:collapse"><tr><th ' + td + '>Opportunity</th><th ' + td + '>Due</th><th ' + td + '>Days</th><th ' + td + '>Status</th><th ' + td + '>Score</th></tr>';
  for (const r of reminders) h += '<tr><td ' + td + '>' + a(r) + '</td><td ' + td + '>' + esc(r.DueDate) + '</td><td ' + td + '>' + r.days + '</td><td ' + td + '>' + esc(r.Status) + '</td><td ' + td + '>' + esc(r.FitScore) + '</td></tr>';
  h += '</table>';
}
if (overdue.length) {
  h += '<h3>Past due but still open (' + overdue.length + ') - set Closed/NoBid?</h3><ul>' + overdue.map((r) => '<li>' + a(r) + ' - was due ' + esc(r.DueDate) + ' (' + esc(r.Status) + ')</li>').join('') + '</ul>';
}
h += '<p style="color:#888">Opportunity Pipeline - change detection ' + new Date().toISOString() + '</p></div>';
const subject = '[Opp Pipeline] ' + (changes.length ? changes.length + ' change(s)' : '') + (changes.length && reminders.length ? ', ' : '') + (reminders.length ? reminders.length + ' due soon' : '') + (overdue.length && !changes.length && !reminders.length ? overdue.length + ' overdue' : '');
return [{ json: { subject, html: h, to: CONFIG.RECIPIENT } }];
