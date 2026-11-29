#!/usr/bin/env python3
"""Build a Traditional Chinese 17-chapter PDF via HTML + Chrome print-to-pdf."""
from __future__ import annotations

import argparse
import json
import subprocess
import tempfile
from collections import Counter
from pathlib import Path

CLASS_LABEL = {
    "both": "雙方共同發現",
    "tianheng_only": "只有天衡發現",
    "nao_only": "只有審計部 AI 發現",
    "conflict": "結論相反或不一致",
    "insufficient": "證據不足或無法比對",
}
RISK_LABEL = {"low": "低", "medium": "中", "high": "高", "critical": "重大"}


def esc(s):
    return (str(s or "")
            .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;"))


def short(text, n=200):
    s = " ".join(str(text or "").split())
    return s if len(s) <= n else s[: n - 1] + "…"


def pct(v):
    return "—" if v is None else f"{v * 100:.1f}%"


def table(headers, rows):
    thead = "".join(f"<th>{esc(h)}</th>" for h in headers)
    body = []
    for r in rows:
        body.append("<tr>" + "".join(f"<td>{esc(c)}</td>" for c in r) + "</tr>")
    return f"<table><thead><tr>{thead}</tr></thead><tbody>{''.join(body)}</tbody></table>"


def bars(findings):
    counts = Counter((f.get("risk_level") or "unknown") for f in findings)
    order = [("low", "低"), ("medium", "中"), ("high", "高"), ("critical", "重大")]
    mx = max([counts.get(k, 0) for k, _ in order] + [1])
    parts = []
    for key, lab in order:
        v = counts.get(key, 0)
        h = int(140 * v / mx)
        parts.append(
            f'<div class="bar"><div class="col" style="height:{h}px"></div>'
            f'<div class="lab">{lab}<br>{v}</div></div>'
        )
    return '<div class="chart"><div class="caption">天衡風險分級件數（不是處分統計）</div><div class="bars">' + "".join(parts) + "</div></div>"



def narratives_html(findings, limit=40):
    parts = []
    for f in (findings or [])[:limit]:
        narr = f.get("narrative") or ""
        if not narr:
            continue
        title = esc(f.get("title") or f.get("subject_key"))
        parts.append("<h3 style='font-size:12px;margin:10px 0 4px'>" + title + "</h3><p>" + esc(narr) + "</p>")
    return "".join(parts) if parts else "<p>（本報告沒有引擎產生的問題敘述）</p>"

def html_report(report: dict) -> str:
    """Render via the JS builder so the page export and this tool stay identical."""
    here = Path(__file__).resolve().parent
    renderer = here / "render-html.mjs"
    with tempfile.TemporaryDirectory() as td:
        src = Path(td) / "report.json"
        out = Path(td) / "report.html"
        src.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
        r = subprocess.run(
            ["node", str(renderer), str(src), str(out)],
            capture_output=True, text=True,
        )
        if r.returncode != 0 or not out.exists():
            raise SystemExit(f"render-html failed: {r.returncode} {r.stderr[-800:]}")
        return out.read_text(encoding="utf-8")


def build(report: dict, out: Path) -> str:
    html = html_report(report)
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    html_path = out.with_suffix(".html")
    html_path.write_text(html, encoding="utf-8")
    cmd = [
        "google-chrome", "--headless=new", "--disable-gpu", "--no-sandbox",
        "--disable-dev-shm-usage", "--no-pdf-header-footer",
        f"--print-to-pdf={out}", f"file://{html_path}"
    ]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 or not out.exists() or out.stat().st_size < 1000:
        raise SystemExit(f"chrome print failed: {r.returncode} {r.stderr[-500:]}")
    return "TH-BLIND-" + (report.get("sha256") or "DRAFT")[:12].upper()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("report_json")
    ap.add_argument("out_pdf")
    args = ap.parse_args()
    report = json.loads(Path(args.report_json).read_text(encoding="utf-8"))
    no = build(report, Path(args.out_pdf))
    out = Path(args.out_pdf)
    print(f"Wrote {out} report_no={no} bytes={out.stat().st_size}")


if __name__ == "__main__":
    main()
