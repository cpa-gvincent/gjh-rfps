// core/10_parsers.js — parser registry. A source config names its parser (sources/<id>.json -> "parser").
// Signature: (ctx, source) -> [records]; ctx = {from, fromRaw, to, subject, text, html, id, date, url}. Return [] for non-opportunities.
// Portal parsers below are carried over from v1; each has a synthetic fixture in tests/fixtures/synthetic.mjs.
// ---------- parsers: (ctx) -> [records]; ctx = {from, subject, text, html, id, date, link0} ----------
const PARSERS = {}; const P = PARSERS;

P.wvoasis = (c) => {           // notifications@wvoasis.gov
  const m = c.subject.match(/SOLICITATION\s*<\s*([A-Z]+)\s+(\d{4})\s+([A-Z0-9]+)\s*,\s*Amendment\s+(\d+)\s*>/i); if (!m) return [];
  const [, type, dept, docId, amd] = m;
  const desc = (c.text.match(/Description:\s*([\s\S]*?)(?:Click here|The following commodities|$)/i) || [,''])[1].replace(/\s+/g, ' ').trim();
  const link = (c.html.match(/href="([^"]*wvoasis\.gov[^"]*)"/i) || c.text.match(/(https?:\/\/[^\s"<>]*wvoasis\.gov[^\s"<>]*)/i) || [,''])[1].replace(/&amp;/g, '&');
  const com = (c.text.match(/commodities[^:\n]*?(?:\n|:|\s)+(\d{8}[^\n]*)/i) || [,''])[1].trim();
  return [{ UniqueID: `WVOASIS-${type}-${dept}-${docId}`, Title: desc || `${type} ${dept} ${docId}`, Agency: `WV Dept ${dept}`, Source: 'Portal:wvOASIS', Link: link, PostedDate: dateOf(c.date), DueDate: '', NAICS_Keywords: com, Notes: `Sol#:${type} ${dept} ${docId}; Amendment:${amd}; due date not in email - open link (public VSS view)`, _amend: +amd }];
};

