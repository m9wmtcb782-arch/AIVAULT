#!/usr/bin/env python3
"""Load official parsed national-audit rows and the 84-case baseline into Postgres-compatible SQL.
No large binaries. Does not invent numbers. Used by the operator / CI (service role), not by the public page.
"""
from __future__ import annotations

import argparse, json, os, re, sys
from pathlib import Path
from datetime import datetime, timezone, timedelta

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data/national-audit"
ALLOWED_CAT = {
    "central_final_accounts", "local_final_accounts", "audit_statistics",
    "audit_reports", "special_budget", "historical_audit_findings",
}
CAT_MAP = {
    "稅收／補徵退還": "audit_statistics",
    "決算／歲入修正繳庫": "audit_statistics",
    "決算／歲出剔除減列": "audit_statistics",
    "預算監督": "audit_statistics",
    "績效審計": "audit_statistics",
    "審計工作統計": "audit_statistics",
    "總決算審核報告": "audit_reports",
    "稅收／預算與實徵": "audit_statistics",
    "決算／歲入歲出": "central_final_accounts",
}
WIDE = [
    ("歲入", "revenue_final", "revenue_audited", "revenue_audit_adjustment"),
    ("歲出", "expenditure_final", "expenditure_audited", "expenditure_audit_adjustment"),
    ("歲入歲出餘絀", "balance_final", "balance_audited", "balance_audit_adjustment"),
]
YEAR_RE = re.compile(r"^\d{2,3}$")


def clean_year(v):
    s = str(v or "").strip().replace("年", "")
    if YEAR_RE.fullmatch(s):
        return s
    m = re.search(r"(?<!\d)(1[0-2]\d|\d{2})(?!\d)", str(v or ""))
    # only accept explicit 2-3 digit ROC year tokens, not from '1141-12月' left-to-right greed
    # For '114年1-12月' after removing 年 -> '1141-12月' is dirty. Prefer leading 11x before 月.
    m2 = re.search(r"(1[0-2]\d|\d{2})(?=年|度|$)", str(v or ""))
    if m2 and YEAR_RE.fullmatch(m2.group(1)):
        return m2.group(1)
    return None


def num(v):
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)) and v == v and abs(v) != float("inf"):
        return v
    return None


def first_num(*vals):
    for v in vals:
        n = num(v)
        if n is not None:
            return n
    return None


def map_category(raw, default="audit_statistics"):
    if raw in ALLOWED_CAT:
        return raw
    return CAT_MAP.get(raw, default)


def map_parse_status(d):
    st = d.get("parse_status")
    if st in ("ok", "text_verified", "FAILED", "BLOCKED"):
        return st
    if d.get("parsed_file"):
        return "ok"
    return "BLOCKED"


def datasets():
    man = json.loads((DATA / "manifest.json").read_text())
    rows = []
    for d in man.get("datasets") or []:
        year = clean_year(d.get("year")) or clean_year(d.get("period")) or clean_year(d.get("fiscal_year"))
        rec = {
            "id": d["id"],
            "name": d.get("name") or d["id"],
            "agency": d.get("agency") or "（未標示）",
            "category": map_category(d.get("category")),
            "fiscal_year": year,
            "official_url": d.get("official_url") or d.get("url"),
            "official_page": d.get("official_page"),
            "filename": d.get("filename") or d.get("original_filename") or d["id"],
            "format": d.get("format") or "unknown",
            "size_bytes": d.get("size_bytes") or d.get("bytes"),
            "sha256": d.get("sha256"),
            "downloaded_at": d.get("downloaded_at"),
            "parse_status": map_parse_status(d),
            "parsed_record_count": d.get("parsed_record_count"),
            "version": str(d.get("version") or man.get("version") or "v1"),
            "committed_to_git": bool(d.get("committed_to_git", True)),
            "notes": d.get("notes"),
        }
        if rec["sha256"] and not re.fullmatch(r"[0-9a-f]{64}", rec["sha256"]):
            rec["sha256"] = None
        rows.append(rec)
    return rows, man


