// lib/runners/gmail.mjs — Gmail REST (OAuth2 refresh token from env; never logged). Since-cursor = epoch seconds of the last successful run.
const b64 = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
export function gmailToMsg(m) {
  const h = Object.fromEntries((m.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
  let text = '', html = ''; const attachments = [];
  const walk = (p) => {
    if (!p) return;
    if (p.filename && p.body && (p.body.attachmentId || p.body.data)) attachments.push({ filename: p.filename, mime: p.mimeType, size: p.body.size || 0, attachmentId: p.body.attachmentId || null, data: p.body.data || null });
    else if (p.mimeType === 'text/plain' && p.body?.data && !text) text = b64(p.body.data).toString('utf8');
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = b64(p.body.data).toString('utf8');
    for (const c of p.parts || []) walk(c);
  };
  walk(m.payload);
  return { id: m.id, threadId: m.threadId, from: h.from || '', to: h.to || '', cc: h.cc || '', subject: h.subject || '', date: h.date || (m.internalDate ? new Date(+m.internalDate).toISOString() : ''),
    text, html, url: `https://mail.google.com/mail/u/0/#all/${m.id}`, attachments };
}
export function gmailQuery(mb, sinceEpoch, registry) {
  const parts = [];
  const intakes = new Set(mb.feeds?.intakes || []); const ids = new Set(mb.feeds?.sources || []);
  const senders = new Set();
  for (const s of registry.sources) if (s.enabled !== false && s.type === 'email_pattern' && (intakes.has(s.intake) || ids.has(s.id))) for (const p of s.match?.senders || []) senders.add(p.replace(/^@/, ''));
  if (senders.size && senders.size <= 120) parts.push('from:(' + [...senders].sort().join(' OR ') + ')');
  if (mb.query) parts.push(mb.query.replace(/newer_than:\S+/, '').trim());
  parts.push('after:' + Math.floor(sinceEpoch));
  return parts.filter(Boolean).join(' ');
}
async function token(a, env, fetchImpl) {
  const body = new URLSearchParams({ client_id: env[a.client_id_env], client_secret: env[a.client_secret_env], refresh_token: env[a.refresh_token_env], grant_type: 'refresh_token' });
  const r = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  if (!r.ok) throw new Error('gmail token refresh failed: HTTP ' + r.status);   // body may echo request details; never printed
  return (await r.json()).access_token;
}
export async function fetchGmail(mb, { env = process.env, fetchImpl = globalThis.fetch, cursor = {}, nowMs = Date.now(), registry } = {}) {
  const a = mb.actions || {};
  const since = cursor.since_epoch || Math.floor(nowMs / 1000 - (a.lookback_days_first_run || 3) * 86400);
  const tok = await token(a, env, fetchImpl);
  const H = { Authorization: 'Bearer ' + tok };
  const api = async (p) => { const r = await fetchImpl('https://gmail.googleapis.com/gmail/v1/users/me/' + p, { headers: H }); if (!r.ok) throw new Error('gmail ' + p.split('?')[0] + ' HTTP ' + r.status); return r.json(); };
  const q = gmailQuery(mb, since, registry); const ids = []; let pageToken = '';
  do {
    const d = await api('messages?maxResults=100&q=' + encodeURIComponent(q) + (pageToken ? '&pageToken=' + pageToken : ''));
    for (const m of d.messages || []) ids.push(m.id);
    pageToken = d.nextPageToken || '';
  } while (pageToken && ids.length < (a.max_messages || 200));
  const messages = [];
  for (const id of ids.slice(0, a.max_messages || 200)) messages.push(gmailToMsg(await api('messages/' + id + '?format=full')));
  const getAttachment = async (msgId, att) => att.data ? b64(att.data) : b64((await api(`messages/${msgId}/attachments/${att.attachmentId}`)).data);
  return { messages, getAttachment, cursor: { since_epoch: Math.floor(nowMs / 1000) - 600 }, counts: { fetched: messages.length }, query: q };
}