P.commbuys = (c) => {          // notifications@mail.commbuys.com  (TO is empty/BCC -> never filter on to:)
  if (/is Closed/i.test(c.subject)) { const n = c.subject.match(/Bid #\s*(BD-[\w-]+)/i); return n ? [{ UniqueID: 'COMMBUYS-' + n[1], Title: '', Source: 'Portal:COMMBUYS', _close: 'Closed' }] : []; }
  if (/Canceled/i.test(c.subject)) { const n = c.subject.match(/Bid #\s*(BD-[\w-]+)/i); return n ? [{ UniqueID: 'COMMBUYS-' + n[1], Title: '', Source: 'Portal:COMMBUYS', _close: 'Canceled' }] : []; }
  const num = (c.text.match(/BID SOLICITATION NUMBER:\s*(BD-[\w-]+)/i) || c.subject.match(/Bid #\s*(BD-[\w-]+)/i) || [,''])[1]; if (!num) return [];
  const desc = (c.text.match(/BID SOLICITATION DESCRIPTION:\s*(.+)/i) || [,c.subject.replace(/^.*?,\s*/, '')])[1].trim();
  const open = dateOf((c.text.match(/OPENING DATE:\s*(.+)/i) || [,''])[1]);
  const ent = dateOf((c.text.match(/ENTERED DATE:\s*(.+)/i) || [,''])[1]);
  const org = (c.text.match(/that the (.+?) has posted/i) || [,'Commonwealth of Massachusetts'])[1];
  return [{ UniqueID: 'COMMBUYS-' + num, Title: desc, Agency: org, Source: 'Portal:COMMBUYS', Link: 'https://www.commbuys.com/bso/external/bidAck.sda?bidId=' + num, PostedDate: ent || dateOf(c.date), DueDate: open, Notes: `Sol#:${num};` }];
};

P.planetbids = (c) => {        // customercare@planetbids.com  "Opportunity Alert: <title> (<bidNo>)"
  if (!/^Opportunity Alert:/i.test(c.subject)) return [];
  const t = c.text.replace(/\s+/g, ' ');
  const tm = [...t.matchAll(/Title\s*:\s*((?:(?!Title\s*:).)+?)\s+Posted\s*:/gi)]; const title = (tm.length ? tm[tm.length - 1][1] : c.subject.replace(/^Opportunity Alert:\s*/i, '')).trim();
  const posted = dateOf((t.match(/Posted\s*:\s*(.+?)\s+(?:Submission )?(?:Due|Closing)/i) || [,''])[1]);
  const due = dateOf((t.match(/(?:Submission )?Due Date\s*:\s*(.+?)(?:\s+Please visit|\s+Notified|$)/i) || [,''])[1]);
  const cats = [...t.matchAll(/\b(\d{6})\s*-\s*([A-Za-z][^\d]{3,60}?)(?=\s+\d{6}\s*-|\s*$|\s+This is)/g)].map((x) => x[1]).slice(0, 8).join(', ');
  const lm = (c.html + c.text).match(/planetbids\.com\/portal\/(\d+)\/bo\/bo-detail\/(\d+)/i); if (!lm) return [];
  const solno = (c.subject.match(/\(([^()]+)\)\s*$/) || [,''])[1];
  const agency = fromText(c.fromRaw).replace(/<.*$/, '').replace(/\s*Opportunity Alerts?\s*$/i, '').replace(/["']/g, '').replace(/…/g, '').trim();
  return [{ UniqueID: `PB-${lm[1]}-${lm[2]}`, Title: title, Agency: agency, Source: 'Portal:PlanetBids', Link: `https://vendors.planetbids.com/portal/${lm[1]}/bo/bo-detail/${lm[2]}`, PostedDate: posted || dateOf(c.date), DueDate: due, NAICS_Keywords: cats, Notes: `Sol#:${solno};` }];
};

P.opengov = (c) => {           // procurement-notifications@opengov.com
  let m = c.subject.match(/^New Opportunity Issued by (.+?):\s*(.+)$/i);
  const link = (c.text.match(/View Opportunity:\s*(https?:\/\/\S+)/i) || [,''])[1];
  if (m) return [{ UniqueID: `OPENGOV-${slug(m[1])}-${hash(m[2].toLowerCase())}`, Title: m[2].trim(), Agency: m[1].trim(), Source: 'Portal:OpenGov', Link: link, PostedDate: dateOf(c.date), DueDate: '', Notes: 'due date not in email - resolve link (redirect) to procurement.opengov.com project page' }];
  m = c.subject.match(/^\[(.+?)\]\s*Addendum\s*#(\d+)\s*Issued\s*\((.+?):\s*(.+)\)$/i);
  if (m) return [{ UniqueID: `OPENGOV-${slug(m[1].replace(/,.*/, ''))}-${m[3].trim()}`.replace(/\s+/g, ''), Title: m[4].trim(), Agency: m[1].trim(), Source: 'Portal:OpenGov', Link: link, PostedDate: dateOf(c.date), Notes: `Sol#:${m[3].trim()}; Addendum:${m[2]}`, _amend: +m[2] }];
  return [];
};

P.eva = (c) => {               // NoReturn@cgieva.com  "eVA Leads Summary" (digest)
  const out = []; const seen = {};
  for (const m of c.html.matchAll(/<a[^>]+href="[^"]*rfp_id_lot=(\d+)&(?:amp;)?rfp_id_round=(\d+)"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,400}?)(?=<hr|<a[^>]+rfp_id_lot|$)/gi)) {
    const lot = m[1], round = m[2], title = strip(m[3]); const tail = strip(m[4]);
    const st = (tail.match(/\b(New|Amended|Cancell?ed|Closed)\b/i) || [,''])[1]; const sol = (tail.match(/\b(R[A-Z]{2,4})\s*(\d+-\d+)/) || [,'',''])[0].replace(/\s+/g, ' ');
    if (seen[lot]) continue; seen[lot] = 1;
    out.push({ UniqueID: 'EVA-' + lot, Title: title, Agency: 'Commonwealth of Virginia (eVA)', Source: 'Portal:eVA', Link: `https://mvendor.cgieva.com/Vendor/public/IVDetails.jsp?PageTitle=SO%20Details&rfp_id_lot=${lot}&rfp_id_round=${round}`, PostedDate: dateOf(c.date), DueDate: '', Notes: `Sol#:${sol || lot}; Round:${round}; State:${st}; due date not in email - public detail page`, _amend: st.toLowerCase() === 'amended' ? +round : 0, _round: round });
  }
  return out;
};

P.mfmp = (c) => {              // MFMP.NoReply@dms.myflorida.com "Advertisement Posted - RFI-17358"
  const ad = (c.subject.match(/Advertisement Posted\s*-\s*([A-Z]+-\d+)/i) || [,''])[1]; if (!ad) return [];
  const f = (l) => ((c.text.match(new RegExp(l + '\\s*:\\s*([^\\n]+)', 'i')) || [,''])[1] || '').trim();
  return [{ UniqueID: 'MFMP-' + ad, Title: f('Title'), Agency: f('Organization'), Source: 'Portal:MyFloridaMarketPlace', Link: (c.html.match(/href="(https:\/\/vendor\.myfloridamarketplace\.com\/search\/bids\/detail\/\d+)"/i) || [,''])[1], PostedDate: dateOf(f('Open Date')), DueDate: dateOf(f('Close Date')), NAICS_Keywords: f('Commodity Code'), Notes: `Sol#:${f('Agency Advertisement Number')}; Type:${f('Advertisement Type')};` }];
};

P.bonfire = (c) => {           // No-Reply@gobonfire.com
  const lm = (c.html + c.text).match(/https:\/\/([a-z0-9-]+)\.bonfirehub\.com\/opportunities\/(\d+)/i);
  if (!lm) return [];
  const m = c.subject.match(/^New Public (?:Notices|Q&A messages) for\s+(.+?)\s+-\s+(.+)$/i);
  const org = (c.text.match(/\[(.+?) Bonfire Email\]/i) || [,lm[1]])[1];
  const ext = /deadline|extended|addend|postpone/i.test(c.text);
  return [{ UniqueID: `BONFIRE-${lm[1]}-${lm[2]}`, Title: m ? m[2] : clean(c.subject), Agency: org, Source: 'Portal:Bonfire', Link: lm[0], PostedDate: dateOf(c.date), DueDate: '', Notes: `Sol#:${m ? m[1] : ''}; notice:${ext ? 'DEADLINE/ADDENDUM TEXT - CHECK DUE DATE' : 'message'}; RSS: https://${lm[1]}.bonfirehub.com/opportunities/rss`, _amend: ext ? 1 : 0 }];
};

P.webs = (c) => {              // webscustomerservice@des.wa.gov
  if (/cancellation/i.test(c.subject)) { const r = (c.text.match(/Customer Reference Number:\s*(\S+)/i) || [,''])[1]; return r ? [{ UniqueID: 'WEBS-' + r, Source: 'Portal:WEBS', _close: 'Canceled' }] : []; }
  const f = (l) => ((c.text.match(new RegExp(l + '\\s*:\\s*([^\\n]+?)(?=\\s+(?:Description|Estimated Value|Customer Reference Number|Close Date|Posting Organization|Title)\\s*:|\\n|$)', 'i')) || [,''])[1] || '').trim();
  const ref = f('Customer Reference Number'); if (!ref) return [];
  const flat = c.text.replace(/\s+/g, ' ');
  const g = (l, stop) => ((flat.match(new RegExp(l + '\\s*:\\s*(.+?)\\s+(?:' + stop + ')\\s*:', 'i')) || [,''])[1] || '').trim();
  return [{ UniqueID: 'WEBS-' + ref, Title: g('Title', 'Description') || f('Title'), Agency: (flat.match(/Posting Organization:\s*(.+?)(?:\s+Questions|$)/i) || [,''])[1].trim(), Source: 'Portal:WEBS', Link: 'https://pr-webs-vendor.des.wa.gov/', PostedDate: dateOf(c.date), DueDate: dateOf(g('Close Date', 'Posting Organization')), EstimatedValue: '', Notes: `Sol#:${ref}; ${/sole source/i.test(c.subject) ? 'SOLE SOURCE notice' : ''}` }];
};

P.wisconsin = (c) => {         // DOAWisPro@ (VendorNet) and STARdonotreply@ (eSupplier/STAR)
  if (/ACTION REQUIRED.*Registration/i.test(c.subject)) return [];
  let m = c.subject.match(/Solicitation\s+(S-\d+[^,]*),\s*Event\s+(\d+)/i);
  if (m) { const title = (c.text.match(/has posted a Request for (?:Bid|Proposal)[^,]*,\s*(.+?)\.\s/i) || [,m[1]])[1]; return [{ UniqueID: 'WI-EVENT-' + m[2], Title: title.trim(), Agency: 'State of Wisconsin', Source: 'Portal:WI-STAR', Link: 'https://esupplier.wi.gov/', PostedDate: dateOf(c.date), Notes: `Sol#:${m[1].trim()}; Event:${m[2]}; due date not in email`, _amend: 0 }]; }
  if (/Bid Available|Bid Amendment|Sourcing Event Invitation/i.test(c.subject)) return [{ UniqueID: 'WI-' + hash(c.subject + c.text.slice(0, 300)), Title: clean(c.subject), Agency: 'State of Wisconsin', Source: 'Portal:WI-VendorNet', Link: '', PostedDate: dateOf(c.date), Notes: 'review email body; generic WI notice', _amend: /Amendment/i.test(c.subject) ? 1 : 0 }];
  return [];
};

P.ctsource = (c) => {          // CTsource@proactis.com
  const m = c.subject.match(/(Create|Addenda|Vendor Q&A) Notification.*?(?:Solicitation )?([\d.]+)\s+(.+?)(?:\s+from State of CT.*)?$/i); if (!m) return [];
  const sol = m[2]; const title = m[3].replace(/\s+from State of CT.*$/i, '');
  const buyer = (c.text.match(/(?:^|\n|\s)([A-Z][\w .&-]+?),\s*(?:City|Town) of\b/) || [,''])[0];
  return [{ UniqueID: 'CTSOURCE-' + sol, Title: title, Agency: (c.text.match(/\b((?:[A-Z][\w.&-]+ ?)+, (?:City|Town) of)\s+has issued/) || [,'State of CT / municipality'])[1], Source: 'Portal:CTsource', Link: 'https://webprocure.proactiscloud.com/', PostedDate: dateOf(c.date), Notes: `Sol#:${sol}; kind:${m[1]}`, _amend: /Addenda/i.test(m[1]) ? 1 : 0 }];
};

P.portseattle = (c) => {       // vendorconnectnotifications@portseattle.org (may list several solicitations)
  const flat = c.text.replace(/\s+/g, ' '); const out = [];
  for (const m of flat.matchAll(/Procurement Number:\s*([\w-]+)\s+Solicitation Title:\s*(.+?)\s+Solicitation Description:\s*(.+?)(?=\s+Procurement Number:|\s+Due Date|\s+Response|$)/gi))
    out.push({ UniqueID: 'POS-' + m[1], Title: m[2].trim(), Agency: 'Port of Seattle', Source: 'Portal:PortSeattle', Link: 'https://www.portseattle.org/business-opportunities', PostedDate: dateOf(c.date), Notes: `Sol#:${m[1]}; ${m[3].slice(0, 200)}` });
  return out;
};

P.calep = (c) => {             // donotreply@fiscal.ca.gov  Event Edited / Invitation
  const flat = c.text.replace(/\s+/g, ' ');
  const id = (flat.match(/Event Id:\s*(\d+)/i) || [,''])[1]; if (!id) return [];
  const ver = (flat.match(/Round\/Version:\s*(.+?)\s+Event Name:/i) || [,''])[1];
  const name = (flat.match(/Event Name:\s*(.+?)\s+Event URL/i) || [,''])[1];
  return [{ UniqueID: 'CALEP-' + id, Title: name, Agency: (flat.match(/Department\/Agency:\s*(.+?)\s+Event Id:/i) || [,'State of California'])[1], Source: 'Portal:CalEProcure', Link: 'https://caleprocure.ca.gov/', PostedDate: dateOf(c.date), Notes: `Event:${id}; ${ver}; EDITED - check due date/amendment`, _amend: 1 }];
};

P.bidspeed = (c) => {          // system@fedbidspeed.com  (federal / SAM.gov-derived saved-search digest)
  const flat = c.text.replace(/\s+/g, ' '); const out = [];
  const body = flat.slice(Math.max(0, flat.indexOf('matching your criteria')));
  const LABELS = 'Solicitation Number|Agency|Office|Location|Notice Type|Posted Date|Response Date|Set Aside';
  for (const ch of body.split(/\bSubject:\s*/).slice(1)) {
    const title = ch.split(/\s+Solicitation Number:/)[0].trim();
    const g = (l) => { const m = ch.match(new RegExp('(?:^|\\s)' + l + ':\\s*(.*?)(?=\\s+(?:' + LABELS + '):|$)', 'i')); return m ? m[1].trim() : ''; };
    const sol = g('Solicitation Number'); if (!sol) continue;
    const setAside = g('Set Aside').replace(/^(?:\d{3}[.\-]\d{3}|This email|Unsubscribe).*$/i, '').replace(/\s+(?:\d{3}[.\-]\d{3}|This email|Unsubscribe|View|Manage)\b.*$/i, '').trim();
    out.push({ UniqueID: 'BIDSPEED-' + sol, Title: title, Agency: `${g('Agency')} > ${g('Office')}`, Source: 'SAM.gov (via Bidspeed)', Link: 'https://sam.gov/search/?keywords=' + encodeURIComponent(sol), PostedDate: dateOf(g('Posted Date')), DueDate: dateOf(g('Response Date')), SetAside_LicenseType: setAside, Notes: `Sol#:${sol}; Notice:${g('Notice Type')}; Loc:${g('Location')}; upgrade to SAM-<noticeId> via SAM API`, _noticeType: g('Notice Type') });
  }
  return out;
};

P.instantmarkets = (c) => {    // alerts-noreply@mg.instantmarkets.com
  const flat = c.text.replace(/\s+/g, ' '); const out = [];
  for (const m of flat.matchAll(/(?:^|\.\s|" \.\s)([^.]{6,160}?)\s+Agency:\s*(.+?)\s+Location:\s*(.+?)\s+Due Date:\s*([A-Za-z]{3,9} \d{1,2}, \d{4})/g)) {
    const title = m[1].replace(/^.*Today's new opportunities in "[^"]*"\s*\.\s*/i, '').trim(); const due = dateOf(m[4]);
    out.push({ UniqueID: 'INSTM-' + hash((title + m[2] + due).toLowerCase()), Title: title, Agency: m[2].trim(), Source: 'Aggregator:InstantMarkets', Link: (c.html.match(/href="(https:\/\/www\.instantmarkets\.com\/link\/[^"]+)"/i) || [,''])[1], PostedDate: dateOf(c.date), DueDate: due, Notes: `Loc:${m[3].trim()}; aggregator - confirm on source portal` });
  }
  return out;
};

P.mybidmatch = (c) => {        // noreply@mybidmatch.com (APEX PTAC; SAM.gov-derived list of titles "<class> -- <title>")
  const out = []; const lines = c.text.split(/\n+/);
  for (const ln of lines) { const m = ln.match(/^\s*([A-Z0-9]{1,4})\s*--\s*(.{8,200})$/); if (m) out.push({ UniqueID: 'MBM-' + hash(m[2].toLowerCase()), Title: m[2].trim(), Agency: '', Source: 'Aggregator:MyBidMatch(APEX)', Link: 'https://www.mybidmatch.com/', PostedDate: dateOf(c.date), Notes: `class:${m[1]}; title-only digest - match against SAM API by title` }); }
  return out;
};

P.s2g = (c) => [];             // Periscope S2G/BidSync digest: titles only, detail needs login -> keep as EML pointer via generic

P.generic = (c) => {           // EML-<msgId> fallback for any other solicitation-looking email
  const hay = c.subject + ' ' + c.text.slice(0, 1500);
  if (!/\b(rfq|rfp|rfi|ifb|solicitation|bid|quote|sources sought|deal reg)/i.test(hay)) return [];
  return [{ UniqueID: 'EML-' + c.id, Title: clean(c.subject), Agency: fromText(c.fromRaw).replace(/<.*/, '').trim(), Source: 'Gmail', Link: 'https://mail.google.com/mail/u/0/#all/' + c.id, PostedDate: dateOf(c.date), DueDate: dateOf((c.text.match(/(?:due|closing|deadline|responses? (?:due|date))[^\n]{0,40}/i) || [''])[0]), Notes: 'generic email fallback' }];
};

PARSERS.none = () => [];

// ---------- BidPrime saved-search / keyword alert (consult@gjh-inc.com account) ----------
// PROVISIONAL: built from BidPrime's documented alert features, not a verified paid-alert sample (the only mailbox sample is a 2025
// trial email whose body the connector truncated). Strategy, most specific first:
//   1) labelled lead blocks  "Title: ... Agency: ... State: ... Due Date: ..." (one row per block)
//   2) BidPrime lead links   https://...bidprime.com/...<numeric id>   (one row per distinct id, title = link text)
//   3) fallback pointer row  BP-EML-<msgId> so a human opens the alert (never silently dropped)
// UID: BP-<bidprime id> when an id is present, else BP-<hash(title|agency|due)>. Sol# goes in Notes so SAM/portal rows alias-merge.
PARSERS.bidprime_alert = (c, source) => {
  const subj = clean(c.subject);
  if (!/(new (?:bid )?leads?|bid alert|saved search|matched bids?|keyword alert|new bids?)/i.test(subj + ' ' + c.text.slice(0, 400))) return [];
  const src = 'Aggregator:BidPrime';
  const tpl = (source && source.uid && source.uid.template) || 'BP-{id}';
  const flat = c.text.replace(/\r/g, '').replace(/[ \t]+/g, ' ');
  const out = []; const seen = {};
  const LBL = 'Title|Agency|Entity|Organization|State|Location|Due Date|Close Date|Closing Date|Response Date|Posted Date|Published|Solicitation(?: Number| #)?|Bid ID|Lead ID|Category|Link';
  const g = (blk, l) => { const m = blk.match(new RegExp('(?:^|\\n|\\s)(?:' + l + ')\\s*:\\s*(.*?)(?=\\s+(?:' + LBL + ')\\s*:|\\n|$)', 'i')); return m ? m[1].trim() : ''; };
  for (const blk of flat.split(/(?=\bTitle\s*:)/i).slice(1)) {
    const title = g(blk, 'Title'); if (!title) continue;
    const agency = g(blk, 'Agency|Entity|Organization'), due = dateOf(g(blk, 'Due Date|Close Date|Closing Date|Response Date'));
    const sol = g(blk, 'Solicitation(?: Number| #)?'); const id = (g(blk, 'Bid ID|Lead ID').match(/\d{4,}/) || (blk.match(/bidprime\.com\/\S*?(\d{5,})/i) || []).slice(1))[0] || '';
    const key = id || hash((title + '|' + agency + '|' + due).toLowerCase()); if (seen[key]) continue; seen[key] = 1;
    const link = (blk.match(/https?:\/\/\S*bidprime\.com\/\S+/i) || [])[0] || g(blk, 'Link') || 'https://app.bidprime.com/';
    out.push({ UniqueID: fill(tpl, { id: key }), Title: title.slice(0, 200), Agency: agency, Source: src, Link: link.replace(/[)>.,]+$/, ''),
      PostedDate: dateOf(g(blk, 'Posted Date|Published')) || dateOf(c.date), DueDate: due, NAICS_Keywords: g(blk, 'Category'),
      Notes: `Sol#:${sol || '-'}; State:${g(blk, 'State|Location')}; BidPrime alert ${c.id}; aggregator - confirm on source portal` });
  }
  if (!out.length) for (const m of (c.html || '').matchAll(/<a[^>]+href="(https?:\/\/[^"]*bidprime\.com\/[^"]*?(\d{5,})[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const title = strip(m[3]); if (!title || title.length < 6 || /log ?in|unsubscribe|view all|manage/i.test(title) || seen[m[2]]) continue; seen[m[2]] = 1;
    out.push({ UniqueID: fill(tpl, { id: m[2] }), Title: title.slice(0, 200), Agency: '', Source: src, Link: m[1].replace(/&amp;/g, '&'), PostedDate: dateOf(c.date), DueDate: '', Notes: `Sol#:-; BidPrime alert ${c.id}; link-only lead - open in BidPrime` });
  }
  if (!out.length) out.push({ UniqueID: 'BP-EML-' + c.id, Title: subj.slice(0, 200), Agency: '', Source: src, Link: c.url || ('https://mail.google.com/mail/u/0/#all/' + c.id), PostedDate: dateOf(c.date), DueDate: '', Notes: 'BidPrime alert format not recognised - review email; update PARSERS.bidprime_alert' });
  return out;
};

// ---------- Zoom deal registration (dealreg@zoom.us) — first-class partner parser ----------
PARSERS.zoom_dr = (c, source) => {
  const partner = partnerById('zoom'); const dr = (partner && partner.deal_registration) || {};
  const t = c.text, subj = clean(c.subject);
  const num = (t.match(/Deal Registration Number\s*:\s*DR-(\d{5,})/i) || subj.match(/DR-(\d{5,})/) || t.match(/DR-(\d{5,})/) || [])[1];
  if (!num) return [];
  let status = '';
  for (const [k, v] of Object.entries(dr.status_map || {})) if (new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(subj + ' ' + t.slice(0, 600))) { status = v; break; }
  const explicit = field(t, 'Deal Registration Status') || field(t, 'Registration Status');
  if (explicit && !status) status = explicit;
  if (/RFP Participant/i.test(t)) status = 'RFP Participant';
  let customer = (field(t, 'Customer Name') || '').replace(/:\s.*$/, '').trim();          // "SUNY ... : Contact Name" -> drop the person
  if (!customer) customer = (subj.match(/(?:Submitted|reviewed by our sales team)\s*-\s*(.+)$/i) || [])[1] || '';
  const products = (subj.match(/RFP Pending:\s*(.+?)\s+for\s+/i) || [])[1] || '';
  const dealName = (t.match(/submitting the deal\s+(.+?)\s*(?:\n|Because)/i) || [])[1] || '';
  const amount = parseFloat((field(t, 'Deal Amount') || '').replace(/[^0-9.]/g, '')) || '';
  const rfpDue = usDate(field(t, 'RFP Due Date')), close = usDate(field(t, 'Expected Close Date')), exp = usDate(field(t, 'Expiration Date'));
  const submitted = usDate(field(t, 'Submitted Date')) || dateOf(c.date);
  const reason = field(t, 'The reason for this denial is') || (t.match(/reason for this denial is:?\s*([^\n.]+)/i) || [])[1] || field(t, 'Reviewer Comments');
  const prod = products ? products.replace(/;/g, ' + ') : 'deal registration';
  const title = (/^zoom/i.test(prod) ? '' : 'Zoom ') + prod + ' — ' + (customer || 'customer TBD') + (dealName ? ' (' + dealName + ')' : '');
  const notes = ['DR-' + num, status && 'DR status: ' + status, exp && 'DR expires ' + exp, close && 'Expected close ' + close, rfpDue && 'RFP due ' + rfpDue, reason && 'Reviewer: ' + reason.trim()].filter(Boolean).join('; ');
  return [{
    UniqueID: fill(dr.uid_template || 'ZOOM-DR-{dr_number}', { dr_number: num }), Title: title, Agency: customer, Source: 'Portal:Zoom',
    Link: c.url || ('https://mail.google.com/mail/u/0/#all/' + c.id), PostedDate: submitted,
    DueDate: rfpDue || (close && daysUntil(close) >= 0 ? close : (exp || close || '')),   // past expected-close -> DR expiration is the live deadline
    EstimatedValue: amount, NAICS_Keywords: 'Zoom' + (products ? '; ' + products : ''), SetAside_LicenseType: 'Partner deal registration / Zoom licenses',
    Partner: 'zoom', PartnerRef: 'DR-' + num, PartnerStatus: status, Notes: notes,
    _close: /^Denied$/i.test(status) ? 'Closed' : undefined, _reopen: /^(Approved|RFP Participant|Submitted|Under Review)$/i.test(status) || undefined, _eventDate: msgDateIso(c.date),
  }];
};

// ---------- Partner project threads (Zoom team, OpenAI, Anthropic, Omnissa, Databricks, Snowflake) ----------
const PROJECT_RULES = [
  // [engagement_type, regex over subject+body] in priority order
  ['services_registration', /services registration|registered in the partner hub|partner hub|project [A-Z0-9]{10,14}/i],
  ['deal_registration', /deal registration|deal reg\b/i],
  ['proposal', /\bproposal\b|statement of work|\bsow\b/i],
  ['poc', /proof of concept|\bpoc\b|sandbox|pilot|evaluation environment|demonstration environment/i],
  ['co_sell', /co-?sell|joint (?:account|pursuit)|customer referrals?|refer customers/i],
  ['program_change', /tier requirement|program change|terms and conditions|seat (?:workspace )?minimum|program terms|champions requirement/i],
  ['enablement', /incentives?|spiff?s?|rebates?|marketing fund|\bnfr\b|accreditation|solutions engineer|technical setup/i],
];
function projectStage(text, type) {
  if (/aren'?t able to accept|not able to accept|denied|declined|rejected/i.test(text)) return 'Declined';
  if (/approved|accepted/i.test(text) && /registration/i.test(text)) return 'Qualified';
  if (type === 'proposal') return 'Proposal';
  if (type === 'poc') return 'PoC';
  if (/pending approval|registered|registration/i.test(text)) return 'Registered';
  return 'Signal';
}
function projectCustomer(subj, text) {
  const pats = [
    /Registration:\s*([^—\-|\n]+?)\s*(?:—|-|\||$)/i, /deal registration for\s+([A-Z][\w&.,' ]+?)(?:\.|,|\n|$)/i, /registering\s+([A-Z][\w&.,' ]+?)\s+(?:—|-|in the)/i,
    /sandbox for\s+([A-Z][\w&.' ]+?)(?:,|\s+with|$)/i, /for\s+([A-Z][\w&.' ]{2,40}?)\s+(?:—|\|)/, /^([A-Z][\w&.' ]{2,40}?)\s+-\s+Deal Registration/i,
  ];
  for (const p of pats) { const m = (subj.match(p) || text.slice(0, 800).match(p)); if (m && !/GJH/i.test(m[1])) return m[1].trim(); }
  const co = (subj + '\n' + text.slice(0, 1500)).match(/\b([A-Z][A-Za-z&.']+(?:\s[A-Z][A-Za-z&.']+){0,4}\s(?:Pty Ltd|Ltd|Inc|LLC|Corp|GmbH))\b/g) || [];
  return (co.find((x) => !/GJH/i.test(x)) || '').trim();
}
function projectNextStep(text, stage) {
  if (stage === 'Declined') return (text.match(/(If [^.]{10,200}\.)/) || [])[1] || 'Review decline reason; decide resubmit or close';
  const m = text.match(/((?:Could you|Can you|Please|could you please|You can schedule|share your availability)[^.?\n]{5,180}[.?])/i);
  return m ? m[1].trim() : '';
}
PARSERS.partner_thread = (c, source) => {
  const subj = clean(c.subject).replace(/^(re|fw|fwd|out of office)\s*:?\s*/gi, '').trim();
  const hay = subj + '\n' + c.text.slice(0, 4000);
  const partner = partnerById(source.partner) || {};
  const tcfg = trackCfg('project'); const f = tcfg.filters || {};
  if (partner.exclude_subject_re && re(partner.exclude_subject_re).test(c.subject)) return [];
  if (re(f.exclude_re).test(c.subject)) return [];
  let type = '';
  const prog = PROJECT_RULES.find(([k]) => k === 'program_change')[1];
  if (prog.test(subj)) type = 'program_change';            // program notices win over keywords in their body
  else {
    const hit = PROJECT_RULES.find(([, rx]) => rx.test(subj)) || PROJECT_RULES.find(([, rx]) => rx.test(hay));   // subject beats body
    type = hit ? hit[0] : '';
  }
  if (!type) return [];
  const stage = projectStage(hay, type);
  const customer = projectCustomer(subj, c.text);
  const pid = (c.text.match(/Project ([A-Z0-9]{10,14})\b/) || [])[1] || '';
  const key = customer ? slug(customer) : slug(subj.replace(/GJH\s*(INC)?\s*[—|\-]?/gi, ''));
  return [{
    UniqueID: fill(source.uid && source.uid.template || 'PRJ-{partner}-{slug}', { partner: String(source.partner || 'X').toUpperCase(), slug: key || hash(subj) }),
    Title: customer ? (partner.name || source.partner) + ': ' + customer + ' — ' + type.replace(/_/g, ' ') : (partner.name ? partner.name + ': ' : '') + subj.slice(0, 160), Customer: customer, Partner: source.partner || '', EngagementType: type, Stage: stage,
    Source: 'Partner:' + (partner.name || source.name), Link: c.url || ('https://mail.google.com/mail/u/0/#all/' + c.id),
    FirstSeen: dateOf(c.date) || msgDateIso(c.date).slice(0, 10), LastActivity: msgDateIso(c.date).slice(0, 10), NextStep: projectNextStep(c.text, stage),
    DueDate: parseDueDate(c.text) || '', EstimatedValue: parseValue(c.text) || '', PartnerRef: pid, Notes: 'Thread ' + (c.threadId || c.id) + (pid ? '; Partner project ' + pid : ''),
    _eventDate: msgDateIso(c.date),
  }];
};

// ---------- SAM.gov API record -> license row (used by sam_gov_monitor and local backfills) ----------
PARSERS.sam_api = (o) => {
  const nid = o.noticeId; if (!nid) return [];
  return [{ UniqueID: 'SAM-' + nid, Title: String(o.title || '').slice(0, 200), Agency: String(o.fullParentPathName || ''), Source: 'SAM.gov', Link: 'https://sam.gov/opp/' + nid + '/view',
    PostedDate: String(o.postedDate || '').slice(0, 10), DueDate: o.responseDeadLine ? String(o.responseDeadLine).slice(0, 10) : '', NAICS_Keywords: [o.naicsCode, o.classificationCode && 'PSC ' + o.classificationCode, o.type].filter(Boolean).join('; '),
    SetAside_LicenseType: o.typeOfSetAside || 'full & open', Notes: 'Sol#:' + (o.solicitationNumber || '-'), _naics: String(o.naicsCode || ''), _psc: String(o.classificationCode || ''), _setAside: o.typeOfSetAside || '' }];
};
