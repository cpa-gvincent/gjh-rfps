// lib/sinks/index.mjs — storage/sink adapter interface. Stores: JsonFileStore (local, default), SupabaseStore (OPB_STORE=supabase, system of record), Google Sheets (optional n8n mirror, off by default).
// A database (Postgres/Supabase/BigQuery...) is added later as another class with the same 4 methods; nothing upstream changes.
//
//   interface OpportunityStore {
//     load(track): Promise<Row[]>                 // current rows for a track
//     saveAll(track, rows): Promise<void>         // full replace (small data) — DB adapters implement as upsert by UniqueID
//     appendChanges(changes): Promise<void>       // ChangeLog rows {Timestamp, UniqueID, Track, Field, OldValue, NewValue, Source}
//     describe(): string
//   }
import fs from 'node:fs';
import path from 'node:path';
import { SupabaseStore } from './supabase_store.mjs';
export class JsonFileStore {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }
  file(n) { return path.join(this.dir, n); }
  async load(track) { const f = this.file(`${track}.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; }
  async saveAll(track, rows) { fs.writeFileSync(this.file(`${track}.json`), JSON.stringify(rows, null, 1)); }
  async appendChanges(changes) { const f = this.file('changelog.json'); const old = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []; fs.writeFileSync(f, JSON.stringify(old.concat(changes), null, 1)); }
  describe() { return `JsonFileStore(${this.dir})`; }
}
export { SupabaseStore };
export function storeFromEnv(root) {
  const kind = process.env.OPB_STORE || 'json';
  if (kind === 'json') return new JsonFileStore(path.join(root, 'data', 'store'));
  if (kind === 'supabase') return new SupabaseStore();
  throw new Error('unknown OPB_STORE ' + kind);
}