def expand_records(doc, dataset, sha):
    out = []
    records = doc.get("records") or []
    doc_year = clean_year(doc.get("fiscal_year")) or clean_year(dataset.get("fiscal_year"))
    for idx, row in enumerate(records):
        if not isinstance(row, dict):
            continue
        base_extra = {k: v for k, v in row.items() if k not in {
            "fiscal_year", "agency", "account", "budget", "final_realized", "audited",
            "audit_adjustment", "source_sha256", "unit", "category"
        }}
        sha_r = row.get("source_sha256") or sha or doc.get("source_sha256") or doc.get("sha256") or dataset.get("sha256")
        if not sha_r or not re.fullmatch(r"[0-9a-f]{64}", str(sha_r)):
            continue
        year = clean_year(row.get("fiscal_year")) or doc_year or clean_year(row.get("period"))
        if not year:
            continue
        agency = str(row.get("agency") or row.get("government") or row.get("audit_office") or doc.get("agency") or dataset.get("agency") or "（未標示）")
        unit = row.get("unit") or doc.get("unit")
        category = row.get("category") or doc.get("category") or dataset.get("category")
        extra = {
            **base_extra,
            "table_title": row.get("table_title") or doc.get("table_name"),
            "official_page": row.get("official_page") or doc.get("official_page") or dataset.get("official_page"),
            "official_url": row.get("official_url") or doc.get("official_url") or dataset.get("official_url"),
            "original_filename": row.get("original_filename") or doc.get("original_filename") or dataset.get("filename"),
            "parsed_path": dataset.get("parsed_file"),
            "dataset_id": dataset["id"],
            "doc_kind": doc.get("kind"),
            "record_index": idx,
        }

        def push(account, budget, final_realized, audited, adj, extra_more=None):
            acc = str(account or "").strip()
            if not acc:
                return
            ex = dict(extra)
            if extra_more:
                ex.update(extra_more)
            out.append({
                "dataset_id": dataset["id"],
                "fiscal_year": year,
                "agency": agency,
                "account": acc,
                "budget": budget,
                "final_realized": final_realized,
                "audited": audited,
                "audit_adjustment": adj,
                "unit": unit,
                "source_sha256": sha_r,
                "category": category,
                "extra": ex,
            })

        wide = any(k in row for k in ("revenue_final", "expenditure_final", "balance_final"))
        canonical = ("account" in row or "item" in row or "account_title" in row) and not wide
        if wide:
            for acc, f, a, adj in WIDE:
                push(acc, num(row.get("budget")), num(row.get(f)), num(row.get(a)), num(row.get(adj)),
                     {"wide_source_account": acc, "identity_ok": row.get("identity_ok")})
            continue
        if canonical or row.get("account") or row.get("item") or row.get("account_title"):
            push(
                row.get("account") or row.get("account_title") or row.get("item"),
                first_num(row.get("budget"), row.get("budget_thousand")),
                first_num(row.get("final_realized"), row.get("final_account"), row.get("actual"), row.get("actual_thousand")),
                first_num(row.get("audited"), row.get("audited_realized")),
                first_num(row.get("audit_adjustment"), row.get("adjustment"), row.get("adjustment_realized")),
            )
            continue
        # statistical sheets (metric/value)
        metric = row.get("metric") or row.get("row_label") or row.get("sheet")
        if metric:
            push(metric, None, first_num(row.get("value"), row.get("amount")), None, None)
    return out


def parsed_rows(dataset_rows):
    by_id = {d["id"]: d for d in dataset_rows}
    man = json.loads((DATA / "manifest.json").read_text())
    all_rows = []
    skipped = []
    for d in man.get("datasets") or []:
        pf = d.get("parsed_file")
        if not pf:
            continue
        path = DATA / pf
        if not path.exists():
            skipped.append(f"missing {pf}")
            continue
        doc = json.loads(path.read_text())
        recs = expand_records(doc, {**by_id[d["id"]], "parsed_file": pf, "filename": by_id[d["id"]]["filename"]}, by_id[d["id"]].get("sha256"))
        all_rows.extend(recs)
        # update parsed_record_count to actual loaded
        by_id[d["id"]]["parsed_record_count"] = len(recs)
    # Official raw files whose parsed_file is only a .meta.json stub (MOF 16910, DGBAS 177589).
    raw_docs = load_raw_parse_docs()
    for doc in raw_docs:
        ds = by_id.get(doc["id"])
        if not ds:
            skipped.append("raw parse has no dataset " + doc["id"])
            continue
        recs = expand_records(doc, {**ds, "parsed_file": ds.get("filename"), "filename": ds["filename"]}, ds.get("sha256") or doc.get("source_sha256"))
        recs = [r for r in recs if str(r.get("fiscal_year") or "").isdigit() and int(r["fiscal_year"]) >= 110]
        all_rows.extend(recs)
        ds["parsed_record_count"] = (ds.get("parsed_record_count") or 0) + len(recs)
        if recs and not ds.get("fiscal_year"):
            years = sorted({r["fiscal_year"] for r in recs if r.get("fiscal_year")})
            # keep catalog year empty for multi-year series; rows carry fiscal_year
    return all_rows, skipped


