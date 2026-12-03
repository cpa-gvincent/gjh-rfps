// Read-only list views over Supabase (PostgREST + Auth REST), no framework/bundler. Values are rendered as text (never innerHTML).
import { parseAuthCallback, stripAuthCallbackUrl } from './auth-callback.js';
const C = window.RFPS_CONFIG || {};
const SESSION_KEY = 'rfps.session';
const COLS = {
  licenses: { table: 'opportunities_license', open: 'v_licenses_open', cols: [['due_date', 'Due'], ['title', 'Title'], ['agency', 'Agency'], ['partner_id', 'Partner'], ['fit_score', 'Score'], ['status', 'Status'], ['source', 'Source']], order: 'due_date.asc.nullslast' },
  projects: { table: 'projects', open: 'v_projects_open', cols: [['last_activity', 'Last activity'], ['title', 'Title'], ['customer', 'Customer'], ['partner_id', 'Partner'], ['stage', 'Stage'], ['fit_score', 'Score'], ['status', 'Status']], order: 'last_activity.desc.nullslast' },
};
COLS.pipeline = { table: 'v_pipeline_6mo', open: 'v_pipeline_6mo', cols: [['due_date', 'Due'], ['title', 'Title'], ['org', 'Agency / customer'], ['track', 'Track'], ['priority', 'Priority'], ['next_action', 'Next action'], ['documents', 'Docs']], order: 'month_bucket.asc,priority.desc' };
const SRC_SELECT = 'id,name,type,platform,state,health,last_checked,registration_required,registration_url,url,final_url,credential_ref,enabled,access,owner,health_reason';
const CAT_LABEL = { solicitation: 'Solicitation', amendment: 'Amendments', q_and_a: 'Q&A', pricing: 'Pricing', specs_sow: 'Specs / SOW', forms_certs: 'Forms & certs', submission: 'Our submission', award: 'Award', correspondence: 'Correspondence', other: 'Other' };
let tab = 'licenses'; let rows = [];
const $ = (id) => document.getElementById(id);
const session = () => { try { return JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch { return null; } };
const isHttps = (u) => /^https:\/\//.test(u || '');
function extLink(href, text) { const a = document.createElement('a'); a.href = href; a.rel = 'noopener noreferrer'; a.target = '_blank'; a.textContent = text; return a; }
function fmtTs(s) {
  if (!s) return '';
  const d = new Date(s); if (Number.isNaN(+d)) return String(s).slice(0, 16);
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d);
}
function fillSelect(id, values) {
  const sel = $(id); const keep = sel.value;
  const opts = [...new Set(values.filter(Boolean))].sort();
  sel.replaceChildren(new Option('All', ''), ...opts.map((v) => new Option(v, v)));
  sel.value = opts.includes(keep) ? keep : '';
}

