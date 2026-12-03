// Node: "Explode ChangeLog" (Code). One output item per change -> Sheets append to ChangeLog tab.
const out = [];
for (const it of $input.all()) {
  const j = it.json;
  if (!j.UniqueID || !Array.isArray(j.changes)) continue;
  for (const c of j.changes) out.push({ json: { Timestamp: j.Timestamp, UniqueID: j.UniqueID, Field: c.Field, OldValue: c.OldValue, NewValue: c.NewValue, Source: c.Source } });
}
return out;
