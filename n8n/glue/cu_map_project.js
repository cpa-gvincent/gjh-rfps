// Node: "Map Project Task ID" (Code).
const src = $('Select Curated (project)').all();
return $input.all().map((it, i) => ({ json: { UniqueID: (src[i] && src[i].json.UniqueID) || '', ClickUpTaskID: it.json.id || '', LastChecked: new Date().toISOString() } })).filter((x) => x.json.UniqueID && x.json.ClickUpTaskID);
