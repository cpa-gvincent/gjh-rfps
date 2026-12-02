#!/usr/bin/env python3
"""Deploy n8n/workflows/*.json to n8n IN PLACE (PUT by id from config/pipeline.json), creating only missing OPB workflows.
Guarantees: backs up current definitions first; carries over credentials attached in n8n (by node name, then by credential type);
leaves every OPB workflow inactive; never touches non-OPB workflows or credentials (verified after). Never prints the API key."""
import json, pathlib, sys, time, urllib.request, urllib.error, datetime
ROOT = pathlib.Path(__file__).resolve().parent.parent
PIPE_P = ROOT / 'config/pipeline.json'; PIPE = json.loads(PIPE_P.read_text())
BASE = PIPE['n8n']['base_url'].rstrip('/'); KEY = (ROOT / PIPE['n8n']['api_key_file']).read_text().strip()
DRY = '--dry-run' in sys.argv
def api(method, path, body=None):
    req = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json', 'Accept': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=120) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code, {'error': e.read().decode(errors='replace')[:800]}
def all_workflows():
    out, cur = [], None
    while True:
        st, d = api('GET', '/api/v1/workflows?limit=250' + (f'&cursor={cur}' if cur else ''))
        if st != 200: raise SystemExit(f'list workflows failed {st}')
        out += d.get('data', []); cur = d.get('nextCursor')
        if not cur: return out
def carry_credentials(new_nodes, cur_nodes):
    by_name = {n['name']: n.get('credentials') for n in cur_nodes if n.get('credentials')}
    by_type = {}
    for n in cur_nodes:
        for t, c in (n.get('credentials') or {}).items():
            if c.get('id') and c.get('id') != 'REPLACE_ME': by_type.setdefault(t, {t: c})
    kept = []
    for n in new_nodes:
        c = by_name.get(n['name'])
        if c and all(v.get('id') and v.get('id') != 'REPLACE_ME' for v in c.values()): n['credentials'] = c; kept.append(n['name'])
    need = {'n8n-nodes-base.gmail': 'gmailOAuth2', 'n8n-nodes-base.gmailTrigger': 'gmailOAuth2', 'n8n-nodes-base.googleSheets': 'googleSheetsOAuth2Api', 'n8n-nodes-base.clickUp': 'clickUpApi', 'n8n-nodes-base.httpRequest': 'httpQueryAuth'}
    for n in new_nodes:
        t = need.get(n['type'])
        if t and 'credentials' not in n and t in by_type: n['credentials'] = by_type[t]; kept.append(n['name'] + ' (by type)')
    return kept
def main():
    ts = datetime.datetime.now().strftime('%Y%m%d-%H%M%S'); bdir = ROOT / 'n8n/backups' / ts; bdir.mkdir(parents=True, exist_ok=True)
    wfs = all_workflows(); ids = PIPE['n8n']['workflow_ids']; opb = {v for v in ids.values() if v}
    baseline = {w['id']: (w.get('updatedAt'), w.get('active')) for w in wfs if w['id'] not in opb}
    st, creds = api('GET', '/api/v1/credentials'); cred_before = sorted(c['id'] for c in creds.get('data', [])) if st == 200 else None
    report = {'timestamp': ts, 'dry_run': DRY, 'updated': [], 'created': [], 'errors': []}
    for key, wid in ids.items():
        payload = json.loads((ROOT / 'n8n/workflows' / f'{key}.json').read_text())
        if not wid:   # create (idempotent by exact name)
            ex = [w for w in wfs if w['name'] == payload['name']]
            if ex: wid = ex[0]['id']
        if wid:
            st, cur = api('GET', f'/api/v1/workflows/{wid}')
            if st != 200: report['errors'].append({key: f'GET {st}'}); continue
            (bdir / f'{key}.{wid}.json').write_text(json.dumps(cur, indent=1))
            kept = carry_credentials(payload['nodes'], cur.get('nodes', []))
            if DRY: report['updated'].append({'key': key, 'id': wid, 'credentials_kept': kept, 'dry_run': True}); continue
            st, res = api('PUT', f'/api/v1/workflows/{wid}', payload)
            if st != 200: report['errors'].append({key: f'PUT {st} {res}'}); continue
            if res.get('active'): api('POST', f'/api/v1/workflows/{wid}/deactivate', {})
            report['updated'].append({'key': key, 'id': wid, 'name': res.get('name'), 'nodes': len(res.get('nodes', [])), 'active': False, 'credentials_kept': kept, 'url': f'{BASE}/workflow/{wid}'})
        else:
            if DRY: report['created'].append({'key': key, 'dry_run': True}); continue
            st, res = api('POST', '/api/v1/workflows', payload)
            if st not in (200, 201): report['errors'].append({key: f'POST {st} {res}'}); continue
            wid = res['id']
            if res.get('active'): api('POST', f'/api/v1/workflows/{wid}/deactivate', {})
            ids[key] = wid; report['created'].append({'key': key, 'id': wid, 'name': res.get('name'), 'active': False, 'url': f'{BASE}/workflow/{wid}'})
        ids[key] = wid
    if not DRY: PIPE_P.write_text(json.dumps(PIPE, indent=2) + '\n')
    after = {w['id']: (w.get('updatedAt'), w.get('active')) for w in all_workflows()}
    report['non_opb_untouched'] = all(after.get(k) == v for k, v in baseline.items())
    st, creds = api('GET', '/api/v1/credentials'); report['credentials_untouched'] = (cred_before == (sorted(c['id'] for c in creds.get('data', [])) if st == 200 else None))
    report['opb_active'] = {k: after.get(v, (None, None))[1] for k, v in ids.items() if v}
    (bdir / 'deploy_report.json').write_text(json.dumps(report, indent=1))
    print(json.dumps(report, indent=1)); return 1 if report['errors'] else 0
if __name__ == '__main__': sys.exit(main())
