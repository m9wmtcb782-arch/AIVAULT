#!/usr/bin/env python3
"""從審計部開放資料 API（odap，對應 data.gov.tw 13973 中央政府、13979 地方政府總決算歲入歲出決算審定資料）抓取原始 JSON。
- 只用標準函式庫、免費公開 API；不使用任何金鑰；每次請求間隔 1 秒。
- 每個（年度, 政府別）存成 data/national-audit/raw/odap/odap-<年度>-<政府別>.json.gz（gzip mtime=0，內容可還原成與 API 回應逐位元組相同的檔案），
  odap-manifest.json 記錄：網址、HTTP 狀態、原始回應 SHA-256、位元組數、gz 的 SHA-256、列數、抓取時間。抓不到就記錄失敗，不補假資料。
用法：fetch_odap.py [--years 110 111 ...] [--cache DIR]   --cache：若 DIR 內已有同名未壓縮原始回應（先前同一 API 抓的），直接沿用其位元組。
"""
import argparse, datetime, gzip, hashlib, json, os, sys, time, urllib.parse, urllib.request
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "data/national-audit/raw/odap")
MAN = os.path.join(ROOT, "data/national-audit/odap-manifest.json")
API = "https://odap.audit.gov.tw/api/AuditedItem_N"
TZ = datetime.timezone(datetime.timedelta(hours=8))
UA = {"User-Agent": "Mozilla/5.0 (AIVAULT-national-audit-fetch)"}
SOURCES = {"central": ("13973", "中央政府總決算歲入歲出決算審定資料", "central_final_accounts"), "local": ("13979", "地方政府總決算歲入歲出決算審定資料", "local_final_accounts")}

def get(url, tries=3):
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return r.status, r.read()
        except Exception as e:
            last = e; time.sleep(3 * (i + 1))
    raise last

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--years", nargs="*", type=int, default=[110, 111, 112, 113, 114]); ap.add_argument("--cache")
    a = ap.parse_args(); os.makedirs(OUT, exist_ok=True)
    st, b = get(API + "/AuditedItemGovernment"); govs = [g["Title"] for g in json.loads(b.decode()) if g["Title"] != "全部"]
    man = {"generated_at": datetime.datetime.now(TZ).isoformat(timespec="seconds"), "api": API, "datasets": {k: {"data_gov_tw": v[0], "name": v[1], "category": v[2]} for k, v in SOURCES.items()}, "governments": govs, "files": [], "failed": []}
    for fy in a.years:
        for g in govs:
            kind = "central" if g == "中央政府" else "local"
            url = "%s/FiscalYear=%d/Government=%s" % (API, fy, urllib.parse.quote(g)); name = "odap-%d-%s.json.gz" % (fy, g)
            ent = {"kind": kind, "fiscal_year": str(fy), "government": g, "url": url, "file": "raw/odap/" + name}
            try:
                cached = os.path.join(a.cache, "odap-%d-%s.json" % (fy, g)) if a.cache else None
                if cached and os.path.exists(cached): body = open(cached, "rb").read(); ent["http_status"] = 200; ent["from_cache"] = True
                else: ent["http_status"], body = get(url); time.sleep(1.0)
                rows = json.loads(body.decode("utf-8"))
                if not isinstance(rows, list): raise ValueError("回應不是列陣列")
                gz = gzip.compress(body, 9, mtime=0); open(os.path.join(OUT, name), "wb").write(gz)
                ent.update(raw_bytes=len(body), raw_sha256=hashlib.sha256(body).hexdigest(), gz_bytes=len(gz), gz_sha256=hashlib.sha256(gz).hexdigest(), rows=len(rows), fetched_at=datetime.datetime.now(TZ).isoformat(timespec="seconds"))
                man["files"].append(ent)
            except Exception as e:
                ent["error"] = str(e)[:200]; man["failed"].append(ent); print("FAILED", fy, g, e, file=sys.stderr)
    json.dump(man, open(MAN, "w"), ensure_ascii=False, indent=1); open(MAN, "a").write("\n")
    print("files", len(man["files"]), "failed", len(man["failed"]), "rows", sum(f["rows"] for f in man["files"]))
    return 1 if man["failed"] else 0
if __name__ == "__main__": sys.exit(main())
