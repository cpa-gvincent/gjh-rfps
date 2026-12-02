// lib/runners/index.mjs — fetch runner interface. Every source/mailbox is planned through here; the plan decides HOW (and whether) it may be fetched.
//
//   interface Runner {
//     mode: 'email' | 'api' | 'rss' | 'export' | 'browser'
//     plan(target, ctx): { allowed: boolean, reason: string, credential: { ref, env } | null }
//     fetch(target, ctx): Promise<{ messages?: Msg[], records?: {record, sourceId}[], cursor: object, counts: object }>
//   }
// Credentials are resolved at run time from a reference only: "gh:NAME"/"env:NAME" -> process.env.NAME (GitHub Actions secret);
// "n8n:<name>" -> only usable inside n8n; "vault:<name>" -> Grok Bot vault (human-mediated). Nothing is ever read from the repo or DB.
import { fetchGmail } from './gmail.mjs';
import { fetchSam } from './sam.mjs';

export function resolveCredential(ref, env = process.env, fallbackEnv) {
  const m = String(ref || '').match(/^(gh|env|n8n|vault):(.+)$/);
  if (m && (m[1] === 'gh' || m[1] === 'env')) return { ref, env: m[2], present: !!env[m[2]] };
  if (fallbackEnv) return { ref, env: fallbackEnv, present: !!env[fallbackEnv] };
  return { ref, env: null, present: false };
}
export function sourceMode(s) { return (s.fetch && s.fetch.mode) || ({ email_pattern: 'email', api: 'api', rss: 'rss', scrape: 'browser' })[s.type] || 'email'; }

export const RUNNERS = {
  email: {
    mode: 'email',
    plan(mb, { env = process.env } = {}) {
      const a = mb.actions || {};
      if (mb.status === 'disabled' || !a.enabled) return { allowed: false, reason: 'mailbox disabled for Actions' };
      if (mb.provider !== 'gmail') return { allowed: false, reason: `provider ${mb.provider} not supported in Actions yet (use n8n intake)` };
      const missing = [a.client_id_env, a.client_secret_env, a.refresh_token_env].filter((k) => !k || !env[k]);
      if (missing.length) return { allowed: false, reason: 'missing secrets: ' + missing.join(', ') };
      return { allowed: true, reason: 'gmail oauth refresh', credential: { ref: mb.credential_ref, env: a.refresh_token_env } };
    },
    fetch: (mb, ctx) => fetchGmail(mb, ctx),
  },
  api: {
    mode: 'api',
    plan(s, { env = process.env, cursor = {}, today } = {}) {
      if (s.enabled === false) return { allowed: false, reason: 'source disabled' };
      if (s.terms && !['allowed', 'export_only'].includes(s.terms.automation)) return { allowed: false, reason: 'terms: ' + s.terms.automation };
      if (s.id !== 'sam_gov') return { allowed: false, reason: 'no Actions API adapter for ' + s.id + ' yet' };
      const cred = resolveCredential(s.auth && s.auth.credential_ref, env, s.actions && s.actions.secret_env);
      if (!cred.present) return { allowed: false, reason: 'missing secret ' + (cred.env || s.actions?.secret_env) };
      const max = (s.actions && s.actions.max_calls_per_run) || 1; const budget = s.rate_limit?.budget?.[s.actions?.budget_key] ?? 1;
      const usedToday = cursor.calls_date === today ? cursor.calls_today || 0 : 0;
      if (usedToday >= budget) return { allowed: false, reason: `daily budget used (${usedToday}/${budget})` };
      return { allowed: true, reason: 'api', credential: cred, calls: Math.min(max, budget - usedToday) };
    },
    fetch: (s, ctx) => fetchSam(s, ctx),
  },
  rss: { mode: 'rss', plan: (s) => ({ allowed: false, reason: s.enabled === false ? 'source disabled' : 'rss adapter not enabled in Actions yet' }), fetch: async () => ({ messages: [], cursor: {}, counts: {} }) },
  export: { mode: 'export', plan: () => ({ allowed: false, reason: 'export files are dropped by a human / integration; see docs/BIDPRIME.md' }), fetch: async () => ({ messages: [], cursor: {}, counts: {} }) },
  browser: {
    mode: 'browser',
    // Interface stub. A Playwright worker (separate host) implements fetch later; it must log in with the referenced credential at run time,
    // honour fetch.rate_limit and stop on CAPTCHA/MFA. Refuses unless terms.automation === 'allowed' (validated in lib/registry.mjs too).
    plan(s) {
      if (s.enabled === false) return { allowed: false, reason: 'source disabled' };
      if (!(s.terms && s.terms.automation === 'allowed')) return { allowed: false, reason: 'terms do not allow browser automation' };
      return { allowed: false, reason: 'browser runner not implemented (stub)' };
    },
    async fetch() { throw new Error('browser runner not implemented'); },
  },
};
export function planFor(target, kind, ctx) { const mode = kind === 'mailbox' ? 'email' : sourceMode(target); return { mode, ...RUNNERS[mode].plan(target, ctx) }; }
