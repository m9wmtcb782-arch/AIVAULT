# MOPS 重大訊息（ajax_t05st01）：抓候選公司該季 3 個月的公告主旨，逐字保存稅務相關者，附原始回應 SHA-256。
import json, re, os, sys, time, hashlib, subprocess, html
D = '/workspace/aivault-company-data'; N = D + '/news'; os.makedirs(N, exist_ok=True)
CAND = json.load(open(sys.argv[1])); OUT = sys.argv[2]
res = json.load(open(OUT)) if os.path.exists(OUT) else {}
TAXW = re.compile(r'稅|補徵|退還|核定|行政救濟|投資抵減|未分配盈餘|處分|出售|認列|減損|合併|解散|清算|重大')
seen = {}
for c in CAND:
  key = '%s-%dQ%d' % (c['code'], c['y'], c['q'])
  if key in seen: res[c['id']] = seen[key]; continue
  items = []; shas = []; urls = []
  for m in range(3 * c['q'] - 2, 3 * c['q'] + 1):
    data = 'encodeURIComponent=1&step=1&firstin=1&off=1&TYPEK=all&co_id=%s&year=%d&month=%02d&b_date=&e_date=&isnew=false&keyword4=&code1=&keyword1=&keyword2=&keyword3=&type=&queryName=co_id&inpuType=co_id&pg=&pgsz=&run=' % (c['code'], c['y'] - 1911, m)
    html_ = ''
    for i in range(3):
      time.sleep(5 + 10 * i)
      b = subprocess.run(['curl', '-s', '-m', '60', '-A', 'Mozilla/5.0', '-d', data, 'https://mopsov.twse.com.tw/mops/web/ajax_t05st01'], capture_output=True).stdout
      html_ = b.decode('utf-8', 'replace')
      if '公司代號' in html_ or '查無' in html_: break
    sha = hashlib.sha256(html_.encode()).hexdigest(); shas.append(sha); open('%s/%s-%02d.html' % (N, key, m), 'w').write(html_)
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', html_, re.S):
      td = [re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>|&nbsp;', ' ', x))).strip() for x in re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)]
      if len(td) >= 5 and td[0] == c['code']:
        items.append({'date': td[2], 'time': td[3], 'subject': td[4], 'tax_related': bool(TAXW.search(td[4]))})
  seen[key] = {'announcements_total': len(items), 'announcements': [i for i in items if i['tax_related']][:15], 'response_sha256': shas, 'query_url': 'https://mopsov.twse.com.tw/mops/web/t05st01', 'retrieved_at': time.strftime('%Y-%m-%dT%H:%M:%S+08:00')}
  res[c['id']] = seen[key]; json.dump(res, open(OUT, 'w'), ensure_ascii=False); print(key, len(items), len(seen[key]['announcements']), flush=True)
json.dump(res, open(OUT, 'w'), ensure_ascii=False)
