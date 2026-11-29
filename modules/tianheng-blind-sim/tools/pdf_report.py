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
    report_no = "TH-BLIND-" + (report.get("sha256") or "DRAFT")[:12].upper()
    sha = report.get("sha256") or "（尚未計算）"
    findings = report.get("tianheng_findings") or []
    cmp_rows = report.get("comparison") or []
    metrics = report.get("metrics") or {}
    sources = report.get("sources") or []
    nao_cases = [r.get("nao") for r in cmp_rows if r.get("nao")]
    fixture_banner = (
        '<p class="warn">審計部 AI 側本輪使用「測試模型」（TEST_FIXTURE），不是審計部真實模擬結果，也不是審計成果。</p>'
        if report.get("nao_is_test_fixture") else ""
    )

    src_table = table(
        ["資料名稱", "機關", "期間", "官方頁面"],
        [[s.get("title") or s.get("source_id"), s.get("agency"), s.get("period"), s.get("dataset_page")] for s in sources],
    )
    sha_table = table(
        ["來源識別", "SHA-256", "筆數"],
        [[s.get("source_id"), s.get("content_sha256"), s.get("record_count")] for s in sources],
    )
    th_table = table(
        ["標的", "維度", "風險", "摘要"],
        [[f.get("subject_key"), f.get("dimension"), RISK_LABEL.get(f.get("risk_level"), f.get("risk_level")),
          short(f.get("title") or f.get("rationale_summary"), 80)] for f in findings[:40]],
    )

    def class_table(cls):
        rows = [r for r in cmp_rows if r.get("class") == cls]
        return f"<p>共 {len(rows)} 件。下表至多列示 30 件。</p>" + (
            table(["標的", "說明"], [[r.get("subject_key"), r.get("reason")] for r in rows[:30]])
            if rows else "<p>（本類為空）</p>"
        )

    majors = [f for f in findings if f.get("risk_level") in ("high", "critical")]
    ev_rows = []
    for f in majors[:20]:
        ev = "；".join(f"{e.get('source_id')} {e.get('dataset_page') or ''}".strip() for e in (f.get("evidence") or []))
        ev_rows.append([f.get("subject_key"), short(((f.get("facts") or [""])[0]) + " " + ev, 180)])
    rec_rows = []
    for f in findings:
        for r in f.get("recommendations") or []:
            rec_rows.append([f.get("subject_key"), r])
    log_rows = [[e.get("at"), e.get("action"), short((e.get("version") or "") + " " + str(e.get("detail") or ""), 80)]
                for e in (report.get("operation_log") or [])]

    miss = metrics.get("miss_rate") or {}
    fp = metrics.get("false_positive_rate") or {}

    return f"""<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<title>天衡 AI × 審計部 AI 雙盲模擬報告</title>
<style>
  @page {{
    size: A4;
    margin: 16mm 16mm 18mm 16mm;
    @top-center {{
      content: "AIVAULT 第一基地｜天衡 AI × 審計部 AI 雙盲模擬報告";
      font-family: "Noto Sans CJK TC", sans-serif;
      font-size: 9px;
      color: #0a1628;
    }}
    @bottom-left {{
      content: "報告編號 {report_no} ｜ SHA-256 {sha[:16]}…";
      font-family: "Noto Sans CJK TC", sans-serif;
      font-size: 8px;
      color: #334;
    }}
    @bottom-right {{
      content: "第 " counter(page) " 頁";
      font-family: "Noto Sans CJK TC", sans-serif;
      font-size: 8px;
      color: #334;
    }}
  }}
  body {{ font-family: "Noto Sans CJK TC", "Noto Serif CJK TC", sans-serif; color: #122; font-size: 10.5px; line-height: 1.55; }}
  h1 {{ font-size: 22px; text-align: center; color: #0a1628; margin: 24px 0 8px; }}
  h2 {{ font-size: 14px; color: #0a1628; border-bottom: 1.5px solid #0d4f6b; padding-bottom: 3px; margin: 18px 0 8px; page-break-after: avoid; }}
  .sub {{ text-align: center; color: #0d4f6b; }}
  .cover {{ page-break-after: always; padding-top: 28mm; }}
  table {{ border-collapse: collapse; width: 100%; margin: 6px 0 12px; font-size: 9px; }}
  th, td {{ border: 0.4px solid #1a3a5c; padding: 3px 5px; vertical-align: top; word-break: break-word; }}
  th {{ background: #0d4f6b; color: #fff; text-align: left; }}
  tr:nth-child(even) td {{ background: #e8eef5; }}
  .warn {{ background: #fff6e0; border: 1px solid #c9a227; padding: 6px 8px; color: #6a4b00; }}
  .note, .foot {{ font-size: 8.5px; color: #345; }}
  .chart {{ margin: 8px 0 14px; }}
  .caption {{ font-weight: bold; margin-bottom: 6px; }}
  .bars {{ display: flex; align-items: flex-end; gap: 18px; height: 170px; padding: 8px 12px 0; border: 0.5px solid #1a3a5c; background: #f4f7fb; }}
  .bar {{ width: 48px; text-align: center; }}
  .col {{ background: #0d4f6b; width: 32px; margin: 0 auto; }}
  .lab {{ font-size: 9px; margin-top: 4px; }}
  p {{ margin: 0 0 7px; }}
</style>
</head>
<body>
<section class="cover">
  <p class="sub">AIVAULT 第一基地　National Audit Public Dataset Repository</p>
  <h1>天衡 AI × 審計部 AI<br>雙盲審計模擬與交叉驗證報告</h1>
  <p class="sub">報告編號：{esc(report_no)}</p>
  <p class="sub">生成時間：{esc(report.get("generated_at"))}</p>
  <p class="sub">執行指紋 SHA-256：{esc(sha)}</p>
  <p class="sub">天衡引擎：{esc(report.get("engine", {}).get("name"))} {esc(report.get("engine", {}).get("version"))}</p>
  <p class="sub">模型狀態：{esc(report.get("engine", {}).get("model_status"))}　{esc(report.get("engine", {}).get("model_note"))}</p>
  {fixture_banner}
  <p class="warn">本報告僅供第一基地內部驗證。AI 對異常與風險的判斷不構成違法認定，亦不能取代審計人員或主管機關的正式審核。</p>
</section>

<h2>一、封面、報告編號、生成時間</h2>
<p>本頁前述封面已載明報告編號、生成時間與 SHA-256 指紋。全文頁碼見頁尾。</p>

<h2>二、目的與範圍</h2>
<p>本報告驗證「天衡獨立讀取真實公開財稅與審計資料並完成推理，推理完成前無法讀取審計部 AI 結論，其後再依八個維度交叉比對」之流程。範圍限於本次已匯入、已封存 SHA-256 的公開資料版本，不進入政府內部系統，也不使用付費 API。</p>

<h2>三、資料來源、年度、網址</h2>
<p>以下來源均為本次實際下載或由官方目錄匯入的資料，網址可回溯至原發布機關。</p>
{src_table}
<p class="foot">來源註腳：財政部與主計總處資料依政府資料開放授權條款第1版（https://data.gov.tw/license）使用，須顯名原提供機關。審計部公務統計與審核報告依各該公開頁之條件使用。</p>

<h2>四、原始檔清單與 SHA-256</h2>
<p>原始檔存放於 data/national-audit/raw，解析結果在 parsed。下表為本次模擬實際使用的內容指紋。</p>
{sha_table}

<h2>五、天衡的結果</h2>
<p>天衡以確定性規則引擎獨立完成推理，共提出 {len(findings)} 件結果。大型模型推理狀態為 BLOCKED，未呼叫付費服務。</p>
{th_table if findings else "<p>（無）</p>"}
<p>以下為引擎依實際數字產生的問題敘述（研究議題，非違法結論）。</p>
{narratives_html(findings)}

<h2>六、審計部 AI 的結果</h2>
{fixture_banner}
<p>本側案件數：{len(nao_cases)}。來源標記：{esc(report.get("nao_origin") or "未提供")}。匯入後原樣封存，未被覆寫。</p>

<h2>七、交叉比對結果</h2>
<p>可比對案件 {esc(metrics.get("comparable_count"))} 件。共同發現率 {pct(metrics.get("joint_discovery_rate"))}；風險分級一致率 {pct(metrics.get("risk_level_agreement_rate"))}；證據完整率 {pct(metrics.get("evidence_completeness_rate"))}。天衡獨立發現 {esc(metrics.get("tianheng_independent_count"))} 件，審計部 AI 側獨立發現 {esc(metrics.get("nao_independent_count"))} 件，結論相反 {esc(metrics.get("conflict_count"))} 件，證據不足 {esc(metrics.get("insufficient_count"))} 件。</p>
<p class="note">{esc(metrics.get("note"))}</p>

<h2>八、雙方共同發現</h2>
{class_table("both")}

<h2>九、只有天衡發現</h2>
{class_table("tianheng_only")}

<h2>十、只有審計部 AI 發現</h2>
{class_table("nao_only")}

<h2>十一、重大差異</h2>
{class_table("conflict")}

<h2>十二、漏查、誤判與資料不足</h2>
<p>漏查率：{esc(miss.get("status", "BLOCKED"))}。{esc(miss.get("reason"))}</p>
<p>誤判率：{esc(fp.get("status", "BLOCKED"))}。{esc(fp.get("reason"))}</p>
<p>資料不足或無法比對：{esc(metrics.get("insufficient_count"))} 件。沒有人工覆核基準時，漏查率與誤判率依法標示為 BLOCKED，不以模擬數字填補。</p>

<h2>十三、風險分級圖表</h2>
<p>下圖僅統計天衡獨立推理的風險分級件數，不是審計處分統計。</p>
{bars(findings)}

<h2>十四、重大案件的證據與引用</h2>
<p>以下列出天衡評為「高」或「重大」的案件及其官方來源。</p>
{table(["標的", "證據與引用"], ev_rows) if ev_rows else "<p>（無）</p>"}

<h2>十五、改善建議與人工覆核清單</h2>
<p>下列建議僅供人工覆核，AI 不得自動結案或消除雙方分歧。</p>
{table(["標的", "改善建議（待人工覆核）"], rec_rows[:25]) if rec_rows else "<p>（無）</p>"}

<h2>十六、模型版本、參數、執行紀錄</h2>
<p>治理規則版本：{esc((report.get("governance") or {}).get("version"))}。推理引擎不得將異常判定為違法，也不得把資料送到未授權的外部服務。</p>
{table(["時間", "動作", "版本／細節"], log_rows) if log_rows else "<p>（無執行紀錄）</p>"}

<h2>十七、限制與免責聲明</h2>
<p>一、本報告使用已公開資料與測試模型夾具，不能代表審計部、財政部、主計總處或任何政府機關的立場。</p>
<p>二、審計部 AI 真實模擬結果目前沒有公開或授權管道。凡標示「測試模型」的內容只用於驗證程式，不是審計成果。</p>
<p>三、天衡第一期使用規則引擎；免費專用模型尚未接線。不得把規則輸出稱為已部署的大型模型推理。</p>
<p>四、部分官方數字為「億餘元」約數，或年度可能尚未全年完整（例如 115 年）。跨資料集不得在口徑未對齊時直接加總。</p>
<p>五、AI 發現的異常、風險分級與改善建議都必須經過人工覆核。系統不會把異常自動寫成違法，也不會自動消除雙方重大分歧。</p>
<p>六、本 PDF 由第一基地隔離分支的離線工具產生，未寫入正式資料庫，亦未部署到正式網址。</p>
</body>
</html>
"""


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
