import json, gzip, glob, re, hashlib, os
D='/workspace/aivault-company-data'
IND={'01':'水泥工業','02':'食品工業','03':'塑膠工業','04':'紡織纖維','05':'電機機械','06':'電器電纜','08':'玻璃陶瓷','09':'造紙工業','10':'鋼鐵工業','11':'橡膠工業','12':'汽車工業','14':'建材營造','15':'航運業','16':'觀光餐旅','17':'金融保險','18':'貿易百貨','19':'綜合','20':'其他業','21':'化學工業','22':'生技醫療','23':'油電燃氣','24':'半導體業','25':'電腦及週邊設備業','26':'光電業','27':'通信網路業','28':'電子零組件業','29':'電子通路業','30':'資訊服務業','31':'其他電子業','32':'文化創意業','33':'農業科技業','34':'電子商務','35':'綠能環保','36':'數位雲端','37':'運動休閒','38':'居家生活','80':'管理股票','91':'存託憑證'}
mk={}
for r in json.load(open(D+'/ref/t187ap03_L.json')): mk[r['公司代號'].strip()]=('上市',r['公司簡稱'].strip(),IND.get(r['產業別'].strip(),r['產業別'].strip()))
for r in json.load(open(D+'/ref/t187ap03_O.json')): mk.setdefault(r['SecuritiesCompanyCode'].strip(),('上櫃',r['CompanyAbbreviation'].strip(),IND.get(r['SecuritiesIndustryCode'].strip(),r['SecuritiesIndustryCode'].strip())))
rows=[]; notes={}; files=[]
for f in sorted(glob.glob(D+'/parsed/tifrs-*.json.gz')):
  d=json.load(gzip.open(f,'rt',encoding='utf-8'))
  files.append({'zip':d['zip'],'sha256':d['sha256'],'size':d['size'],'companies_in_zip':len(d['companies'])})
  for c in d['companies']:
    if c['code'] not in mk: continue
    m=mk[c['code']]; v=c['values']
    rows.append({'code':c['code'],'name':m[1],'market':m[0],'industry':m[2],'y':c['year'],'q':c['q'],'report':c['report'],'itype':c['industry_type'],'file':c['file'],'zip':d['zip'],
      'rev_ytd':v.get('revenue_ytd'),'rev_q':v.get('revenue_q'),'pbt_ytd':v.get('pbt_ytd'),'pbt_q':v.get('pbt_q'),'tax_ytd':v.get('tax_ytd'),'tax_q':v.get('tax_q'),'net_ytd':v.get('net_ytd'),'net_q':v.get('net_q'),'taxpaid_ytd':v.get('tax_paid_ytd'),'el':c['elements']})
    if c['note']: notes[f"{c['code']}-{c['year']}Q{c['q']}"]=c['note']
rows.sort(key=lambda r:(r['code'],r['y'],r['q']))
log={'source':'公開資訊觀測站 XBRL 財報全檔（tifrs-YYYYQn.zip，mopsov.twse.com.tw FileDownLoad step=9）','unit':'千元（iXBRL scale 換算）','files':files,'market_ref':{'listed':'openapi.twse.com.tw t187ap03_L','otc':'tpex.org.tw openapi mopsfin_t187ap03_O','listed_n':sum(1 for x in mk.values() if x[0]=='上市'),'otc_n':sum(1 for x in mk.values() if x[0]=='上櫃'),'sha256':{k:hashlib.sha256(open(D+'/ref/'+k,'rb').read()).hexdigest() for k in ('t187ap03_L.json','t187ap03_O.json')}},'rows':len(rows),'notes':len(notes)}
json.dump(rows,open(D+'/rows.json','w'),ensure_ascii=False)
json.dump(notes,open(D+'/notes.json','w'),ensure_ascii=False)
json.dump(log,open(D+'/build-log.json','w'),ensure_ascii=False,indent=1)
from collections import Counter
print(len(rows),len(notes)); print(sorted(Counter((r['y'],r['q'],r['market']) for r in rows).items()))
