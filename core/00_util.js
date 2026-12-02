// core/00_util.js — pure helpers shared by every module (n8n-portable: no imports, no Node APIs).
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
function mkIso(y, m, d) {
  y = +y; m = +m; d = +d;
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}
// first date found in a string -> 'YYYY-MM-DD' or null
function firstDate(s) {
  if (!s) return null;
  const cands = [];
  let m;
  const pats = [
    [/\b(\d{4})-(\d{2})-(\d{2})\b/, (x) => mkIso(x[1], x[2], x[3])],
    [/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/, (x) => mkIso(x[3], x[1], x[2])],
    [/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i, (x) => mkIso(x[3], MONTHS[x[1].toLowerCase()], x[2])],
    [/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/i, (x) => mkIso(x[3], MONTHS[x[2].toLowerCase()], x[1])],
  ];
  for (const [re, fn] of pats) { m = re.exec(s); if (m) { const iso = fn(m); if (iso) cands.push([m.index, iso]); } }
  if (!cands.length) return null;
  cands.sort((a, b) => a[0] - b[0]);
  return cands[0][1];
}
// due date near a deadline keyword; falls back to null
function parseDueDate(text) {
  if (!text) return null;
  const re = /(offers? due|quotes? due|responses? due|due(?:\s+date)?|deadline|closing(?:\s+date)?|closes?|submit(?:ted)?\s+by|no later than|NLT|must be received by|respond by|response date)/gi;
  let m;
  while ((m = re.exec(text))) {
    const iso = firstDate(text.slice(m.index + m[0].length, m.index + m[0].length + 100));
    if (iso) return iso;
  }
  return null;
}
function normDate(v) { // Sheet/ISO/US date -> 'YYYY-MM-DD' or ''
  if (!v) return '';
  const s = String(v).trim();
  return firstDate(s) || '';
}
function todayIso() { return new Date().toISOString().slice(0, 10); }
function daysUntil(iso) {
  if (!iso) return null;
  const a = Date.parse(iso + 'T00:00:00Z'), b = Date.parse(todayIso() + 'T00:00:00Z');
  return Math.round((a - b) / 86400000);
}
function parseSolNumbers(text) {
  const out = new Set();
  const t = String(text || '');
  let m;
  const re1 = /\b[0-9A-Z]{4,8}-?\d{2}-?[A-Z]-?[0-9A-Z]{3,6}\b/g;  // 36C10B26Q0123, W91QUZ-26-Q-0012, 47QTCA26Q0001
  while ((m = re1.exec(t))) { if (/\d/.test(m[0]) && /[A-Z]/.test(m[0]) && m[0].length >= 10) out.add(m[0]); }
  const re2 = /\b(?:RFQ|RFP|RFI|IFB)[\s#:\-]*(\d{5,})\b/gi;        // eBuy RFQ1234567
  while ((m = re2.exec(t))) out.add(('RFQ' + m[1]).toUpperCase());
  const re3 = /\bsolicitation\s*(?:no\.?|number|#)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-_.]{4,30})/gi;
  while ((m = re3.exec(t))) out.add(m[1].toUpperCase().replace(/[.,;]+$/, ''));
  return [...out].slice(0, 5);
}
function parseValue(text) {
  const re = /(?:estimated (?:total )?value|ceiling|not[- ]to[- ]exceed|NTE|budget|value of|total value)[^$\n]{0,40}\$\s?([\d,]+(?:\.\d+)?)\s?(million|mm|m|thousand|k|billion|b)?/i;
  const m = re.exec(text || '');
  if (!m) return null;
  let v = parseFloat(m[1].replace(/,/g, ''));
  const u = (m[2] || '').toLowerCase();
  if (u === 'million' || u === 'mm' || u === 'm') v *= 1e6; else if (u === 'thousand' || u === 'k') v *= 1e3; else if (u === 'billion' || u === 'b') v *= 1e9;
  return Math.round(v);
}
function senderMatch(addr, list) {
  addr = String(addr || '').toLowerCase();
  const dom = addr.split('@')[1] || '';
  return list.some((p) => {
    p = p.toLowerCase();
    if (p.startsWith('@')) { const d = p.slice(1); return dom === d || dom.endsWith('.' + d); }
    if (p.includes('@')) return addr === p;
    return dom === p || dom.endsWith('.' + p);
  });
}
function detectSetAside(text) {
  const t = String(text || '');
  if (/service[- ]disabled veteran|sdvosb/i.test(t)) return 'SDVOSBC';
  if (/hubzone/i.test(t)) return 'HZC';
  if (/8\s?\(a\)/i.test(t)) return '8A';
  if (/economically disadvantaged women|edwosb/i.test(t)) return 'EDWOSB';
  if (/women[- ]owned|wosb/i.test(t)) return 'WOSB';
  if (/total small business|small business set[- ]aside|\bSBA\b/i.test(t)) return 'SBA';
  if (/full and open|full & open|unrestricted/i.test(t)) return '';
  return null; // unknown
}
function stripHtml(h) { return String(h || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); }
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

// ---- portal helpers (from legacy portal_parse.js) ----
const pad = (n) => String(n).padStart(2, '0');
function iso(y, m, d) { y=+y; m=+m; d=+d; if (y<100) y+=2000; if (y<2000||y>2100||m<1||m>12||d<1||d>31) return ''; return y+'-'+pad(m)+'-'+pad(d); }
function dateOf(s) {            // first date in a string -> YYYY-MM-DD or ''
  if (!s) return '';
  let m;
  if ((m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) return iso(m[1], m[2], m[3]);
  if ((m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/))) return iso(m[3], m[1], m[2]);
  if ((m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i))) return iso(m[3], MONTHS[m[1].toLowerCase()], m[2]);
  if ((m = s.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/i))) return iso(m[3], MONTHS[m[2].toLowerCase()], m[1]);
  return '';
}
function strip(html) {
  return String(html || '').replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t\u00a0\u200c\u200b\u034f]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
