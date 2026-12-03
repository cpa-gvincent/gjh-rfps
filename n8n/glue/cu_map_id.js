// Node: "Map Task ID" (Code). Pairs ClickUp create results with the rows they were created from (same order).
const src = $('Select Curated Without Task').all();
return $input.all().map((it, i) => ({ json: { UniqueID: (src[i] && src[i].json.UniqueID) || '', ClickUpTaskID: it.json.id || '', LastChecked: new Date().toISOString() } })).filter((x) => x.json.UniqueID && x.json.ClickUpTaskID);
