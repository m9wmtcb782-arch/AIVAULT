#!/usr/bin/env python3
"""解析 data/national-audit/raw 下的官方原始檔，輸出 parsed/ 與 manifest.json。

標準列欄位依 docs/tianheng-audit/parsed-record.schema.json（feat/tianheng-audit-blind-sim）：
fiscal_year, agency, account, budget, final_realized, audited, audit_adjustment, source_sha256。
官方表沒有的欄位一律 null，不推算、不補值。
"""
import csv, datetime, hashlib, json, os, re, subprocess, sys, warnings
warnings.filterwarnings("ignore")
import pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
from parse_docx_tables import parse_zip

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BASE = os.path.join(ROOT, "data/national-audit")
RAW, PARSED = os.path.join(BASE, "raw"), os.path.join(BASE, "parsed")
VERSION = "v1-20261129"
FMT = "tianheng-official-parsed-dataset-v1"
GOV_CANON = {"中央": "中央政府"}

def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for ch in iter(lambda: f.read(1 << 20), b""): h.update(ch)
    return h.hexdigest()

def n(v):
    if v is None or (isinstance(v, float) and pd.isna(v)): return None
    if isinstance(v, (int, float)): return float(v)
    s = str(v).strip().replace(",", "")
    if s in ("－", "-", "—"): return 0.0
    try: return float(s)
    except ValueError: return None

def rec(src, year, agency, account, budget, final, audited, adj, unit, **extra):
    r = {"fiscal_year": str(year), "agency": agency, "account": account, "budget": budget,
         "final_realized": final, "audited": audited, "audit_adjustment": adj,
         "source_sha256": src["sha256"], "unit": unit, "official_url": src["url"],
         "official_page": src["official_page"], "original_filename": src["filename"], "category": src["category"]}
    r.update({k: v for k, v in extra.items() if v is not None})
    return r

# ---------- ODS ----------
def parse_summary_ods(src, path):
    df = pd.read_excel(path, engine="odf", sheet_name=0, header=None)
    out = []
    for _, row in df.iloc[4:].iterrows():
        name = row[0]
        if not isinstance(name, str) or not name.strip(): continue
        name = re.sub(r"\s+", "", name)
        if name.startswith(("說明", "註", "資料來源", "填表", "審核")): continue
        vals = [n(row[i]) for i in range(1, 10)]
        if all(v is None for v in vals): continue
        agency = GOV_CANON.get(name, name)
        level = "central" if name == "中央" else ("total" if name in ("合計",) or name.endswith("機關") else "local")
        cat = "central_final_accounts" if level == "central" else ("local_final_accounts" if level == "local" else src["category"])
        for k, acct in enumerate(["歲入", "歲出", "歲入歲出餘絀"]):
            f, a, d = vals[k*3], vals[k*3+1], vals[k*3+2]
            r = rec(src, src["year"], agency, acct, None, f, d, a, "新臺幣元", government_level=level)
            r["category"] = cat
            out.append(r)
    return out

def parse_adjust_ods(src, path, acct):
    """決算修正通知繳庫數表：官方只列修正（繳庫）金額，金額以官方表正值呈現。"""
    df = pd.read_excel(path, engine="odf", sheet_name=0, header=None)
    first = next(i for i in range(len(df)) if isinstance(df.iloc[i, 0], str) and re.sub(r"\s+", "", df.iloc[i, 0]) == "合計")
    heads, last = [], ""
    for j in range(df.shape[1]):
        parts = []
        for i in range(4, first):
            v = df.iloc[i, j]
            if isinstance(v, str) and v.strip() and not v.startswith("單位") and "政府別" not in v.replace(" ", "")[-3:]:
                parts.append(re.sub(r"\s+", "", v))
        if j > 0 and parts and len(parts) == 1 and parts[0] in ("剔除", "減列"): parts = [last, parts[0]]
        elif parts: last = parts[0]
        heads.append("-".join(parts))
    out = []
    for _, row in df.iloc[first:].iterrows():
        name = row[0]
        if not isinstance(name, str) or not name.strip(): continue
        name = re.sub(r"\s+", "", name)
        if name.startswith(("說明", "註", "資料來源", "填表")): continue
        tot = n(row[1])
        if tot is None: continue
        breakdown = {heads[j] or f"col{j}": n(row[j]) for j in range(2, df.shape[1]) if n(row[j]) is not None}
        out.append(rec(src, src["year"], GOV_CANON.get(name, name), acct, None, None, None, tot, "新臺幣元",
                       adjustment_breakdown=breakdown,
                       note="本表只有審計修正（通知繳庫／剔除減列）金額，官方表以正值列示；預算、決算、審定數官方表未列，為 null"))
    return out

