import json,os,time,hashlib,datetime,urllib.request,threading,calendar
ROOT='/workspace/risk-data/raw'
UA={'User-Agent':'Mozilla/5.0'}
def get(url):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=40) as r: return r.read()
        except Exception: time.sleep(5)
def ok(mkt,b):
    try: j=json.loads(b)
    except Exception: return False
    if mkt=='twse': return any('每日收盤行情' in (t.get('title') or '') and t.get('data') for t in j.get('tables',[]))
    return bool(j.get('tables') and j['tables'][0].get('data'))
def run(mkt):
    man=open(f'{ROOT}/{mkt}-month-manifest.jsonl','a')
    for y in range(2020,2027):
        for m in range(1,13):
            if (y,m)>(2026,12): break
            last=calendar.monthrange(y,m)[1]
            d=datetime.date(y,m,min(last,11) if (y,m)==(2026,12) else last)
            for k in range(8):
                dd=d-datetime.timedelta(days=k)
                if dd.weekday()>=5: continue
                fn=f'{ROOT}/{mkt}/{dd:%Y%m%d}.json'
                url=(f'https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={dd:%Y%m%d}&type=ALLBUT0999&response=json' if mkt=='twse' else f'https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date={dd:%Y}%2F{dd:%m}%2F{dd:%d}&response=json')
                b=open(fn,'rb').read() if os.path.exists(fn) else get(url)
                time.sleep(0 if os.path.exists(fn) else 1.2)
                if b and ok(mkt,b):
                    open(fn,'wb').write(b)
                    man.write(json.dumps({'month':f'{y}-{m:02d}','date':f'{dd:%Y-%m-%d}','url':url,'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b),'retrieved_at':datetime.datetime.now(datetime.timezone.utc).isoformat()})+'\n'); man.flush()
                    break
    print(mkt,'done',flush=True)
ts=[threading.Thread(target=run,args=(m,)) for m in ('twse','tpex')]
[t.start() for t in ts]; [t.join() for t in ts]
