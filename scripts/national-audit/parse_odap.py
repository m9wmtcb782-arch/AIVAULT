#!/usr/bin/env python3
"""把 data/national-audit/raw/odap/*.json.gz（審計部 odap API，data.gov.tw 13973／13979）轉成 national_audit_public_datasets／national_audit_parsed_rows 的 SQL。
- 先驗 gz 解壓後的 SHA-256 與 odap-manifest.json 一致，否則停止。
- 欄位對應（原值不換算、不補、不刪）：Government→agency、AccountTitle→account、Budget→budget、Final_Realized→final_realized、Audited_Realized→audited、
  Adjustment_Realized→audit_adjustment；其餘原始欄位（代碼、序號、應收應付數、保留數）全放 extra；unit=元（API 未明載單位，依數量級判定，標示待覆核）。
- 每個（年度, 政府別）原始檔一個 SHA-256 → parsed_rows.source_sha256；資料集（national_audit_public_datasets）一年一個中央、一年一個地方，sha256＝各原始檔 SHA-256 清單的 SHA-256。
用法：parse_odap.py --sql-dir DIR [--rows-per-file 1000]；同時寫出 DIR/expected.json（每個來源檔的列數、總和與逐列摘要 MD5，供入庫後回讀比對）。
"""
import argparse, collections, datetime, gzip, hashlib, json, os, sys
from decimal import Decimal
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RAW = os.path.join(ROOT, "data/national-audit/raw")
MAN = os.path.join(ROOT, "data/national-audit/odap-manifest.json")
VERSION = "odap-20261213"
PAGE = {"central": "https://data.gov.tw/dataset/13973", "local": "https://data.gov.tw/dataset/13979"}
NAME = {"central": "中央政府總決算歲入歲出決算審定資料", "local": "地方政府總決算歲入歲出決算審定資料"}
CAT = {"central": "central_final_accounts", "local": "local_final_accounts"}
EXTRA_KEYS = ["Category", "FundCode", "AuthorityCode", "AgencyCode", "OperationPlanCode", "WorkPlanCode", "Account", "Sequence1", "Sequence2", "Sequence3", "Sequence4",
              "Final_ReceivablePayable", "Final_Encumbrance", "Adjustment_ReceivablePayable", "Adjustment_Encumbrance", "Audited_ReceivablePayable", "Audited_Encumbrance"]
DIGEST_FIELDS = ["record_index", "agency", "account", "budget", "final_realized", "audited", "audit_adjustment", "Category", "FundCode", "AuthorityCode", "AgencyCode", "OperationPlanCode", "WorkPlanCode", "Account", "Sequence1", "Sequence2", "Sequence3", "Sequence4"]
q = lambda s: "'" + str(s).replace("'", "''") + "'"

def numtxt(v):
    if v is None: return None
    s = str(v)
    if "E" in s or "e" in s: raise ValueError("科學記號數字，需另行處理：" + s)
    return s

def load(f):
    body = gzip.decompress(open(os.path.join(RAW, f["file"].replace("raw/", "", 1)), "rb").read())
    if hashlib.sha256(body).hexdigest() != f["raw_sha256"]: raise SystemExit("SHA-256 不符，停止：" + f["file"])
    return json.loads(body.decode("utf-8"), parse_float=Decimal)

def row_values(f, i, r, ds_id):
    acct = (r.get("AccountTitle") or "").strip() or ("（無科目名稱）" + str(r.get("Account") or ""))
    extra = {k: (numtxt(r[k]) if isinstance(r.get(k), Decimal) else r.get(k)) for k in EXTRA_KEYS}
    extra.update(dataset_id=ds_id, source_file=f["file"].split("/")[-1], record_index=i, official_url=f["url"], unit_note="元；API 未明載單位，依數量級判定，待覆核")
    vals = dict(record_index=i, agency=r["Government"], account=acct, budget=numtxt(r.get("Budget")), final_realized=numtxt(r.get("Final_Realized")), audited=numtxt(r.get("Audited_Realized")), audit_adjustment=numtxt(r.get("Adjustment_Realized")))
    for k in ("Category", "FundCode", "AuthorityCode", "AgencyCode", "OperationPlanCode", "WorkPlanCode", "Account", "Sequence1", "Sequence2", "Sequence3", "Sequence4"): vals[k] = r.get(k)
    return vals, extra

