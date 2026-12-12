import re, sys, json, zipfile, hashlib, html, gzip, os
zp = sys.argv[1]
base = os.path.basename(zp)
m = re.match(r'tifrs-(\d{4})Q(\d)\.zip', base); Y=int(m[1]); Q=int(m[2])
END = {1:'0331',2:'0630',3:'0930',4:'1231'}[Q]
QS = {1:'0101',2:'0401',3:'0701',4:'1001'}[Q]
YTD = f'From{Y}0101To{Y}{END}'; QTR = f'From{Y}{QS}To{Y}{END}'
sha = hashlib.sha256(open(zp,'rb').read()).hexdigest()
NAMES = {
 'revenue': ['ifrs-full:Revenue','tifrs-bsci-ci:OperatingRevenue','tifrs-bsci-basi:NetRevenue','tifrs-bsci-bd:Revenue','tifrs-bsci-ins:OperatingRevenue','tifrs-bsci-fh:NetRevenue'],
 'pbt': ['ifrs-full:ProfitLossBeforeTax'],
 'tax': ['ifrs-full:IncomeTaxExpenseContinuingOperations'],
 'net': ['ifrs-full:ProfitLoss'],
 'tax_paid': ['ifrs-full:IncomeTaxesPaidRefundClassifiedAsOperatingActivities','ifrs-full:IncomeTaxesPaidRefund'],
}
TAG = re.compile(r'<ix:nonFraction\b([^>]*)>([^<]*)<', re.S)
ATTR = re.compile(r'(\w+)="([^"]*)"')
NOTE = re.compile(r'<ix:nonNumeric\b[^>]*name="tifrs-notes:IncomeTax"[^>]*>(.*?)</ix:nonNumeric>', re.S)
z = zipfile.ZipFile(zp)
best = {}
for info in z.infolist():
  fm = re.match(r'tifrs-fr\d-m\d-([a-z]+)-([a-z]+)-([0-9A-Z]+)-\d{4}Q\d\.html', info.filename)
  if not fm: continue
  ind, rep, code = fm[1], fm[2], fm[3]
  if code in best and best[code]['report']=='cr': continue
  if rep not in ('cr','ir'): continue
  doc = z.read(info).decode('utf-8','replace')
  vals = {}; locs = {}
  for a, txt in TAG.findall(doc):
    at = dict(ATTR.findall(a)); nm = at.get('name'); cx = at.get('contextRef')
    if cx not in (YTD, QTR): continue
    for k, lst in NAMES.items():
      if nm in lst:
        key = k + ('_ytd' if cx==YTD else '_q')
        if key in vals and lst.index(nm) >= locs[key][1]: continue
        s = txt.strip().replace(',','')
        if not re.match(r'^[0-9.]+$', s): continue
        v = float(s) * (10 ** (int(at.get('scale','0')) - 3))  # -> 千元
        if at.get('sign') == '-': v = -v
        vals[key] = round(v, 3); locs[key] = (nm, lst.index(nm))
  nt = NOTE.search(doc)
  note = None
  if nt:
    t = re.sub(r'<[^>]+>', ' ', nt.group(1)); t = html.unescape(t); t = re.sub(r'\s+', ' ', t).strip()
    note = t[:30000]
  best[code] = dict(code=code, year=Y, q=Q, industry_type=ind, report=rep, file=info.filename, values=vals,
    elements={k:v[0] for k,v in locs.items()}, note=note)
out = dict(zip=base, sha256=sha, size=os.path.getsize(zp), year=Y, q=Q, companies=list(best.values()))
with gzip.open(zp.replace('/raw/','/parsed/').replace('.zip','.json.gz'),'wt',encoding='utf-8') as f: json.dump(out, f, ensure_ascii=False)
print(base, len(best), sum(1 for c in best.values() if c['note']), sum(1 for c in best.values() if 'tax_paid_ytd' in c['values']))
