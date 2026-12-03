// core/20_route.js — message -> source (registry lookup). Adding a site = adding sources/<id>.json; no code change.
function patternSpecificity(p) { p = String(p).toLowerCase(); return p.includes('@') && !p.startsWith('@') ? 3 : p.startsWith('@') ? 2 : 1; }
function toMsgCtx(j) {
  const html = j.html || j.textAsHtml || '';
  const text = (j.text && String(j.text).trim()) ? String(j.text) : strip(html);
  return { from: senderAddr(j.from), fromRaw: j.from, to: addrList(j.to).concat(addrList(j.cc)), subject: j.subject || '', text, html,
    id: j.id || j.messageId || '', threadId: j.threadId || j.thread_id || '', date: j.date || j.internalDate || '', url: j.url || '' };
}
function routeMessage(c, opts) {
  opts = opts || {};
  const g = REGISTRY.pipeline.global_filters || {};
  if (senderMatch(c.from, g.always_drop_senders || [])) return { source: null, reason: 'global drop: ' + c.from };
  let best = null, bestScore = 0;
  for (const s of enabledSources((s) => s.type === 'email_pattern' && (!opts.intake || [].concat(opts.intake).includes(s.intake)))) {
    const m = s.match || {};
    if (m.exclude_senders && senderMatch(c.from, m.exclude_senders)) continue;
    if (m.subject_exclude_re && re(m.subject_exclude_re).test(c.subject)) continue;
    let sc = 0;
    for (const p of m.senders || []) if (senderMatch(c.from, [p])) sc = Math.max(sc, patternSpecificity(p));
    // GJH-sent mail to a partner domain belongs to that partner's project thread
    if (!sc && m.include_from_gjh_to_domain && senderMatch(c.from, ['@gjh-inc.com'])) {
      const doms = (m.senders || []).filter((p) => p.includes('@')).map((p) => p.split('@')[1]).filter(Boolean);
      if (c.to.some((a) => doms.some((d) => a.endsWith('@' + d) || a.endsWith('.' + d)))) sc = 2.5;   // beats generic @gjh-inc.com
      else if (m.from_gjh_subject_re && re(m.from_gjh_subject_re).test(c.subject)) sc = 2.4;
    }
    if (!sc) continue;
    if (m.subject_re && !re(m.subject_re).test(c.subject)) continue;
    sc += (5 - (s.priority || 3)) * 0.01;
    if (sc > bestScore) { best = s; bestScore = sc; }
  }
  return best ? { source: best, reason: 'matched ' + best.id } : { source: null, reason: 'no source matched ' + c.from };
}