def digest_line(v): return "|".join("~" if v[k] is None else str(v[k]) for k in DIGEST_FIELDS)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--sql-dir", required=True); ap.add_argument("--rows-per-file", type=int, default=1000); a = ap.parse_args()
    os.makedirs(a.sql_dir, exist_ok=True); man = json.load(open(MAN)); assert not man["failed"], "manifest 有失敗項目，停止"
    groups = collections.defaultdict(list)
    for f in man["files"]: groups[(f["kind"], f["fiscal_year"])].append(f)
    ds_sql, expected, rows_buf, nfile, total = [], {}, [], 0, 0
    cols = "(dataset_id,fiscal_year,agency,account,budget,final_realized,audited,audit_adjustment,unit,source_sha256,category,extra)"
    def flush():
        nonlocal rows_buf, nfile
        if not rows_buf: return
        nfile += 1; open(os.path.join(a.sql_dir, "rows_%04d.sql" % nfile), "w", encoding="utf-8").write("insert into public.national_audit_parsed_rows " + cols + " values\n" + ",\n".join(rows_buf) + ";\n"); rows_buf = []
    for (kind, fy), files in sorted(groups.items(), key=lambda x: (x[0][1], x[0][0])):
        code = "13973" if kind == "central" else "13979"; ds_id = "ODAP-%s-%s-FY%s" % (code, kind.upper(), fy); n = 0
        for f in sorted(files, key=lambda f: f["government"]):
            data = load(f); dg = hashlib.md5(); sums = collections.Counter(); 
            for i, r in enumerate(data):
                v, extra = row_values(f, i, r, ds_id)
                dg.update((digest_line(v) + "\n").encode("utf-8"))
                for k in ("budget", "final_realized", "audited", "audit_adjustment"): sums[k] += Decimal(v[k]) if v[k] is not None else 0
                rows_buf.append("(%s,%s,%s,%s,%s,%s,%s,%s,'元',%s,%s,%s::jsonb)" % (q(ds_id), q(fy), q(v["agency"]), q(v["account"]), *[("null" if v[k] is None else v[k]) for k in ("budget", "final_realized", "audited", "audit_adjustment")], q(f["raw_sha256"]), q(CAT[kind]), q(json.dumps(extra, ensure_ascii=False, separators=(",", ":")))))
                if len(rows_buf) >= a.rows_per_file: flush()
                n += 1
            expected[ds_id + "|" + f["file"].split("/")[-1]] = {"dataset_id": ds_id, "rows": len(data), "md5": dg.hexdigest(), "sums": {k: str(v) for k, v in sums.items()}}
        total += n
        shas = "".join("%s %s\n" % (f["file"].split("/")[-1], f["raw_sha256"]) for f in sorted(files, key=lambda f: f["file"]))
        nm = "中華民國%s年度%s（審計部開放資料 odap API；data.gov.tw %s）" % (fy, NAME[kind], code)
        ds_sql.append("(%s,%s,'審計部',%s,%s,%s,%s,%s,'json',%d,%s,now(),'ok',%d,%s,true,%s)" % (q(ds_id), q(nm), q(CAT[kind]), q(fy), q("https://odap.audit.gov.tw/api/AuditedItem_N/FiscalYear=%s/Government=<政府別>" % fy), q(PAGE[kind]), q("odap-%s-<政府別>.json.gz × %d 檔" % (fy, len(files))), sum(f["raw_bytes"] for f in files), q(hashlib.sha256(shas.encode()).hexdigest()), n, q(VERSION),
            q("每列對應 API 一列，原值不換算；單位 API 未明載（依數量級判定為元，待覆核）；sha256＝各原始檔 SHA-256 清單（odap-manifest.json）的 SHA-256；各原始檔 SHA-256 在 parsed_rows.source_sha256。天衡模擬預設不載入此類明細（量大），僅供查證與勾稽。")))
    flush()
    open(os.path.join(a.sql_dir, "datasets.sql"), "w", encoding="utf-8").write("insert into public.national_audit_public_datasets (id,name,agency,category,fiscal_year,official_url,official_page,filename,format,size_bytes,sha256,downloaded_at,parse_status,parsed_record_count,version,committed_to_git,notes) values\n" + ",\n".join(ds_sql) + ";\n")
    json.dump(expected, open(os.path.join(a.sql_dir, "expected.json"), "w"), ensure_ascii=False)
    print("datasets", len(ds_sql), "row-files", nfile, "rows", total)
if __name__ == "__main__": main()
