#!/usr/bin/env python3
"""Convert Gmail connector get_message dumps into raw message fixtures (data/inbox/messages/<id>.json).
Shape matches the n8n Gmail node (simple:false) closely enough for core parsers: {id, threadId, subject, from, date, text, html, url}."""
import json, sys, pathlib, re
OUT = pathlib.Path(__file__).resolve().parent.parent / 'data' / 'inbox' / 'messages'
OUT.mkdir(parents=True, exist_ok=True)
def load(p):
    t = pathlib.Path(p).read_text(errors='replace'); i = t.find('{')
    return json.JSONDecoder(strict=False).raw_decode(t[i:])[0]
for p in sys.argv[1:]:
    d = load(p)
    if 'message_id' not in d: print('skip', p); continue
    rec = {'id': d['message_id'], 'threadId': d.get('thread_id'), 'subject': d.get('subject', ''), 'from': d.get('from', ''),
           'to': d.get('to', []), 'date': d.get('date', ''), 'text': d.get('body_text') or '', 'html': d.get('body_html') or '',
           'snippet': d.get('snippet', ''), 'url': d.get('url') or f"https://mail.google.com/mail/u/0/#all/{d['message_id']}"}
    (OUT / f"{rec['id']}.json").write_text(json.dumps(rec, indent=1))
    print('ok', rec['id'], rec['subject'][:80])
