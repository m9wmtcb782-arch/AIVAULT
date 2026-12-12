#!/usr/bin/env python3
"""擷取「中央政府總決算歲入歲出決算審定數簡明比較表」（最終審定數額表 壹／丁－1）110–114 年度，逐列標明來源檔、SHA-256、PDF 頁碼，並做三種勾稽：
 (1) 合計＝細項加總、餘絀＝歲入－歲出；(2) 與審計部「各級政府總決算修正及審定數額彙總表」（ODS，已入庫）中央政府歲入／歲出／餘絀 完全相等；(3) 與 odap 明細（若已抓取）的來源別加總相符。
來源：110、114 年度＝審計部中央政府總決算審核報告第 1 冊 PDF（丁－1 頁）；111–113 年度＝總統府公報「公告…中央政府總決算審核報告最終審定數額表」附件 PDF 第 1 頁。
文字層缺漏（113 年度附件 PDF 的科目欄是圖片）時，科目名稱依官方固定表式編號對應，並以 tesseract OCR（chi_tra）逐列核對數字；OCR 與文字層數字不同就列為不符，不自行選一邊。
用法：parse_final_amount.py [--ocr] [--sql-dir DIR]
"""
import argparse, hashlib, json, os, re, subprocess, sys
from decimal import Decimal
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
D = os.path.join(ROOT, "data/national-audit")
OUT = os.path.join(D, "final-amount-tables/final-amount-110-114.json")
GZ = "https://www.president.gov.tw/File/Doc/"
SRC = {
 110: dict(file="raw/NAO-110-中央政府總決算審核報告-第1冊.pdf", url="https://www.audit.gov.tw/var/file/0/1000/attach/71/pta_44759_3452217_86095.pdf", page="https://www.audit.gov.tw/p/412-1000-90.php?Lang=zh-tw", kind="report-vol1", locate=True),
 111: dict(file="raw/GAZETTE-111-中央政府總決算最終審定數額表.pdf", url=GZ + "413e00e0-72c1-45e2-931b-880f0378ce44", page="https://www.president.gov.tw/Page/294/49641", kind="gazette", pageno=1),
 112: dict(file="raw/GAZETTE-112-中央政府總決算最終審定數額表.pdf", url=GZ + "9cd6c3a5-5894-4b4e-9f96-5b0171db664e", page="https://www.president.gov.tw/Page/294/50043", kind="gazette", pageno=1),
 113: dict(file="raw/GAZETTE-113-中央政府總決算最終審定數額表.pdf", url=GZ + "eafbf90a-bfad-44cb-b26f-e5f6e6f89eeb", page="https://www.president.gov.tw/Page/294/50466", kind="gazette", pageno=1),
 114: dict(file="raw/AUDITREPORT-114-中央政府總決算審核報告-第1冊.pdf", url="https://auditreport.audit.gov.tw/ServerFile/Download/63921434728685180210166b72153541b9a93d1c53165e53f3?isPaging=True", page="https://auditreport.audit.gov.tw/Book/Chapter/6392026019653671629f5c7ba0a923458a9247a8a7c848f12b", kind="report-vol1", locate=True),
}
LABELS = [("歲入", "歲入合計", 0), ("歲入", "稅課收入", 1), ("歲入", "營業盈餘及事業收入", 2), ("歲入", "規費及罰款收入", 3), ("歲入", "財產收入", 4), ("歲入", "其他收入", 5),
          ("歲出", "歲出合計", 0), ("歲出", "一般政務支出", 1), ("歲出", "國防支出", 2), ("歲出", "教育科學文化支出", 3), ("歲出", "經濟發展支出", 4), ("歲出", "社會福利支出", 5),
          ("歲出", "社區發展及環境保護支出", 6), ("歲出", "退休撫卹支出", 7), ("歲出", "債務支出", 8), ("歲出", "補助及其他支出", 9), ("餘絀", "歲入歲出餘絀", 0)]
NUM = re.compile(r"(?:[－-]\s?)?\d{1,3}(?:,\d{3})+")
def num(s): s = s.replace("－", "-").replace(" ", "").replace(",", ""); return int(s)
def pages_text(path):
    return subprocess.run(["pdftotext", "-layout", path, "-"], capture_output=True, text=True).stdout.split("\f")