def parse_stats_ods(src, path):
    """普通公務審計工作概況：件數統計，非金額；輸出長格式，不進標準金額列。"""
    sheets = pd.read_excel(path, engine="odf", sheet_name=None, header=None)
    long = []
    for sname, df in sheets.items():
        if df.shape[0] < 8: continue
        period = re.sub(r"\s+", "", str(df.iloc[1, 0]))
        h2 = [re.sub(r"\s+", "", str(x)) for x in df.iloc[2]]
        h5 = [re.sub(r"\s+", "", str(x)) for x in df.iloc[5]]
        h6 = [re.sub(r"\s+", "", str(x)) for x in df.iloc[6]]
        last = ""
        heads = []
        for j in range(len(h2)):
            if h2[j] != "nan": last = h2[j]
            sub = h5[j] if h5[j] != "nan" else ""
            heads.append(f"{last}{('-'+sub) if sub else ''}{h6[j] if h6[j] != 'nan' else ''}")
        for _, row in df.iloc[7:].iterrows():
            org = row[0]
            if not isinstance(org, str) or not org.strip() or org.strip().startswith(("說明", "註", "資料來源", "填表")): continue
            for j in range(1, len(heads)):
                v = n(row[j])
                if v is None: continue
                long.append({"sheet": str(sname), "period": period, "audit_office": re.sub(r"\s+", "", org),
                             "metric": heads[j], "value": v, "source_sha256": src["sha256"]})
    return long

# ---------- DOCX zip ----------
CENTRAL_AGENCY_TABLES = ("120100", "090100")
def parse_docx_zip(src, path):
    out = []
    gov = {"AUDITREPORT-114-臺北市": "臺北市", "AUDITREPORT-114-新北市": "新北市"}
    government = next((v for k, v in gov.items() if src["filename"].startswith(k)), "中央政府")
    for doc, rows in parse_zip(path).items():
        if not isinstance(rows, list): continue
        base = os.path.basename(doc).replace(".docx", "")
        code = base.split(".")[0].strip()
        for r in rows:
            yr = re.search(r"(\d{2,3})年度", r["table_title"] or "")
            year = yr.group(1) if yr and src["category"] == "special_budget" else src["year"]
            if code.startswith(CENTRAL_AGENCY_TABLES):
                agency, account = r["name"], base.split(".", 1)[-1]
            elif code.startswith("16") and code[:2].isdigit() and government == "中央政府":
                agency, account = base.split(".", 1)[-1].strip(), f"{r['table_title']}｜{r['name']}" if r["table_title"] else r["name"]
            else:
                agency, account = government, f"{base.split('.', 1)[-1].strip()}｜{r['name']}"
            out.append(rec(src, year, agency, account[:300], r["budget"], r["final_realized"], r["audited"], r["audit_adjustment"],
                           "新臺幣元", source_document=doc, table_index=r["table_index"], table_title=(r["table_title"] or "")[:200],
                           row_label=r["name"]))
    return out

def pdf_check(path):
    info = subprocess.run(["pdfinfo", path], capture_output=True, text=True).stdout
    pages = int(re.search(r"Pages:\s+(\d+)", info).group(1)) if "Pages:" in info else None
    txt = subprocess.run(["pdftotext", "-l", "10", "-layout", path, "-"], capture_output=True, text=True).stdout
    cjk = len(re.findall(r"[\u4e00-\u9fff]", txt))
    return {"pages": pages, "first10_pages_cjk_chars": cjk, "first_line": next((l.strip() for l in txt.splitlines() if l.strip()), "")[:120]}

def check_integrity(records):
    """有 審定數、決算數、修正數 三欄者，檢查 審定 = 決算 + 修正（四捨五入到元）。"""
    ok = bad = 0
    for r in records:
        if None not in (r["final_realized"], r["audited"], r["audit_adjustment"]):
            if abs(r["final_realized"] + r["audit_adjustment"] - r["audited"]) < 1: ok += 1
            else: bad += 1
    return ok, bad

