#!/usr/bin/env python3
"""每週重抓財政部統計資料庫的官方檔（只用 web02.mof.gov.tw 官方網址，不用鏡像）。

來源（manifest 既有條目）：
  - MOF-TAX-BUDGET-ACTUAL-16910：全國賦稅收入實徵淨額與預算數之比較（年度）
  - MOF-TAX-MONTHLY-I2401：整體實徵淨額－按稅目別分（會計年度別，按月）；ymt 用目前台北年月，資料庫會自動截到最新已發布月份

規則：內容 SHA-256 沒變就什麼都不寫（manifest、raw 都不動），工作流程因此不會 commit。
有變才覆寫 raw、更新 manifest（sha256、bytes、downloaded_at、official_url、period），並重新產生月資料列檔與提案 SQL（只寫檔）。
格式檢查不過（不是預期的 CSV 表頭）就記為 FAILED，不寫入。
用法：python3 fetch_mof_stats.py [--only ID ...] [--dry-run]
"""
import datetime, hashlib, json, os, re, subprocess, sys, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA = os.path.join(ROOT, "data/national-audit")
TZ = datetime.timezone(datetime.timedelta(hours=8))
HOST = "https://web02.mof.gov.tw/njswww/webMain.aspx?"

def i2401_url(now):
    ymt = f"{now.year - 1911}{now.month:02d}"
    return HOST + f"sys=220&ym=9001&ymt={ymt}&kind=21&type=3&funid=i2401&cycle=1&outmode=12&compmode=00&outkind=3&fldlst={'1' * 54}&utf=1"

SOURCES = {
    "MOF-TAX-BUDGET-ACTUAL-16910": {"url": lambda now, d: d["official_url"], "header": '"項目別","實徵淨額(千元)","預算數(千元)"'},
    "MOF-TAX-MONTHLY-I2401": {"url": lambda now, d: i2401_url(now), "header": '"稅目別","總計","關稅"'},
}

def fetch(url):
    if not url.startswith(HOST):
        raise ValueError("不是財政部官方網址：" + url)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (AIVAULT national-audit-refresh)"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.status, r.read()

def period_of_monthly(body):
    rows = [l for l in body.decode("utf-8-sig").splitlines()[1:] if l.strip()]
    f = re.match(r'"(\d+)年\s*(\d+)月"', rows[0]); t = re.match(r'"(\d+)年\s*(\d+)月"', rows[-1])
    return f"民國{f.group(1)}年{int(f.group(2))}月至{t.group(1)}年{int(t.group(2))}月"

def main():
    argv = sys.argv[1:]
    only = argv[argv.index("--only") + 1:] if "--only" in argv else None
    dry = "--dry-run" in argv
    now = datetime.datetime.now(TZ)
    mp = os.path.join(DATA, "manifest.json")
    man = json.load(open(mp, encoding="utf-8"))
    logp = os.path.join(DATA, "fetch-log.json")
    log = json.load(open(logp, encoding="utf-8")) if os.path.exists(logp) else {}
    changed = []
    for sid, spec in SOURCES.items():
        if only and sid not in only:
            continue
        d = next(x for x in man["datasets"] if x["id"] == sid)
        url = spec["url"](now, d)
        ent = {"id": sid, "url": url, "attempted_at": now.isoformat(timespec="seconds")}
        try:
            status, body = fetch(url)
            ent.update(http_status=status, size_bytes=len(body))
            head = body[:400].decode("utf-8-sig", "replace")
            if status != 200 or not head.startswith(spec["header"]):
                ent.update(status="FAILED", reason="不是預期的官方 CSV 表頭（可能是錯誤頁）")
            else:
                sha = hashlib.sha256(body).hexdigest()
                ent.update(status="DOWNLOADED", sha256=sha)
                if sha == d["sha256"]:
                    ent["changed"] = False
                else:
                    ent["changed"] = True
                    changed.append(sid)
                    if not dry:
                        open(os.path.join(DATA, "raw", d["original_filename"]), "wb").write(body)
                        d.update(sha256=sha, bytes=len(body), size_bytes=len(body), downloaded_at=now.isoformat(timespec="seconds"), official_url=url, url=url)
                        if sid == "MOF-TAX-MONTHLY-I2401":
                            d["period"] = d["year"] = period_of_monthly(body)
        except Exception as e:  # noqa: BLE001
            ent.update(status="FAILED", reason=str(e)[:300])
        print(json.dumps({k: ent.get(k) for k in ("id", "status", "http_status", "size_bytes", "sha256", "changed", "reason")}, ensure_ascii=False))
        if ent.get("changed") or ent["status"] != "DOWNLOADED":
            log[sid] = ent  # 沒變就不改 fetch-log，避免每週產生無意義 commit
    if dry:
        return
    if changed:
        open(mp, "w", encoding="utf-8").write(json.dumps(man, ensure_ascii=False, indent=2) + "\n")
        if "MOF-TAX-MONTHLY-I2401" in changed:
            subprocess.run(["node", os.path.join(ROOT, "scripts/national-audit/parse_tax_monthly.mjs")], check=True)
            # 列數寫回 manifest
            man = json.load(open(mp, encoding="utf-8"))
            rows = json.load(open(os.path.join(DATA, "parsed/MOF-TAX-MONTHLY-I2401.rows.json"), encoding="utf-8"))["rows"]
            next(x for x in man["datasets"] if x["id"] == "MOF-TAX-MONTHLY-I2401")["parsed_record_count"] = len(rows)
            open(mp, "w", encoding="utf-8").write(json.dumps(man, ensure_ascii=False, indent=2) + "\n")
    json.dump(log, open(logp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("changed:", changed or "none")

if __name__ == "__main__":
    main()
