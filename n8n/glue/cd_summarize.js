// Node: "Summarize Changes" (Code). ALWAYS emits exactly one item so the Merge node can fire.
const changes = [];
for (const it of $input.all()) {
  const j = it.json;
  if (!j.UniqueID || !Array.isArray(j.changes)) continue;
  for (const c of j.changes) changes.push({ UniqueID: j.UniqueID, Title: j.Title, Link: j.Link, DueDate: j.DueDate, ...c });
}
return [{ json: { kind: 'changes', changes } }];
