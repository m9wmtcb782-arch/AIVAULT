#!/usr/bin/env python3
"""Official judicial clerk exam source discovery and private Supabase ingestion.

Never publishes unverified material. Never guesses question boundaries or answers.
Required for --ingest:
  SUPABASE_URL=https://<project>.supabase.co
  SUPABASE_SERVICE_ROLE_KEY=<server-side secret; never commit or expose>
The target bucket must already exist and remain private.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

CSV_URL = "https://wwwc.moex.gov.tw/main/Exam/wHandExamQandA_CSV.ashx"
BUCKET = "aivault-files"
YEARS = set(range(110, 116))
GRADE_NAMES = {3: "三等", 4: "四等"}

ALIASES = {
    "year": ("考試年度", "年度"),
    "exam": ("考試名稱", "考試"),
    "grade": ("等級分類", "考試及等別", "等級"),
    "category": ("類科組別", "類科", "類科名稱"),
    "subject": ("科目全名", "科目名稱", "科目"),
    "session": ("節次",),
    "question_url": ("試題網址", "試題連結"),
    "answer_url": ("測驗式試題答案網址", "標準答案網址", "答案網址"),
    "corrected_answer_url": ("更正答案網址", "更正測驗式試題答案網址"),
    "format": ("試題型態",),
    "notes": ("備註",),
}

def clean(value):
    return re.sub(r"\s+", "", str(value or "")).strip()

def field(row, key):
    for name in ALIASES[key]:
        if name in row and row[name] not in (None, ""):
            return str(row[name]).strip()
    return ""

def roc_year(value):
    match = re.search(r"(?<!\d)(1\d{2})(?!\d)", str(value or ""))
    return int(match.group(1)) if match else None

def grade_number(value):
    text = str(value or "")
    if "三等" in text:
        return 3
    if "四等" in text:
        return 4
    return None

def is_target(row):
    year = roc_year(field(row, "year"))
    grade = grade_number(field(row, "grade") + " " + field(row, "exam"))
    category = field(row, "category")
    exam = field(row, "exam")
    return (
        year in YEARS
        and grade in (3, 4)
        and "法院書記官" in category
        and ("司法人員" in exam or "司法" in exam)
    )

def decode_csv(raw):
    for encoding in ("utf-8-sig", "big5", "cp950"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise ValueError("官方 CSV 編碼無法辨識，停止匯入，不猜測欄位。")

def fetch_csv():
    req = Request(CSV_URL, headers={"User-Agent": "AIVAULT-ClerkExam-Importer/1.0"})
    with urlopen(req, timeout=45) as response:
        if response.status != 200:
            raise RuntimeError(f"官方 CSV HTTP {response.status}")
        raw = response.read()
    text = decode_csv(raw)
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("官方 CSV 沒有標題列。")
    missing = [key for key in ("year", "exam", "grade", "category", "subject", "question_url") if not any(a in reader.fieldnames for a in ALIASES[key])]
    if missing:
        raise ValueError("CSV 欄位不完整，缺少：" + ", ".join(missing) + "；已停止，不會建立錯誤清單。")
    rows = [dict(r) for r in reader if is_target(r)]
    rows.sort(key=lambda r: (roc_year(field(r,"year")), grade_number(field(r,"grade")+" "+field(r,"exam")), field(r,"subject"), field(r,"session")))
    return rows

def manifest_rows(rows):
    result = []
    for row in rows:
        y = roc_year(field(row,"year"))
        g = grade_number(field(row,"grade")+" "+field(row,"exam"))
        result.append({
            "roc_year": y,
            "exam_year": y + 1911,
            "grade": g,
            "exam_name": field(row,"exam"),
            "category": field(row,"category"),
            "subject_code": "NOT_LISTED",
            "session": field(row,"session"),
            "subject_name": field(row,"subject"),
            "question_type": field(row,"format"),
            "question_url": field(row,"question_url"),
            "answer_url": field(row,"answer_url"),
            "corrected_answer_url": field(row,"corrected_answer_url"),
            "official_portal_url": "https://wwwq.moex.gov.tw/exam/wFrmExamQandASearch.aspx",
            "notes": field(row,"notes"),
            "official_dataset_url": "https://data.gov.tw/dataset/170565",
            "official_csv_url": CSV_URL,
            "discovery_status": "OFFICIAL_LINK_LISTED_NOT_FILE_VERIFIED",
        })
    return result

def validate_official_url(url):
    parsed = urlparse(str(url or ""))
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not (host == "moex.gov.tw" or host.endswith(".moex.gov.tw")):
        raise ValueError(f"非考選部 HTTPS 官方網域，拒絕下載：{url}")
    return url

def validate_manifest(rows):
    if not isinstance(rows, list) or not rows:
        raise ValueError("官方清單必須是非空陣列。")
    for index, row in enumerate(rows, start=1):
        required = ("roc_year", "grade", "exam_name", "category", "subject_name", "question_url")
        missing = [key for key in required if not row.get(key)]
        if missing:
            raise ValueError(f"清單第 {index} 筆缺少必要欄位：{', '.join(missing)}")
        if row["roc_year"] not in YEARS or row["grade"] not in (3, 4):
            raise ValueError(f"清單第 {index} 筆年度或等級超出 110–115 年三、四等範圍。")
        if "法院書記官" not in str(row["category"]) or not any(term in str(row["exam_name"]) for term in ("司法", "司法人員")):
            raise ValueError(f"清單第 {index} 筆不是法院書記官司法考試資料。")
        validate_official_url(row["question_url"])
        if row.get("answer_url"):
            validate_official_url(row["answer_url"])
        if row.get("corrected_answer_url"):
            validate_official_url(row["corrected_answer_url"])
    return rows

def download(url, destination):
    validate_official_url(url)
    req = Request(url, headers={"User-Agent": "AIVAULT-ClerkExam-Importer/1.0"})
    with urlopen(req, timeout=90) as response:
        validate_official_url(response.geturl())
        if response.status != 200:
            raise RuntimeError(f"PDF HTTP {response.status}: {url}")
        content = response.read()
    if not content.startswith(b"%PDF-"):
        raise ValueError(f"連結回傳內容不是 PDF，拒絕保存：{url}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(content)
    return content

def sha256(data):
    return hashlib.sha256(data).hexdigest()

def source_identity(file_hash, row, document_type):
    """Preserve the complete source provenance used by migration 003."""
    return (
        file_hash,
        int(row["roc_year"]),
        int(row["grade"]),
        str(row["subject_name"]),
        str(document_type),
        str(row.get("exam_name") or ""),
        str(row.get("category") or ""),
        str(row.get("session") or ""),
    )

def storage_object_path(file_hash):
    """Store each distinct PDF binary once, independent of its provenance rows."""
    if not re.fullmatch(r"[a-f0-9]{64}", str(file_hash)):
        raise ValueError("Storage object path requires a lowercase SHA-256 digest.")
    return f"clerk-exams/sha256/{file_hash}.pdf"

def supabase_request(method, path, key, body=None, data=None, content_type=None, prefer=None, extra_headers=None):
    import requests
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if content_type:
        headers["Content-Type"] = content_type
    if prefer:
        headers["Prefer"] = prefer
    if extra_headers:
        headers.update(extra_headers)
    base = os.environ["SUPABASE_URL"].rstrip("/")
    response = requests.request(method, base + path, headers=headers, json=body, data=data, timeout=120)
    if response.status_code >= 400:
        raise RuntimeError(f"Supabase {method} {path} HTTP {response.status_code}: {response.text[:600]}")
    return response

def extract_pdf_pages(pdf_bytes):
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(pdf_bytes), strict=False)
    pages = []
    for number, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        pages.append({
            "page_number": number,
            "extracted_text": text,
            "extraction_method": "pypdf",
            "extraction_status": "TEXT_EXTRACTED" if text else "IMAGE_ONLY",
            "review_status": "NOT_REVIEWED" if text else "NEEDS_OCR",
            "page_sha256": sha256(text.encode("utf-8")) if text else None,
        })
    return pages

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=("discover","validate","ingest"), default="discover")
    parser.add_argument("--out-dir", default="data/clerk-exams")
    parser.add_argument("--manifest", default="data/clerk-exams/official-manifest-110-115.json")
    parser.add_argument("--limit", type=int, default=0, help="Optional test cap; 0 means all rows.")
    parser.add_argument("--confirm-official-manifest", action="store_true", help="Required after manually checking the generated official manifest.")
    args = parser.parse_args()
    out_dir = Path(args.out_dir)
    manifest_path = Path(args.manifest)

    if args.mode == "discover":
        rows = manifest_rows(fetch_csv())
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
        counts = {}
        for row in rows:
            key = f"{row['roc_year']}年 / {row['grade']}等"
            counts[key] = counts.get(key, 0) + 1
        print(json.dumps({"status":"DISCOVERED_OFFICIAL_LINKS","rows":len(rows),"by_year_grade":counts,"manifest":str(manifest_path)}, ensure_ascii=False, indent=2))
        return

    if args.mode == "validate":
        rows = validate_manifest(json.loads(manifest_path.read_text(encoding="utf-8")))
        counts = {}
        for row in rows:
            key = str(row["roc_year"]) + "年 / " + str(row["grade"]) + "等"
            counts[key] = counts.get(key, 0) + 1
        subjects = sorted({row["subject_name"] for row in rows})
        question_urls = {row["question_url"] for row in rows}
        answer_urls = {row["answer_url"] for row in rows if row.get("answer_url")}
        expected_pairs = [(year, grade) for year in sorted(YEARS) for grade in (3, 4)]
        coverage = {
            f"{year}年 / {grade}等": counts.get(f"{year}年 / {grade}等", 0)
            for year, grade in expected_pairs
        }
        missing_pairs = [key for key, count in coverage.items() if count == 0]
        print(json.dumps({
            "status": "MANIFEST_VALID_WITH_COVERAGE_GAPS" if missing_pairs else "MANIFEST_VALID",
            "rows": len(rows),
            "by_year_grade": counts,
            "six_year_grade_matrix": coverage,
            "coverage_gaps_require_official_portal_check": missing_pairs,
            "distinct_subjects": subjects,
            "missing_answer_url_rows": sum(1 for row in rows if not row.get("answer_url")),
            "duplicate_question_urls": len(rows) - len(question_urls),
            "distinct_answer_urls": len(answer_urls),
            "manifest": str(manifest_path),
        }, ensure_ascii=False, indent=2))
        return

    if not args.confirm_official_manifest:
        raise SystemExit("匯入前必須人工核對官方清單，並明確加上 --confirm-official-manifest。")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not key or not os.environ.get("SUPABASE_URL"):
        raise SystemExit("缺少 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY；不得把金鑰寫入程式或 Git。")
    rows = validate_manifest(json.loads(manifest_path.read_text(encoding="utf-8")))
    if args.limit:
        rows = rows[:args.limit]
    import requests  # noqa: F401
    processed_sources, errors = 0, []
    download_cache = {}
    stored_hashes = set()
    for row in rows:
        for doc_type, url in (("question", row["question_url"]), ("answer", row.get("answer_url")), ("corrected_answer", row.get("corrected_answer_url"))):
            if not url:
                continue
            try:
                slug = re.sub(r"[^A-Za-z0-9_-]+", "-", row["subject_name"]).strip("-")[:60] or "subject"
                local = out_dir / str(row["roc_year"]) / str(row["grade"]) / f"{slug}-{doc_type}.pdf"
                if url not in download_cache:
                    download_cache[url] = download(url, local)
                else:
                    content = download_cache[url]
                    local.parent.mkdir(parents=True, exist_ok=True)
                    local.write_bytes(content)
                content = download_cache[url]
                digest = sha256(content)
                # One physical object per content hash; multiple source rows may reference it.
                storage_path = storage_object_path(digest)
                if digest not in stored_hashes:
                    supabase_request("POST", f"/storage/v1/object/{BUCKET}/{quote(storage_path, safe='/')}", key,
                                     data=content, content_type="application/pdf", extra_headers={"x-upsert": "true"})
                source = {
                    "exam_year": row["exam_year"], "roc_year": row["roc_year"], "grade": row["grade"],
                    "exam_type": row["exam_name"], "subject_code": row["subject_code"],
                    "subject_name": row["subject_name"], "document_type": doc_type,
                    "storage_bucket": BUCKET, "storage_path": storage_path,
                    "official_source_url": url, "file_name": local.name,
                    "file_sha256": digest, "file_size_bytes": len(content),
                    "verification_status": "NOT_VERIFIED",
                    "metadata": {"category":row["category"],"session":row.get("session"),"question_type":row.get("question_type"),"notes":row["notes"],
                                 "dataset_url":row.get("official_dataset_url"),"csv_url":row.get("official_csv_url"),"portal_url":row.get("official_portal_url"),
                }
                try:
                    inserted = supabase_request("POST", "/rest/v1/clerk_exam_sources?select=id", key,
                                                body=source, prefer="return=representation").json()
                    source_id = inserted[0]["id"]
                except RuntimeError as exc:
                    if "HTTP 409" not in str(exc):
                        raise
                    identity = source_identity(digest, row, doc_type)
                    filters = (
                        f"file_sha256=eq.{identity[0]}&roc_year=eq.{identity[1]}"
                        f"&grade=eq.{identity[2]}&subject_name={quote(identity[3], safe='')}"
                        f"&document_type=eq.{identity[4]}&exam_type=eq.{quote(identity[5], safe='')}"
                        f"&metadata->>category=eq.{quote(identity[6], safe='')}"
                        f"&metadata->>session=eq.{quote(identity[7], safe='')}&select=id"
                    )
                    existing = supabase_request("GET", f"/rest/v1/clerk_exam_sources?{filters}", key).json()
                    if not existing:
                        raise
                    source_id = existing[0]["id"]
                pages = extract_pdf_pages(content)
                for start in range(0, len(pages), 40):
                    supabase_request("POST", "/rest/v1/clerk_exam_source_pages", key,
                                     body=[dict(p, source_id=source_id) for p in pages[start:start+40]],
                                     prefer="resolution=ignore-duplicates,return=minimal")
                processed_sources += 1
                stored_hashes.add(digest)
                print(f"STORED_NOT_VERIFIED {row['roc_year']} {row['grade']}等 {row['subject_name']} {doc_type} pages={len(pages)} sha256={digest}")
                time.sleep(0.15)
            except Exception as exc:
                errors.append({"year":row["roc_year"],"grade":row["grade"],"subject":row["subject_name"],"type":doc_type,"error":str(exc)})
                print(f"FAILED {row['roc_year']} {row['subject_name']} {doc_type}: {exc}", file=sys.stderr)
    report = {"status":"PARTIAL" if errors else "STORED_NOT_VERIFIED","processed_source_records":processed_sources,"unique_pdf_objects":len(stored_hashes),"errors":errors}
    (out_dir / "ingest-report.json").parent.mkdir(parents=True, exist_ok=True)
    (out_dir / "ingest-report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps(report,ensure_ascii=False,indent=2))
    if errors:
        raise SystemExit(2)

if __name__ == "__main__":
    main()
