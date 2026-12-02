#!/usr/bin/env python3
"""Sink: data/store/*.json (+ registry) -> Opportunity_Pipeline.xlsx.
Tabs: Licenses, Projects, Partner Signals, ChangeLog, Sources, Partners, Scoring, Config. Same tab names/columns the Google Sheet uses."""
import json, pathlib, datetime
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.formatting.rule import CellIsRule
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter
ROOT = pathlib.Path(__file__).resolve().parent.parent
J = lambda p: json.loads((ROOT / p).read_text())
pipeline = J('config/pipeline.json')
tracks = {p.stem: json.loads(p.read_text()) for p in (ROOT / 'config/tracks').glob('*.json')}
sources = [json.loads(p.read_text()) for p in sorted((ROOT / 'sources').glob('*.json'))]
partners = [json.loads(p.read_text()) for p in sorted((ROOT / 'partners').glob('*.json'))]
store = {t: J(f'data/store/{t}.json') for t in ('license', 'project')}
changes = J('data/store/changelog.json') if (ROOT / 'data/store/changelog.json').exists() else []
HDR = PatternFill('solid', fgColor='1F3864'); WHITE = Font(color='FFFFFF', bold=True)
WIDTH = {'Title': 60, 'Notes': 70, 'Link': 40, 'Agency': 32, 'Customer': 28, 'NextStep': 50, 'NAICS_Keywords': 30, 'Source': 22}
wb = Workbook(); wb.remove(wb.active)
def sheet(name, cols, rows, statuses=None, score_col='FitScore', thresholds=None):
    ws = wb.create_sheet(name); ws.append(cols)
    for c in ws[1]: c.fill = HDR; c.font = WHITE; c.alignment = Alignment(vertical='center')
    for r in rows:
        ws.append([r.get(c, '') if not isinstance(r.get(c, ''), (list, dict)) else json.dumps(r.get(c)) for c in cols])
    for i, c in enumerate(cols, 1):
        ws.column_dimensions[get_column_letter(i)].width = WIDTH.get(c, 16)
        if c == 'Link':
            for row in ws.iter_rows(min_row=2, min_col=i, max_col=i):
                for cell in row:
                    if str(cell.value).startswith('http'): cell.hyperlink = cell.value; cell.font = Font(color='0563C1', underline='single')
    ws.freeze_panes = 'C2'; ws.auto_filter.ref = ws.dimensions
    n = max(ws.max_row, 2)
    if statuses and 'Status' in cols:
        L = get_column_letter(cols.index('Status') + 1)
        dv = DataValidation(type='list', formula1='"' + ','.join(statuses) + '"', allow_blank=True); ws.add_data_validation(dv); dv.add(f'{L}2:{L}1000')
    if thresholds and score_col in cols:
        L = get_column_letter(cols.index(score_col) + 1); rng = f'{L}2:{L}1000'
        ws.conditional_formatting.add(rng, CellIsRule(operator='greaterThanOrEqual', formula=[str(thresholds['curate'])], fill=PatternFill('solid', fgColor='C6EFCE')))
        ws.conditional_formatting.add(rng, CellIsRule(operator='between', formula=[str(thresholds['review']), str(thresholds['curate'] - 1)], fill=PatternFill('solid', fgColor='FFEB9C')))
        ws.conditional_formatting.add(rng, CellIsRule(operator='lessThan', formula=[str(thresholds['review'])], fill=PatternFill('solid', fgColor='F2F2F2')))
    return ws
def order(rows, closed):
    return sorted(rows, key=lambda r: (r.get('Status') in closed, -(float(r.get('FitScore') or 0))))
L, P = tracks['license'], tracks['project']
sheet('Licenses', L['columns'], order(store['license'], L['closed_statuses']), L['statuses'], thresholds=L['thresholds'])
SIG = ('program_change', 'enablement')
sheet('Projects', P['columns'], order([r for r in store['project'] if r.get('EngagementType') not in SIG], P['closed_statuses']), P['statuses'], thresholds=P['thresholds'])
sheet('Partner Signals', P['columns'], order([r for r in store['project'] if r.get('EngagementType') in SIG], P['closed_statuses']), P['statuses'])
sheet('ChangeLog', ['Timestamp', 'UniqueID', 'Track', 'Field', 'OldValue', 'NewValue', 'Source'], [c for c in changes if c.get('Field') != 'FitScore'])
sheet('Sources', ['id', 'name', 'type', 'enabled', 'track', 'partner', 'intake', 'parser', 'priority', 'category', 'url', 'senders', 'notes'],
      [dict(s, senders=', '.join((s.get('match') or {}).get('senders', [])), url=s.get('url') or (s.get('request') or {}).get('url', '')) for s in sources])
sheet('Partners', ['id', 'name', 'status', 'priority', 'tracks', 'program', 'tier', 'portal', 'sender_domains', 'unknowns'],
      [dict(p, tracks=', '.join(p.get('tracks', [])), program=p['program'].get('name'), tier=p['program'].get('tier'), portal=p['program'].get('portal'), sender_domains=', '.join(p.get('sender_domains', [])), unknowns='; '.join(p.get('unknowns', []))) for p in partners])
ws = wb.create_sheet('Scoring'); ws.append(['Track', 'Factor', 'Weight', 'Curate >=', 'Review >='])
for t in (L, P):
    for k, v in t['scoring']['weights'].items(): ws.append([t['label'], k, v, t['thresholds']['curate'], t['thresholds']['review']])
ws = wb.create_sheet('Config'); ws.append(['Key', 'Value'])
for k, v in [('Generated', datetime.datetime.now().strftime('%Y-%m-%d %H:%M %Z') + ' (America/Chicago)'), ('Spreadsheet name', pipeline['google']['spreadsheet_name']), ('Drive folder', pipeline['google']['drive_folder_id']),
             ('n8n', pipeline['n8n']['base_url']), ('ClickUp Licenses list', L['clickup']['list_id']), ('ClickUp Projects list', P['clickup']['list_id']), ('Our brands (scored)', ', '.join(L['eligibility']['our_brands'])),
             ('Candidate brands (not scored)', ', '.join(L['eligibility'].get('candidate_brands', []))), ('Set-asides', ', '.join(L['eligibility']['our_setasides'])), ('Vehicles', ', '.join(L['eligibility']['our_vehicles'])),
             ('NAICS primary', ', '.join(L['eligibility']['naics_primary'])), ('Edit rules in', 'config/ , sources/ , partners/ in the repo; the sheet is an output')]:
    ws.append([k, v])
for w in wb.worksheets[-2:]: w.column_dimensions['A'].width = 30; w.column_dimensions['B'].width = 70
out = ROOT / 'Opportunity_Pipeline.xlsx'; wb.save(out)
print('wrote', out, {w.title: w.max_row - 1 for w in wb.worksheets})