async function auth(path, body) {
  const r = await fetch(`${C.supabaseUrl}/auth/v1/${path}`, { method: 'POST', headers: { apikey: C.supabaseAnonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = j.msg || j.error_description || j.message || (typeof j.error === 'string' ? j.error : '') || r.statusText || 'Sign-in failed';
    throw new Error(msg);
  }
  return j;
}
async function consumeAuthCallback() {
  const result = parseAuthCallback(window.location);
  if (result.kind === 'none') return;
  if (window.history?.replaceState) window.history.replaceState({}, document.title, stripAuthCallbackUrl(window.location.href));
  if (result.kind === 'error') { const m = $('login-msg'); if (m) m.textContent = result.message; return; }
  if (result.kind === 'session') { sessionStorage.setItem(SESSION_KEY, JSON.stringify(result.session)); return; }
  if (result.kind === 'verify') {
    try { const sess = await auth('verify', { type: result.type, token_hash: result.token_hash }); sessionStorage.setItem(SESSION_KEY, JSON.stringify(sess)); }
    catch (err) { const m = $('login-msg'); if (m) m.textContent = err.message; }
  }
}
async function api(path) {
  const s = session(); if (!s) throw new Error('signed out');
  const r = await fetch(`${C.supabaseUrl}/rest/v1/${path}`, { headers: { apikey: C.supabaseAnonKey, Authorization: `Bearer ${s.access_token}`, 'Accept-Profile': C.schema || 'rfps' } });
  if (r.status === 401) { sessionStorage.removeItem(SESSION_KEY); show(); throw new Error('session expired'); }
  if (!r.ok) throw new Error('load failed: ' + r.status); return r.json();
}
async function signedUrl(path) {   // short-lived link to a private object in rfp-docs (Storage RLS: allowlisted users only)
  if (viewerMode) {
    const j = await apiViewer('doc-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) });
    return j.url;
  }
  const s = session(); const bucket = C.docsBucket || 'rfp-docs';
  const r = await fetch(`${C.supabaseUrl}/storage/v1/object/sign/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST',
    headers: { apikey: C.supabaseAnonKey, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 300 }) });
  if (!r.ok) throw new Error('link failed: ' + r.status);
  const j = await r.json(); const u = j.signedURL || j.signedUrl || '';
  return u.startsWith('http') ? u : `${C.supabaseUrl}/storage/v1${u}`;
}
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
async function openDocs(r) {
  $('docs').hidden = false; $('docs-title').textContent = 'Documents — ' + (r.title || r.unique_id); $('docs-msg').textContent = 'Loading…';
  $('docs-body').replaceChildren(); $('details-body').replaceChildren();
  const id = encodeURIComponent(r.unique_id);
  try {
    const [docs, details] = await Promise.all(viewerMode ? [
      apiViewer(`documents?unique_id=${id}`),
      apiViewer(`details?unique_id=${id}`),
    ] : [
      api(`documents?select=id,category,filename,version,storage_provider,storage_path,source_url,fetched_at&unique_id=eq.${id}&order=category,filename,version.desc`),
      api(`opportunity_details?select=category,data,updated_at&unique_id=eq.${id}&order=category`)]);
    $('docs-msg').textContent = docs.length ? `${docs.length} document(s)` : 'No documents captured yet.';
    const byCat = {}; for (const d of docs) (byCat[d.category] ||= []).push(d);
    for (const cat of Object.keys(CAT_LABEL)) if (byCat[cat]) {
      const box = el('section', null, 'doc-cat'); box.append(el('h3', CAT_LABEL[cat] + ` (${byCat[cat].length})`)); const ul = el('ul');
      for (const d of byCat[cat]) {
        const li = el('li'); const b = el('button', `${d.filename} v${d.version}`, 'linkish'); b.type = 'button';
        b.addEventListener('click', async () => {
          try { const u = d.storage_provider === 'external_link' ? d.source_url : await signedUrl(d.storage_path); if (/^https:\/\//.test(u)) window.open(u, '_blank', 'noopener,noreferrer'); }
          catch (e) { $('docs-msg').textContent = e.message; }
        });
        li.append(b, el('span', ' ' + String(d.fetched_at || '').slice(0, 10), 'muted')); ul.append(li);
      }
      box.append(ul); $('docs-body').append(box);
    }
    for (const det of details) for (const [k, v] of Object.entries(det.data || {})) { $('details-body').append(el('dt', `${det.category}: ${k}`), el('dd', typeof v === 'string' ? v : JSON.stringify(v))); }
  } catch (e) { $('docs-msg').textContent = e.message; }
}
const configured = () => /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(C.supabaseUrl || '') && !/^REPLACE/.test(C.supabaseAnonKey || '') && (C.supabaseAnonKey || '').length > 20;
let viewerMode = false;
// Guests who already passed Cloudflare Access call /api/me, then the list endpoints, and skip OTP.
// credentials: 'same-origin' sends the Access cookie automatically.
async function apiViewer(path, opts = {}) {
  const r = await fetch('/api/' + String(path).replace(/^\//, ''), {
    method: opts.method || 'GET', headers: opts.headers, body: opts.body, credentials: 'same-origin',
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j.error || (r.status === 401 ? 'Sign-in required' : 'load failed: ' + r.status));
    err.status = r.status;
    if (r.status === 401) viewerMode = false;
    throw err;
  }
  return j;
}
function viewerListPath() {
  if (tab === 'sources') return 'sources';
  if (tab === 'pipeline') return 'pipeline';
  if (tab === 'projects') return 'projects';   // open view only; licenses honor Open only
  return $('open-only').checked ? 'licenses' : 'licenses?open_only=0';
}
async function show() {
  viewerMode = false;
  const s = session();
  if (s && configured()) {
    $('notconfigured').hidden = true; $('login').hidden = true; $('list').hidden = false;
    $('who').textContent = s.user?.email || '';
    load();
    return;
  }
  let viewerError = null;
  try {
    const me = await apiViewer('me');
    if (me?.email) {
      viewerMode = true;
      $('notconfigured').hidden = true; $('login').hidden = true; $('list').hidden = false;
      $('who').textContent = me.email;
      load();
      return;
    }
  } catch (err) { viewerError = err; }
  const apiAnswered = viewerError && (viewerError.status === 401 || viewerError.status === 403 || viewerError.status === 503);
  if (!configured() && !apiAnswered) {
    $('login').hidden = true; $('list').hidden = true; $('notconfigured').hidden = false; $('who').textContent = '';
    return;
  }
  $('notconfigured').hidden = true; $('login').hidden = false; $('list').hidden = true; $('who').textContent = '';
  if (viewerError?.status === 403) {
    const m = $('login-msg');
    if (m && !m.textContent) m.textContent = viewerError.message;
  }
}
function setTabUi() {
  const src = tab === 'sources';
  $('opp-filters').hidden = src; $('src-filters').hidden = !src; $('src-help').hidden = !src;
}
async function load() {
  setTabUi();
  if (tab === 'sources') return loadSources();
  const t = COLS[tab];
  try {
    if (viewerMode) rows = await apiViewer(viewerListPath());
    else {
      const src = $('open-only').checked ? t.open : t.table;
      const select = ['unique_id', 'link', ...(tab === 'pipeline' ? ['month_bucket'] : []), ...t.cols.map(([c]) => c)].join(',');
      rows = await api(`${src}?select=${select}&order=${t.order}&limit=2000`);
    }
  } catch (e) { $('count').textContent = e.message; rows = []; }
  const partners = [...new Set(rows.map((r) => r.partner_id).filter(Boolean))].sort();
  const sel = $('partner'); const keep = sel.value; sel.replaceChildren(new Option('All', ''), ...partners.map((p) => new Option(p, p))); sel.value = partners.includes(keep) ? keep : '';
  render();
}
async function loadSources() {
  // rfps.sources is already selectable by allowlisted authenticated users (0001 policy read_sources + GRANT SELECT). credential_ref is a NAME only.
  try {
    rows = viewerMode ? await apiViewer('sources') : await api(`sources?select=${SRC_SELECT}&order=name.asc&limit=5000`);
  } catch (e) { $('count').textContent = e.message; rows = []; }
  fillSelect('src-platform', rows.map((r) => r.platform || r.type));
  fillSelect('src-health', rows.map((r) => r.health));
  render();
}
function headRow(t) {
  const hr = el('tr');
  if (tab === 'sources') {
    for (const label of ['Name', 'Platform', 'State', 'Health', 'Last checked', 'Registration', 'Open listing', 'Register / log in', 'Credential']) hr.append(el('th', label));
    return hr;
  }
  for (const [, label] of t.cols) hr.append(el('th', label));
  hr.append(el('th', 'Open'));
  hr.append(el('th', ''));
  return hr;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function render() {
  if (tab === 'sources') return renderSources();
  const t = COLS[tab]; const q = $('q').value.trim().toLowerCase(); const p = $('partner').value;
  const vis = rows.filter((r) => (!p || r.partner_id === p) && (!q || t.cols.some(([c]) => String(r[c] ?? '').toLowerCase().includes(q))));
  $('grid').hidden = tab === 'pipeline'; $('pipeline').hidden = tab !== 'pipeline';
  if (tab === 'pipeline') {
    const groups = new Map(); for (const r of vis) { const k = r.month_bucket || 'undated'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    $('pipeline').replaceChildren(...[...groups.keys()].sort((a, b) => (a === 'undated') - (b === 'undated') || a.localeCompare(b)).map((k) => {
      const sec = el('section', null, 'month'); const label = k === 'undated' ? 'Undated (active)' : `${MONTHS[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
      sec.append(el('h2', `${label} — ${groups.get(k).length}`));
      const tbl = el('table'); const th = el('thead'); th.append(headRow(t)); const tb = el('tbody'); tb.append(...groups.get(k).map((r) => rowEl(t, r))); tbl.append(th, tb); sec.append(tbl);
      return sec;
    }));
    $('count').textContent = `${vis.length} in the next 6 months`; return;
  }
  $('thead').replaceChildren(headRow(t));
  $('tbody').replaceChildren(...vis.map((r) => rowEl(t, r)));
  $('count').textContent = `${vis.length} of ${rows.length}`;
}
function renderSources() {
  const q = $('src-q').value.trim().toLowerCase(); const plat = $('src-platform').value; const health = $('src-health').value;
  const needReg = $('src-reg').checked; const enOnly = $('src-enabled').checked;
  const vis = rows.filter((r) => {
    if (enOnly && !r.enabled) return false;
    if (needReg && !r.registration_required) return false;
    if (health && r.health !== health) return false;
    if (plat && (r.platform || r.type) !== plat) return false;
    if (q) {
      const blob = [r.name, r.platform, r.state, r.owner, r.type, r.access, r.credential_ref, r.url, r.final_url].join(' ').toLowerCase();
      if (!blob.includes(q)) return false;
    }
    return true;
  });
  $('grid').hidden = false; $('pipeline').hidden = true;
  $('thead').replaceChildren(headRow());
  $('tbody').replaceChildren(...vis.map(sourceRow));
  $('count').textContent = `${vis.length} of ${rows.length} sources`;
}
function sourceRow(r) {
  const tr = document.createElement('tr');
  tr.append(el('td', r.name || r.id));
  tr.append(el('td', r.platform || r.type || ''));
  tr.append(el('td', r.state || ''));
  const hd = el('td'); const pill = el('span', r.health || (r.type && r.type !== 'scrape' ? r.type : '—'), r.health ? 'health health-' + r.health : 'muted-cell');
  if (r.health_reason) pill.title = r.health_reason;
  hd.append(pill); tr.append(hd);
  tr.append(el('td', fmtTs(r.last_checked)));
  tr.append(el('td', r.registration_required ? 'Yes' : 'No'));
  const listTd = el('td'); const listing = isHttps(r.final_url) ? r.final_url : r.url;
  if (isHttps(listing)) listTd.append(extLink(listing, 'Open listing')); else listTd.className = 'muted-cell';
  tr.append(listTd);
  const regTd = el('td');
  if (isHttps(r.registration_url)) regTd.append(extLink(r.registration_url, 'Register / log in')); else { regTd.className = 'muted-cell'; regTd.textContent = r.registration_required ? 'See listing' : ''; }
  tr.append(regTd);
  tr.append(el('td', r.credential_ref || '', r.credential_ref ? '' : 'muted-cell'));   // name only, never a secret
  return tr;
}
function rowEl(t, r) {
  const today = new Date().toISOString().slice(0, 10);
  const tr = document.createElement('tr');
  for (const [c] of t.cols) {
    const td = document.createElement('td'); const v = r[c] ?? '';
    if (c === 'title' && isHttps(r.link)) td.append(extLink(r.link, v));
    else td.textContent = v;
    if (c === 'due_date' && v) { const days = (Date.parse(v) - Date.parse(today)) / 864e5; if (days >= 0 && days <= 14) td.className = 'soon'; }
    tr.append(td);
  }
  const openTd = el('td');
  if (isHttps(r.link)) openTd.append(extLink(r.link, 'Open'));
  tr.append(openTd);
  const db = el('button', 'Documents', 'linkish'); db.type = 'button'; db.addEventListener('click', () => openDocs(r)); const td = el('td'); td.append(db); tr.append(td);
  return tr;
}
let pendingEmail = '';
document.addEventListener('DOMContentLoaded', async () => {
  $('otp-request').addEventListener('submit', async (e) => {
    e.preventDefault(); pendingEmail = new FormData(e.target).get('email').trim().toLowerCase();
    try { await auth('otp', { email: pendingEmail, create_user: false }); $('otp-verify').hidden = false; $('login-msg').textContent = 'Check your email for the code, or click the link in the email.'; }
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
  const adminBtn = $('admin-signin-toggle');
  adminBtn.setAttribute('aria-label', 'Admin sign-in');
  adminBtn.addEventListener('click', () => {
    const box = $('admin-signin');
    box.hidden = !box.hidden;
    adminBtn.setAttribute('aria-expanded', String(!box.hidden));
  });
  $('docs-close').addEventListener('click', () => { $('docs').hidden = true; });
  $('q').addEventListener('input', render); $('partner').addEventListener('change', render); $('open-only').addEventListener('change', load);
  $('src-q').addEventListener('input', render); $('src-platform').addEventListener('change', render);
  $('src-health').addEventListener('change', render); $('src-reg').addEventListener('change', render); $('src-enabled').addEventListener('change', render);
  await consumeAuthCallback();
  show();
});
