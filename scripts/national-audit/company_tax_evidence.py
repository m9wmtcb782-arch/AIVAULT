# 下載 MOPS 電子資料查詢作業（doc.twse.com.tw）財報 PDF，擷取所得稅附註調節表列（逐字），輸出 evidence.json。
import json, re, os, sys, time, hashlib, subprocess, html, collections
D = '/workspace/aivault-company-data'; PDF = D + '/pdf'; os.makedirs(PDF, exist_ok=True)
CAND = json.load(open(sys.argv[1])); OUT = sys.argv[2]
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
def curl(args, out=None):
  c = ['curl', '-s', '-m', '120', '-A', UA] + args + (['-o', out] if out else [])
  return subprocess.run(c, capture_output=True).stdout
def post(data):
  for i in range(5):
    time.sleep(3 + 12 * i)
    t = curl(['-d', data, 'https://doc.twse.com.tw/server-java/t57sb01']).decode('big5', 'replace')
    if 'readfile' in t or '請稍候' in t or ('電子資料查詢作業' in t and 'SECURITY' not in t): return t
  return t
KW = ['以前年度', '未分配盈餘', '投資抵減', '遞延所得稅', '免稅', '免徵', '海外', '國外', '境外', '虧損', '暫時性差異', '未認列', '最低稅負', '稅率變動', '調整', '所得稅費用', '當期所得稅', '稅法']
NUM = re.compile(r'\(?-?\d[\d,]*(?:\.\d+)?\)?')
def num(s):
  neg = s.startswith('(') or s.startswith('-'); v = float(re.sub(r'[^\d.]', '', s) or 'nan'); return -v if neg else v
def pick(listing, y, q, code):
  best = None
  for tr in re.findall(r'<tr>(.*?)</tr>', listing, re.S):
    m = re.search(r'readfile2\("A","%s","(%s0%d_%s_AI\d\.pdf)"' % (code, y - 1911 + 1911 - 1911 + 0, q, code), tr) if False else re.search(r'readfile2\("A","%s","(\d{4}0%d_%s_AI\w*\.pdf)"' % (code, q, code), tr)
    if not m: continue
    fn = m.group(1); cells = [re.sub(r'<[^>]+>|&nbsp;', '', c).strip() for c in re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)]
    desc = cells[5] if len(cells) > 5 else ''
    if not fn.startswith(str(y) + '0%d_' % q): continue
    if '英文' in desc: continue
    score = (2 if '合併' in desc else 1) + (0 if '更' in desc or '補' in desc else 0)
    if best is None or score > best[0]: best = (score, fn, desc)
  return best
res = json.load(open(OUT)) if os.path.exists(OUT) else {}
cache = {}
for c in CAND:
  if c['id'] in res: continue
  key = (c['code'], c['y'], c['q'])
  if key not in cache:
    info = {'searched': ''}
    try:
      roc = c['y'] - 1911
      lst = post('check2858=Y&step=1&colorchg=1&co_id=%s&year=%d&seamon=&mtype=A&' % (c['code'], roc))
      pk = pick(lst, c['y'], c['q'], c['code']) if False else pick(lst, roc, c['q'], c['code'])
      if not pk:
        # 檔名年份為西元年
        pk = pick(lst, c['y'], c['q'], c['code'])
      if not pk: info = {'rows': [], 'searched': 'doc.twse.com.tw 查無 %s %d年第%d季財報PDF' % (c['code'], roc, c['q'])}
      else:
        fn = pk[1]; pg = post('step=9&colorchg=1&kind=A&co_id=%s&filename=%s' % (c['code'], fn))
        m = re.search(r"href='(/pdf/[^']+)'", pg)
        if not m: info = {'rows': [], 'searched': '取不到下載連結 ' + fn}
        else:
          url = 'https://doc.twse.com.tw' + m.group(1); f = PDF + '/' + fn
          for i in range(4):
            if os.path.exists(f) and open(f, 'rb').read(4) == b'%PDF': break
            time.sleep(6 + 15 * i); curl([url], f)
          b = open(f, 'rb').read() if os.path.exists(f) else b''
          if b[:4] != b'%PDF': info = {'rows': [], 'searched': '下載內容不是 PDF ' + fn}
          else:
            sha = hashlib.sha256(b).hexdigest()
            txt = subprocess.run(['pdftotext', '-layout', f, '-'], capture_output=True).stdout.decode('utf-8', 'replace')
            pages = txt.split('\f'); nchar = sum(len(p.strip()) for p in pages)
            units = collections.Counter(re.findall(r'單位[:：]\s*(?:新[臺台]幣)?\s*(仟元|千元|百萬元|元)', txt)); unit = units.most_common(1)[0][0] if units else None
            mult = {'仟元': 1, '千元': 1, '元': 0.001, '百萬元': 1000}.get(unit)
            rows = []
            for pi, p in enumerate(pages, 1):
              if '所得稅' not in p or not re.search(r'調節|法定稅率|當期所得稅|所得稅費用', p): continue
              pu = re.findall(r'單位[:：]\s*(?:新[臺台]幣)?\s*(仟元|千元|百萬元|元)', p); pm = {'仟元': 1, '千元': 1, '元': 0.001, '百萬元': 1000}.get(pu[0]) if pu else mult
              for ln in p.split('\n'):
                t = re.sub(r'\s+', ' ', ln).strip()
                if not any(k in t for k in KW): continue
                nums = NUM.findall(t)
                if not nums: continue
                label = re.split(r'\s\(?-?\d', t)[0].strip(' .:：')
                if len(label) < 2 or pm is None: continue
                try: a = num(nums[0].strip())
                except Exception: continue
                if a != a: continue
                rows.append({'label': label, 'amount_thousand': a * pm, 'text': t, 'page': pi, 'raw_first_number': nums[0].strip(), 'unit': unit})
            info = {'rows': rows, 'pdf': {'file': fn, 'url': url, 'doc_list_url': 'https://doc.twse.com.tw/server-java/t57sb01', 'sha256': sha, 'bytes': len(b), 'pages': len(pages), 'chars': nchar, 'unit': unit, 'retrieved_at': time.strftime('%Y-%m-%dT%H:%M:%S+08:00'), 'desc': pk[2]}, 'searched': 'PDF %s（%d 頁，單位 %s）調節表列 %d 筆' % (fn, len(pages), unit, len(rows)) + ('；文字層太少，疑似影像頁，待 OCR' if nchar < 3000 else '')}
    except Exception as e: info = {'rows': [], 'searched': '例外 ' + str(e)[:120]}
    cache[key] = info
  res[c['id']] = cache[key]
  json.dump(res, open(OUT, 'w'), ensure_ascii=False)
  print(c['id'], cache[key]['searched'][:100], flush=True)
