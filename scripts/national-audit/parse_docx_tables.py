#!/usr/bin/env python3
"""從審計部 Word（docx）決算審定表抽出標準列。

只抓同時有「預算數」「決算數」「決算審定數」欄的表；欄位依表頭文字定位，不猜數字。
'－' 在官方表中表示該欄金額為零（無），解析為 0；空白儲存格解析為 null。
"""
import io, re, zipfile, docx

NUM_RE = re.compile(r"^[-－]?\s*[\d,]+(\.\d+)?$")

def num(s):
    s = (s or "").strip().replace("\u3000", " ")
    if s in ("－", "-", "—", "─"): return 0.0
    if not s: return None
    neg = s.startswith("-") or s.startswith("－") or s.startswith("(")
    t = re.sub(r"[^\d.]", "", s)
    if not t: return None
    try: v = float(t)
    except ValueError: return None
    return -v if neg else v

def zip_name(i):
    return i.filename if i.flag_bits & 0x800 else i.filename.encode("cp437").decode("big5", "replace")

def rows_of(table):
    out = []
    for r in table.rows:
        try: cells = [c.text.strip().replace("\n", "/") for c in r.cells]
        except Exception: continue
        if not out or cells != out[-1]: out.append(cells)
    return out

def locate(rows):
    """回傳 (header_end, cols) 或 None。cols: name, budget, final_total, audited_total, adjustment"""
    for i, r in enumerate(rows[:8]):
        if "預算數" in r and "決算數" in r and any(x.startswith("決算審") and "比較" not in x for x in r):
            sub = rows[i+1] if i+1 < len(rows) else r
            def first(pred, row):
                for j, x in enumerate(row):
                    if pred(x): return j
                return None
            def group_total(label):
                idxs = [j for j, x in enumerate(r) if x == label]
                if not idxs: return None
                for j in idxs:
                    if j < len(sub) and sub[j] == "合計": return j
                return idxs[0] if len(idxs) == 1 else None
            cols = {
                "name": first(lambda x: x == "名稱", sub) if "名稱" in sub else first(lambda x: "名稱" in x or x == "科目", r),
                "budget": first(lambda x: x == "預算數", r),
                "final_total": group_total("決算數"),
                "audited_total": group_total(next(x for x in r if x.startswith("決算審") and "比較" not in x)),
                "adjustment": None,
            }
            adj = [j for j, x in enumerate(r) if "審定數與" in x and "決算數比較" in x.replace("/", "") and "預算" not in x]
            for j in adj:
                if j < len(sub) and sub[j] == "金額": cols["adjustment"] = j; break
            if cols["name"] is None or cols["budget"] is None or cols["final_total"] is None or cols["audited_total"] is None:
                return None
            return i + 2, cols
    return None

def table_titles(d):
    """每個表格前最近一段非空段落文字，作為表名脈絡。"""
    titles, last = [], ""
    for el in d.element.body.iterchildren():
        tag = el.tag.split('}')[-1]
        if tag == "p":
            txt = "".join(n.text or "" for n in el.iter() if n.tag.endswith('}t')).strip()
            if txt and not txt.startswith("單位"): last = txt
        elif tag == "tbl":
            titles.append(last)
    return titles

def parse_docx_bytes(data, doc_label):
    d = docx.Document(io.BytesIO(data))
    titles = table_titles(d)
    results = []
    for ti, t in enumerate(d.tables):
        rows = rows_of(t)
        loc = locate(rows)
        if not loc: continue
        start, c = loc
        for r in rows[start:]:
            if max(c.values(), key=lambda v: v or 0) >= len(r): continue
            name = re.sub(r"\s+", "", r[c["name"]]).strip("()（）")
            if not name or NUM_RE.match(name): continue
            b, f, a = num(r[c["budget"]]), num(r[c["final_total"]]), num(r[c["audited_total"]])
            adj = num(r[c["adjustment"]]) if c["adjustment"] is not None else None
            if b is None and f is None and a is None: continue
            results.append({"table_index": ti, "table_title": titles[ti] if ti < len(titles) else "", "name": name, "budget": b, "final_realized": f, "audited": a, "audit_adjustment": adj})
    return results

def parse_zip(path):
    z = zipfile.ZipFile(path)
    out = {}
    for i in z.infolist():
        n = zip_name(i)
        if n.lower().endswith(".docx"):
            try: out[n] = parse_docx_bytes(z.read(i), n)
            except Exception as e: out[n] = {"error": str(e)[:200]}
    return out