def main():
    sources = json.load(open(os.path.join(os.path.dirname(__file__), "sources.json")))
    flog = json.load(open(os.path.join(BASE, "fetch-log.json")))
    os.makedirs(PARSED, exist_ok=True); os.makedirs(os.path.join(PARSED, "statistics"), exist_ok=True)
    manifest, all_records = [], []
    for s in sources:
        lg = flog.get(s["id"], {})
        path = os.path.join(RAW, s["filename"])
        entry = {"id": s["id"], "name": s["name"], "agency": s["agency"], "url": lg.get("url") or s.get("url"),
                 "official_page": s["official_page"], "year": s["year"], "downloaded_at": lg.get("downloaded_at"),
                 "filename": s["filename"], "format": s["format"], "category": s["category"], "version": VERSION,
                 "committed_to_git": lg.get("committed")}
        if lg.get("status") != "DOWNLOADED" or not os.path.exists(path):
            entry.update(size_bytes=None, sha256=None, parse_status="BLOCKED", fetch_status=lg.get("status"),
                         http_status=lg.get("http_status"), reason=lg.get("reason"))
            manifest.append(entry); continue
        s2 = dict(s, sha256=sha(path), url=entry["url"])
        assert s2["sha256"] == lg["sha256"], s["id"]
        entry.update(size_bytes=os.path.getsize(path), sha256=s2["sha256"])
        records, extra = None, {}
        try:
            if s["format"] == "ods" and "總決算修正及審定數額彙總" in s["name"]:
                records = parse_summary_ods(s2, path)
            elif s["format"] == "ods" and "決算修正歲入" in s["name"]:
                records = parse_adjust_ods(s2, path, "歲入（決算修正通知繳庫數）")
            elif s["format"] == "ods" and "決算修正歲出" in s["name"]:
                records = parse_adjust_ods(s2, path, "歲出（決算修正通知剔除減列繳庫數）")
            elif s["format"] == "ods":
                long = parse_stats_ods(s2, path)
                outp = os.path.join(PARSED, "statistics", s["id"] + ".json")
                json.dump({"format": "national-audit-statistics-long-v1", "source_id": s["id"], "source_sha256": s2["sha256"],
                           "unit": "件／個／項次（依欄位）", "record_count": len(long), "records": long},
                          open(outp, "w"), ensure_ascii=False, indent=1)
                entry.update(parse_status="ok", parsed_file=os.path.relpath(outp, BASE), parsed_record_count=len(long),
                             parsed_kind="statistics_long（件數統計，非金額，不屬 parsed-record 標準列）")
            elif s["format"].startswith("zip"):
                records = parse_docx_zip(s2, path)
            elif s["format"] == "pdf":
                pc = pdf_check(path)
                entry.update(pdf_check=pc, parse_status="text_verified" if pc["first10_pages_cjk_chars"] > 20 else "FAILED",
                             parsed_record_count=0, note="PDF 已用 pdfinfo/pdftotext 確認可開啟、可抽中文；未抽數字表（數字以同表 ODS/Word 為準）")
        except Exception as e:
            entry.update(parse_status="FAILED", parse_error=str(e)[:300])
        if records is not None:
            ok, bad = check_integrity(records)
            outp = os.path.join(PARSED, s["id"] + ".json")
            json.dump({"format": FMT, "kind": s["category"], "table_name": s["name"], "fiscal_year": s["year"],
                       "agency": s["agency"], "unit": "新臺幣元", "official_url": s2["url"], "official_page": s["official_page"],
                       "original_filename": s["filename"], "source_sha256": s2["sha256"], "parse_status": "ok" if records else "FAILED",
                       "record_count": len(records),
                       "notes": f"欄位依表頭定位；官方未列欄位為 null；'－' 解析為 0。審定=決算+修正 檢核：符合 {ok}、不符 {bad}。",
                       "records": records}, open(outp, "w"), ensure_ascii=False, indent=1)
            entry.update(parse_status="ok" if records else "FAILED", parsed_file=os.path.relpath(outp, BASE),
                         parsed_record_count=len(records), integrity_check={"audited_eq_final_plus_adjustment": ok, "mismatch": bad})
            all_records += records
        manifest.append(entry)
    # 無法取得的官方來源（明確記錄 HTTP 狀態）
    blocked = json.load(open(os.path.join(os.path.dirname(__file__), "blocked_sources.json")))
    keys = ["fiscal_year", "agency", "account", "budget", "final_realized", "audited", "audit_adjustment", "source_sha256", "category", "unit", "original_filename"]
    with open(os.path.join(PARSED, "all_records.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore"); w.writeheader(); w.writerows(all_records)
    mp = os.path.join(BASE, "manifest.json")
    prev = json.load(open(mp)) if os.path.exists(mp) else {}
    mine = {m["id"] for m in manifest}
    # 合併後的 manifest 也含其他分支（#98）的條目：只更新本腳本負責的 id，其餘條目與欄位原樣保留
    kept = [d for d in prev.get("datasets", []) if d.get("id") not in mine]
    old_by_id = {d.get("id"): d for d in prev.get("datasets", [])}
    merged_list = []
    for m_ in manifest:
        base_ = dict(old_by_id.get(m_["id"], {})); base_.update(m_); merged_list.append(base_)
    out = dict(prev)
    out.update({"name": prev.get("name", "national_audit_public_datasets"), "version": VERSION, "timezone": "Asia/Taipei",
           "raw_dir": "data/national-audit/raw", "parsed_dir": "data/national-audit/parsed",
           "categories": ["central_final_accounts", "local_final_accounts", "audit_statistics", "audit_reports", "special_budget", "historical_audit_findings"],
           "parsed_record_schema": "docs/tianheng-audit/parsed-record.schema.json",
           "total_parsed_records_from_pr99": len(all_records), "datasets": merged_list + kept, "blocked_sources": blocked})
    out.setdefault("generated_at", datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat(timespec="seconds"))
    json.dump(out, open(mp, "w"), ensure_ascii=False, indent=1)
    for m in manifest:
        print(m["parse_status"], m.get("parsed_record_count"), m.get("size_bytes"), (m.get("sha256") or "")[:16], m["id"], m.get("integrity_check", ""))
    print("TOTAL", len(all_records))

if __name__ == "__main__":
    main()