def findings():
    doc = json.loads((DATA / "baseline/findings.json").read_text())
    out = []
    for c in doc.get("cases") or []:
        key = c.get("subject_key")
        sha = c.get("source_sha256") or c.get("source_pdf_sha256")
        if not key:
            continue
        reserved = {
            "subject_key", "fiscal_year", "agency", "account", "direction", "focus_area",
            "title", "finding_text", "page", "source_sha256", "official_url",
            "original_filename", "anomaly",
        }
        extra = {k: v for k, v in c.items() if k not in reserved}
        out.append({
            "subject_key": key,
            "fiscal_year": c.get("fiscal_year") or clean_year(c.get("report_year_label")),
            "agency": c.get("agency"),
            "account": c.get("account") or c.get("title"),
            "direction": c.get("direction"),
            "focus_area": c.get("focus_area"),
            "title": c.get("title") or c.get("finding_title_verbatim"),
            "finding_text": c.get("finding_text") or c.get("excerpt_verbatim"),
            "page": None if c.get("page") is None else str(c.get("page")),
            "source_sha256": sha if sha and re.fullmatch(r"[0-9a-f]{64}", str(sha)) else None,
            "official_url": c.get("official_url"),
            "original_filename": c.get("original_filename") or c.get("source_pdf"),
            "anomaly": c.get("anomaly"),
            "extra": extra,
        })
    return out


def sql_literal_json(obj) -> str:
    return "'%s'::jsonb" % json.dumps(obj, ensure_ascii=False).replace("'", "''")


def emit_upsert_sql(path: Path, datasets_rows, row_rows, find_rows, batch=400):
    parts = []
    # datasets
    ds_json = sql_literal_json(datasets_rows)
    parts.append(f"""
insert into public.national_audit_public_datasets (
  id, name, agency, category, fiscal_year, official_url, official_page, filename, format,
  size_bytes, sha256, downloaded_at, parse_status, parsed_record_count, version, committed_to_git, notes
)
select * from jsonb_to_recordset({ds_json}) as x(
  id text, name text, agency text, category text, fiscal_year text, official_url text, official_page text,
  filename text, format text, size_bytes bigint, sha256 text, downloaded_at timestamptz,
  parse_status text, parsed_record_count integer, version text, committed_to_git boolean, notes text
)
on conflict (id) do update set
  name = excluded.name, agency = excluded.agency, category = excluded.category,
  fiscal_year = excluded.fiscal_year, official_url = excluded.official_url, official_page = excluded.official_page,
  filename = excluded.filename, format = excluded.format, size_bytes = excluded.size_bytes,
  sha256 = excluded.sha256, downloaded_at = excluded.downloaded_at, parse_status = excluded.parse_status,
  parsed_record_count = excluded.parsed_record_count, version = excluded.version,
  committed_to_git = excluded.committed_to_git, notes = excluded.notes;
""")
    # replace parsed rows for these dataset ids (idempotent refresh)
    ids = [d["id"] for d in datasets_rows]
    parts.append("delete from public.national_audit_parsed_rows where dataset_id = any(%s);" % sql_literal_json(ids).replace("::jsonb", "::jsonb || '[]'::jsonb").replace("'::jsonb ||", ""))
    # simpler:
    parts[-1] = "delete from public.national_audit_parsed_rows where dataset_id in (%s);" % (
        ",".join("'" + i.replace("'", "''") + "'" for i in ids)
    )
    path.mkdir(parents=True, exist_ok=True)
    # write datasets+delete as batch 0
    files = []
    p0 = path / "00_datasets.sql"
    p0.write_text(parts[0] + "\n" + parts[-1] + "\n")
    files.append(p0)
    for i in range(0, len(row_rows), batch):
        chunk = row_rows[i:i+batch]
        body = f"""
insert into public.national_audit_parsed_rows (
  dataset_id, fiscal_year, agency, account, budget, final_realized, audited, audit_adjustment,
  unit, source_sha256, category, extra
)
select * from jsonb_to_recordset({sql_literal_json(chunk)}) as x(
  dataset_id text, fiscal_year text, agency text, account text, budget numeric,
  final_realized numeric, audited numeric, audit_adjustment numeric,
  unit text, source_sha256 text, category text, extra jsonb
);
"""
        pn = path / f"rows_{i:05d}.sql"
        pn.write_text(body)
        files.append(pn)
    # findings
    parts_f = f"""
insert into public.national_audit_official_findings (
  subject_key, fiscal_year, agency, account, direction, focus_area, title, finding_text,
  page, source_sha256, official_url, original_filename, anomaly, extra
)
select * from jsonb_to_recordset({sql_literal_json(find_rows)}) as x(
  subject_key text, fiscal_year text, agency text, account text, direction text, focus_area text,
  title text, finding_text text, page text, source_sha256 text, official_url text,
  original_filename text, anomaly boolean, extra jsonb
)
on conflict (subject_key) do update set
  fiscal_year = excluded.fiscal_year, agency = excluded.agency, account = excluded.account,
  direction = excluded.direction, focus_area = excluded.focus_area, title = excluded.title,
  finding_text = excluded.finding_text, page = excluded.page, source_sha256 = excluded.source_sha256,
  official_url = excluded.official_url, original_filename = excluded.original_filename,
  anomaly = excluded.anomaly, extra = excluded.extra;
"""
    pf = path / "zz_findings.sql"
    pf.write_text(parts_f)
    files.append(pf)
    return files