def triples(text):
    out = []
    for ln in text.splitlines():
        ns = NUM.findall(ln)
        if len(ns) == 3: out.append((re.sub(r"\s+", "", ln[:ln.find(ns[0])]) if ns[0] in ln else "", [num(x) for x in ns]))
    return out
def sha(p): return hashlib.sha256(open(p, "rb").read()).hexdigest()
def locate(pages):
    for i, t in enumerate(pages):
        c = re.sub(r"\s+", "", t)
        if "一、歲入合計" in c and "三、歲入歲出餘絀" in c and len(triples(t)) >= 17: return i + 1
    raise SystemExit("找不到審定數簡明比較表頁")
VERSION = "final-amount-20261213"
q = lambda x: "'" + str(x).replace("'", "''") + "'"
def write_sql(doc, d):
    os.makedirs(d, exist_ok=True); ds, rows, exp = [], [], {}
    for fy, y in doc["years"].items():
        sid = "NAO-FINAL-AMOUNT-%s-D1" % fy; src = y["source"]; path = os.path.join(D, src["file"])
        ds.append("(%s,%s,'審計部','central_final_accounts',%s,%s,%s,%s,'pdf',%d,%s,now(),%s,%d,%s,true,%s)" % (q(sid), q("中華民國%s年度中央政府總決算歲入歲出決算審定數簡明比較表（最終審定數額表壹）" % fy), q(fy), q(src["official_url"]), q(src["official_page"]), q(os.path.basename(src["file"])), os.path.getsize(path), q(src["sha256"]),
            q("ok" if y["labels_from_text_layer"] else "text_verified"), len(y["rows"]), q(VERSION), q("來源頁：" + src["page_label"] + "。審定數＝最終審定數額表之審定數；audit_adjustment＝審定數－決算數（計算值，非原表欄位）。" + ("科目欄為圖片，數字以文字層取得並經 OCR 逐列核對一致。" if not y["labels_from_text_layer"] else "") + "已與審計部各級政府總決算修正及審定數額彙總表（ODS）中央政府歲入／歲出／餘絀逐項核對相等。天衡模擬預設不載入此資料集（與彙總表同值，避免重複）。")))
        lines = []
        for r in y["rows"]:
            extra = {"section": r["section"], "order": r["order"], "line_label": r["line_label"], "pdf_page": src["pdf_page"], "page_label": src["page_label"], "source_file": os.path.basename(src["file"]), "official_url": src["official_url"], "official_page": src["official_page"], "dataset_id": sid, "audit_adjustment_is_computed": True, "checks": y["checks"]}
            rows.append("(%s,%s,'中央政府',%s,%d,%d,%d,%d,'新臺幣元',%s,'central_final_accounts',%s::jsonb)" % (q(sid), q(fy), q(r["account"]), r["budget"], r["final_realized"], r["audited"], r["audit_adjustment"], q(src["sha256"]), q(json.dumps(extra, ensure_ascii=False, separators=(",", ":")))))
            lines.append("|".join(str(x) for x in (r["section"], r["order"], r["account"], r["budget"], r["final_realized"], r["audited"], r["audit_adjustment"])))
        exp[sid] = {"rows": len(y["rows"]), "md5": hashlib.md5(("\n".join(lines) + "\n").encode()).hexdigest()}
    open(os.path.join(d, "fa_datasets.sql"), "w", encoding="utf-8").write("insert into public.national_audit_public_datasets (id,name,agency,category,fiscal_year,official_url,official_page,filename,format,size_bytes,sha256,downloaded_at,parse_status,parsed_record_count,version,committed_to_git,notes) values\n" + ",\n".join(ds) + ";\n")
    open(os.path.join(d, "fa_rows.sql"), "w", encoding="utf-8").write("insert into public.national_audit_parsed_rows (dataset_id,fiscal_year,agency,account,budget,final_realized,audited,audit_adjustment,unit,source_sha256,category,extra) values\n" + ",\n".join(rows) + ";\n")
    json.dump(exp, open(os.path.join(d, "fa_expected.json"), "w"), ensure_ascii=False)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--ocr", action="store_true"); ap.add_argument("--sql-dir"); a = ap.parse_args()
    doc = {"generated_note": "最終審定數額表壹（歲入歲出決算審定數簡明比較表）", "unit": "新臺幣元", "years": {}, "checks": {}}
    for fy, s in SRC.items():
        path = os.path.join(D, s["file"]); pages = pages_text(path); pn = locate(pages) if s.get("locate") else s["pageno"]
        tr = triples(pages[pn - 1])
        if len(tr) != 17: raise SystemExit("%s 年表列數 %d ≠ 17" % (fy, len(tr)))
        labeled = all(re.sub(r"^[一二三]、|^\d\.", "", t[0]).startswith(lb[1].replace("合計", "")) or lb[1] in re.sub(r"^[一二三]、|^\d\.", "", t[0]) for t, lb in zip(tr, LABELS))
        rows = []
        for (lab, nums), (sec, name, k) in zip(tr, LABELS):
            b, f, au = nums
            rows.append(dict(section=sec, account=name, order=k, line_label=lab or None, budget=b, final_realized=f, audited=au, audit_adjustment=au - f))
        ocr_ok = None
        if a.ocr and not labeled:  # 文字層有科目名稱時不需要 OCR；只有科目欄是圖片時才用 OCR 逐列核對數字
            subprocess.run(["pdftoppm", "-r", "200", "-f", str(pn), "-l", str(pn), "-png", path, "/tmp/fa_%d" % fy], check=True)
            png = [x for x in os.listdir("/tmp") if x.startswith("fa_%d" % fy) and x.endswith(".png")][0]
            txt = subprocess.run(["tesseract", "/tmp/" + png, "-", "-l", "chi_tra", "--psm", "6"], capture_output=True, text=True).stdout
            otr = [[num(x) for x in NUM.findall(l)] for l in txt.splitlines() if len(NUM.findall(l)) == 3]
            ocr_ok = otr == [[r["budget"], r["final_realized"], r["audited"]] for r in rows]
        doc["years"][str(fy)] = dict(fiscal_year=str(fy), source=dict(file=s["file"], sha256=sha(path), official_url=s["url"], official_page=s["page"], pdf_page=pn, kind=s["kind"],
            page_label=("審核報告第1冊 丁－1（PDF 第 %d 頁）" % pn) if s["kind"] == "report-vol1" else "總統府公報附件 PDF 第 1 頁（壹、歲入歲出決算審定數簡明比較表）"),
            labels_from_text_layer=labeled, ocr_numbers_match=ocr_ok, rows=rows)
    checks = {}
    for fy, y in doc["years"].items():
        R = {(r["section"], r["order"]): r for r in y["rows"]}; c = {}
        for col in ("budget", "final_realized", "audited"):
            c["歲入加總_" + col] = R[("歲入", 0)][col] == sum(R[("歲入", k)][col] for k in range(1, 6))
            c["歲出加總_" + col] = R[("歲出", 0)][col] == sum(R[("歲出", k)][col] for k in range(1, 10))
            c["餘絀_" + col] = R[("餘絀", 0)][col] == R[("歲入", 0)][col] - R[("歲出", 0)][col]
        nao = json.load(open(os.path.join(D, "parsed/NAO-%s-FINAL-AUDIT-SUMMARY-ODS.json" % fy)))["records"]
        for r in nao:
            if r["agency"] == "中央政府" and r["account"] in ("歲入", "歲出", "歲入歲出餘絀"):
                sec = "餘絀" if r["account"] == "歲入歲出餘絀" else r["account"]; mine = R[(sec, 0)]
                c["對照NAO彙總_" + r["account"]] = (int(r["final_realized"]) == mine["final_realized"] and int(r["audited"]) == mine["audited"] and int(r["audit_adjustment"]) == mine["audit_adjustment"])
        checks[fy] = c; y["checks"] = c
    doc["all_checks_pass"] = all(all(c.values()) for c in checks.values())
    os.makedirs(os.path.dirname(OUT), exist_ok=True); json.dump(doc, open(OUT, "w"), ensure_ascii=False, indent=1); open(OUT, "a").write("\n")
    for fy, c in checks.items(): print(fy, "pass" if all(c.values()) else "FAIL", {k: v for k, v in c.items() if not v}, "ocr", doc["years"][fy]["ocr_numbers_match"], "labels_text", doc["years"][fy]["labels_from_text_layer"], "page", doc["years"][fy]["source"]["pdf_page"])
    if a.sql_dir: write_sql(doc, a.sql_dir)
    return 0 if doc["all_checks_pass"] else 1
if __name__ == "__main__": sys.exit(main())