function addr(from) {
  if (!from) return '';
  if (typeof from === 'string') return from.toLowerCase();
  const v = from.value && from.value[0]; return ((v && v.address) || from.text || '').toLowerCase();
}
function fromText(from) { return typeof from === 'string' ? from : (from && (from.text || (from.value && from.value[0] && from.value[0].name))) || ''; }
function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); }
function slug(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 24); }
function clean(s) { return String(s || '').replace(/^(re|fw|fwd):\s*/i, '').replace(/\s+/g, ' ').trim(); }
function after(text, label, stop) {   // text after "Label:" up to next label-ish boundary
  const re = new RegExp(label + '\\s*:?\\s*([\\s\\S]*?)(?=' + (stop || '\\n|$') + ')', 'i'); const m = text.match(re); return m ? m[1].trim() : '';
}
const nowIso = () => new Date().toISOString();
function re(src, flags) { if (!src) return null; if (src instanceof RegExp) return src; return new RegExp(src, flags == null ? 'i' : flags); }
function addrList(v) { // Gmail node / connector "to" field -> [lowercase addresses]
  if (!v) return [];
  if (Array.isArray(v)) return v.flatMap(addrList);
  if (typeof v === 'object') return (v.value || []).map((x) => String(x.address || '').toLowerCase()).filter(Boolean).concat(v.text ? addrList(v.text) : []);
  return (String(v).match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi) || []).map((x) => x.toLowerCase());
}
function senderAddr(from) { const a = addrList(from); return a[0] || (typeof from === 'string' ? from.toLowerCase() : ''); }
function msgDateIso(d) { const t = Date.parse(String(d || '').replace(/\s*\([^)]*\)\s*$/, '')); return isNaN(t) ? '' : new Date(t).toISOString(); }
function usDate(s) { const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? mkIso(m[3], m[1], m[2]) || '' : ''; }
function field(text, label) { const m = String(text || '').match(new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*([^\\n]+)', 'i')); return m ? m[1].trim() : ''; }
function fill(tpl, vars) { return String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k]))); }