def load_raw_parse_docs():
    import subprocess
    script = ROOT / "scripts/national-audit/parse_raw_to_docs.mjs"
    r = subprocess.run(["node", str(script)], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit("parse_raw_to_docs failed: " + (r.stderr or r.stdout)[-800:])
    return json.loads(r.stdout)


def apply_sql_files(files, token, project="clcddygkaaqqtsbswgdf"):
    import urllib.error
    import urllib.request
    url = f"https://api.supabase.com/v1/projects/{project}/database/query"
    for path in files:
        sql = Path(path).read_text(encoding="utf-8")
        if not sql.strip():
            continue
        req = urllib.request.Request(
            url,
            data=json.dumps({"query": sql}).encode(),
            headers={
                "Authorization": "Bearer " + token,
                "Content-Type": "application/json",
                "User-Agent": "aivault-national-audit-upsert",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                resp.read()
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:800]
            raise SystemExit(f"SQL apply failed {path} HTTP {e.code}: {body}")
        print(json.dumps({"applied": str(path), "bytes": len(sql)}, ensure_ascii=False))



def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sql-dir", default="/tmp/na-load-sql")
    ap.add_argument("--apply", action="store_true", help="Apply generated SQL via Supabase Management API")
    ap.add_argument("--project", default="clcddygkaaqqtsbswgdf")
    args = ap.parse_args()
    ds, _ = datasets()
    rows, skipped = parsed_rows(ds)
    finds = findings()
    years = {}
    for r in rows:
        years[r["fiscal_year"]] = years.get(r["fiscal_year"], 0) + 1
    files = emit_upsert_sql(Path(args.sql_dir), ds, rows, finds)
    summary = {
        "datasets": len(ds),
        "parsed_rows": len(rows),
        "findings": len(finds),
        "rows_by_year": dict(sorted(years.items(), key=lambda kv: int(kv[0]) if str(kv[0]).isdigit() else 0)),
        "skipped": skipped,
        "sql_files": [str(p) for p in files],
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if args.apply:
        token = (os.environ.get("SUPABASE_ACCESS_TOKEN") or "").strip()
        if not token:
            print("BLOCKED: SUPABASE_ACCESS_TOKEN is not set; official rows were not upserted.")
            sys.exit(0)
        apply_sql_files(files, token, args.project)


if __name__ == "__main__":
    main()
