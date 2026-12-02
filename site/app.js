// Read-only list views over Supabase (PostgREST + Auth REST), no framework/bundler. Values are rendered as text (never innerHTML).
const C = window.RFPS_CONFIG || {};
const SESSION_KEY = 'rfps.session';
const COLS = {
  licenses: { table: 'opportunities_license', open: 'v_licenses_open', cols: [['due_date', 'Due'], ['title', 'Title'], ['agency', 'Agency'], ['partner_id', 'Partner'], ['fit_score', 'Score'], ['status', 'Status'], ['source', 'Source']], order: 'due_date.asc.nullslast' },
  projects: { table: 'projects', open: 'v_projects_open', cols: [['last_activity', 'Last activity'], ['title', 'Title'], ['customer', 'Customer'], ['partner_id', 'Partner'], ['stage', 'Stage'], ['fit_score', 'Score'], ['status', 'Status']], order: 'last_activity.desc.nullslast' },
};
let tab = 'licenses'; let rows = [];
const $ = (id) => document.getElementById(id);
const session = () => { try { return JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch { return null; } };

async function auth(path, body) {
  const r = await fetch(`${C.supabaseUrl}/auth/v1/${path}`, { method: 'POST', headers: { apikey: C.supabaseAnonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.msg || j.error_description || 'Sign-in failed'); return j;
}
async function api(path) {
  const s = session(); if (!s) throw new Error('signed out');
  const r = await fetch(`${C.supabaseUrl}/rest/v1/${path}`, { headers: { apikey: C.supabaseAnonKey, Authorization: `Bearer ${s.access_token}`, 'Accept-Profile': C.schema || 'rfps' } });
  if (r.status === 401) { sessionStorage.removeItem(SESSION_KEY); show(); throw new Error('session expired'); }
  if (!r.ok) throw new Error('load failed: ' + r.status); return r.json();
}
const configured = () => /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(C.supabaseUrl || '') && !/^REPLACE/.test(C.supabaseAnonKey || '') && (C.supabaseAnonKey || '').length > 20;
function show() {
  if (!configured()) { $('login').hidden = true; $('list').hidden = true; $('notconfigured').hidden = false; return; }
  const s = session(); $('login').hidden = !!s; $('list').hidden = !s; $('who').textContent = s ? s.user?.email || '' : '';
  if (s) load();
}
async function load() {
  const t = COLS[tab]; const src = $('open-only').checked ? t.open : t.table;
  const select = ['unique_id', 'link', ...t.cols.map(([c]) => c)].join(',');
  try { rows = await api(`${src}?select=${select}&order=${t.order}&limit=2000`); } catch (e) { $('count').textContent = e.message; rows = []; }
  const partners = [...new Set(rows.map((r) => r.partner_id).filter(Boolean))].sort();
  const sel = $('partner'); const keep = sel.value; sel.replaceChildren(new Option('All', ''), ...partners.map((p) => new Option(p, p))); sel.value = partners.includes(keep) ? keep : '';
  render();
}
function render() {
  const t = COLS[tab]; const q = $('q').value.trim().toLowerCase(); const p = $('partner').value;
  const vis = rows.filter((r) => (!p || r.partner_id === p) && (!q || t.cols.some(([c]) => String(r[c] ?? '').toLowerCase().includes(q))));
  const hr = document.createElement('tr'); for (const [, label] of t.cols) { const th = document.createElement('th'); th.textContent = label; hr.append(th); }
  $('thead').replaceChildren(hr);
  const today = new Date().toISOString().slice(0, 10);
  $('tbody').replaceChildren(...vis.map((r) => {
    const tr = document.createElement('tr');
    for (const [c] of t.cols) {
      const td = document.createElement('td'); const v = r[c] ?? '';
      if (c === 'title' && /^https:\/\//.test(r.link || '')) { const a = document.createElement('a'); a.href = r.link; a.rel = 'noopener noreferrer'; a.target = '_blank'; a.textContent = v; td.append(a); }
      else td.textContent = v;
      if (c === 'due_date' && v) { const days = (Date.parse(v) - Date.parse(today)) / 864e5; if (days >= 0 && days <= 14) td.className = 'soon'; }
      tr.append(td);
    }
    return tr;
  }));
  $('count').textContent = `${vis.length} of ${rows.length}`;
}
let pendingEmail = '';
document.addEventListener('DOMContentLoaded', () => {
  $('otp-request').addEventListener('submit', async (e) => {
    e.preventDefault(); pendingEmail = new FormData(e.target).get('email').trim().toLowerCase();
    try { await auth('otp', { email: pendingEmail, create_user: false }); $('otp-verify').hidden = false; $('login-msg').textContent = 'Check your email for the code.'; }
    catch (err) { $('login-msg').textContent = err.message; }
  });
  $('otp-verify').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const s = await auth('verify', { type: 'email', email: pendingEmail, token: new FormData(e.target).get('token').trim() }); sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); show(); }
    catch (err) { $('login-msg').textContent = err.message; }
  });
  for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => {
    tab = b.dataset.tab; for (const x of document.querySelectorAll('[data-tab]')) x.setAttribute('aria-pressed', String(x === b)); load();
  });
  $('q').addEventListener('input', render); $('partner').addEventListener('change', render); $('open-only').addEventListener('change', load);
  show();
});
