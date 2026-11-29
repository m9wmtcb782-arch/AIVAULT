#!/usr/bin/env python3
"""天衡 × 審計部 AI 雙盲模擬：正式繁體中文 PDF 報告產生器。

用法：
  python3 generate_report.py --input run.json --output out.pdf [--schema-dir docs/tianheng-audit]

輸入：符合 docs/tianheng-audit/run-result.schema.json 的 JSON（feat/tianheng-audit-blind-sim）。
輸出：A4 PDF，內嵌 Noto Sans/Serif CJK TC，含表格、matplotlib 圖表、頁碼、來源註腳，共 12 章。
不呼叫任何網路服務或付費 API。輸入不符 schema 時仍產出，但在封面與第 11 章列出驗證錯誤。
"""
import argparse, base64, collections, datetime, html, io, json, os, sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

TZ = datetime.timezone(datetime.timedelta(hours=8))
CJK_SANS = ["Noto Sans CJK TC", "Noto Sans CJK JP"]
CLASS_ZH = {"both": "雙方皆發現", "tianheng_only": "僅天衡發現", "nao_only": "僅審計部 AI 發現", "conflict": "結論衝突", "insufficient": "資料不足"}
RISK_ZH = {"low": "低", "medium": "中", "high": "高", "critical": "重大"}
SECTIONS = ["封面、編號與時間", "目的與範圍", "資料來源與 SHA-256", "天衡的結果", "審計部 AI 的結果", "五類比對結果",
            "漏查與誤判", "風險圖表", "重大案件的證據", "建議與人工覆核清單", "模型、參數與紀錄", "限制與免責"]

def e(x):
    return html.escape("" if x is None else str(x))

def tw_time(iso):
    if not iso: return "（未提供）"
    try:
        d = datetime.datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        if d.tzinfo is None: d = d.replace(tzinfo=TZ)
        return d.astimezone(TZ).strftime("%Y-%m-%d %H:%M:%S（台北時間 UTC+8）")
    except Exception:
        return str(iso)

def money(v):
    if v is None: return "null"
    try: return f"{float(v):,.0f}"
    except Exception: return e(v)

def pct(v):
    return "—" if v is None else f"{float(v)*100:.2f}%"

def validate(data, schema_dir):
    if not schema_dir or not os.path.exists(os.path.join(schema_dir, "run-result.schema.json")):
        return None, "未提供 schema 目錄，未驗證"
    try:
        from jsonschema import Draft202012Validator
        from referencing import Registry, Resource
        rec = json.load(open(os.path.join(schema_dir, "parsed-record.schema.json")))
        rs = json.load(open(os.path.join(schema_dir, "run-result.schema.json")))
        reg = Registry().with_resources([(u, Resource.from_contents(rec)) for u in ("parsed-record.schema.json", rec["$id"])])
        errs = [f"{'/'.join(map(str, x.absolute_path)) or '(root)'}：{x.message[:200]}" for x in Draft202012Validator(rs, registry=reg).iter_errors(data)]
        return errs, None
    except Exception as ex:
        return None, f"驗證程式錯誤：{ex}"

def setup_fonts():
    names = {f.name for f in font_manager.fontManager.ttflist}
    fam = [n for n in CJK_SANS if n in names]
    if not fam:
        for p in ("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",):
            if os.path.exists(p): font_manager.fontManager.addfont(p)
        fam = CJK_SANS
    plt.rcParams["font.family"] = fam + ["sans-serif"]
    plt.rcParams["axes.unicode_minus"] = False

def fig_png(fig):
    buf = io.BytesIO(); fig.savefig(buf, format="png", dpi=200, bbox_inches="tight"); plt.close(fig)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()

def bar_chart(labels, values, title, color):
    fig, ax = plt.subplots(figsize=(6.4, 3.0))
    bars = ax.bar(labels, values, color=color)
    for b, v in zip(bars, values): ax.text(b.get_x() + b.get_width()/2, b.get_height(), str(v), ha="center", va="bottom", fontsize=9)
    ax.set_title(title, fontsize=11); ax.set_ylabel("件數"); ax.spines[["top", "right"]].set_visible(False)
    return fig_png(fig)

def table(headers, rows, widths=None, cls=""):
    th = "".join(f"<th{f' style=\"width:{w}\"' if widths else ''}>{e(h)}</th>" for h, w in zip(headers, widths or [None]*len(headers)))
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows) or f"<tr><td colspan='{len(headers)}' class='muted'>（無資料）</td></tr>"
    return f"<table class='{cls}'><thead><tr>{th}</tr></thead><tbody>{body}</tbody></table>"

class Notes:
    """來源註腳：同一網址只編一次號，以 CSS footnote 放在頁尾。"""
    def __init__(self): self.seen = {}
    def ref(self, text):
        if not text: return ""
        return f"<span class='fn'>{e(text)}</span>"

def build_html(d, errs, verr, src_name):
    notes = Notes()
    is_fixture = bool(d.get("nao_is_test_fixture"))
    report_no = d.get("report_no") or ("TH-BLIND-" + str(d.get("sha256", ""))[:12].upper())
    findings = d.get("tianheng_findings") or []
    comp = d.get("comparison") or []
    metrics = d.get("metrics") or {}
    sources = d.get("sources") or []
    recs = d.get("official_records") or []
    example = d.get("example_notice")
    H = []
    def sec(i, body):
        H.append(f"<section class='sec'><h1>第{i}章　{e(SECTIONS[i-1])}</h1>{body}</section>")

    # 1 封面
    banner = ""
    if example: banner += f"<div class='banner red'>EXAMPLE／測試資料：{e(example)}</div>"
    if is_fixture: banner += "<div class='banner amber'>審計部 AI 側為「測試模型」（測試夾具），不得視為雙 AI 比對已完成。</div>"
    if errs: banner += f"<div class='banner red'>輸入未完全符合 run-result.schema.json（{len(errs)} 項，詳第 11 章）。</div>"
    H.append(f"""<section class='cover'>
      <div class='chap'>第1章　封面、編號與時間</div>
      <div class='org'>AIVAULT 第一基地　天衡 AI × 審計部 AI 雙盲模擬中心</div>
      <h0>天衡雙盲模擬審計報告</h0>
      <div class='sub'>Tianheng Blind Simulation Audit Report</div>
      <table class='kv'><tr><th>報告編號</th><td>{e(report_no)}</td></tr>
      <tr><th>產生時間</th><td>{e(tw_time(d.get('generated_at')))}</td></tr>
      <tr><th>PDF 製作時間</th><td>{e(datetime.datetime.now(TZ).strftime('%Y-%m-%d %H:%M:%S（台北時間 UTC+8）'))}</td></tr>
      <tr><th>資料版本</th><td>{e(d.get('data_version') or '（未提供）')}</td></tr>
      <tr><th>執行指紋 SHA-256</th><td class='mono'>{e(d.get('sha256'))}</td></tr>
      <tr><th>輸入檔</th><td>{e(src_name)}</td></tr>
      <tr><th>引擎</th><td>{e((d.get('engine') or {}).get('name'))} {e((d.get('engine') or {}).get('version'))}（模型狀態：{e((d.get('engine') or {}).get('model_status'))}）</td></tr></table>
      {banner}
      <div class='toc'><b>目錄</b><ol>{''.join(f'<li>{e(s)}</li>' for s in SECTIONS)}</ol></div>
    </section>""")

    # 2 目的與範圍
    years = sorted({str(r.get("fiscal_year")) for r in recs if r.get("fiscal_year")})
    agencies = sorted({r.get("agency") for r in recs if r.get("agency")})
    rules = (d.get("governance") or {}).get("rules") or []
    sec(2, f"""<p>本報告記錄一次「天衡 AI」與「審計部 AI」對同一批官方公開財政資料的雙盲模擬結果，用於檢驗推理流程、證據追溯與比對機制。
      本報告<b>不構成</b>審計意見、法律判斷或行政處分依據。</p>
      {table(['項目', '內容'], [
        ['官方資料列數', f"{len(recs):,}"], ['涵蓋年度（民國）', e('、'.join(years) or '（無）')],
        ['涵蓋機關／政府別', e('、'.join(agencies[:30]) + ('…' if len(agencies) > 30 else '') or '（無）')],
        ['資料來源數', str(len(sources))], ['失敗來源數', str(len(d.get('failed_sources') or []))],
        ['治理版本', e((d.get('governance') or {}).get('version'))]], ['28%', '72%'])}
      <h2>治理規則</h2><ul>{''.join(f'<li>{e(r)}</li>' for r in rules) or '<li class="muted">（未提供）</li>'}</ul>""")

    # 3 資料來源
    srows = [[e(s.get("source_id")), e(s.get("title")) + notes.ref(s.get("official_url") or s.get("dataset_page")), e(s.get("period")),
              f"<span class='mono small'>{e(s.get('content_sha256'))}</span>", e(s.get("record_count")), e(s.get("parse_status"))] for s in sources]
    frows = [[e(f.get("name")), e(f.get("status")), e(f.get("reason")) + notes.ref(f.get("official_url"))] for f in (d.get("failed_sources") or [])]
    rrows = [[e(r.get("fiscal_year")), e(r.get("agency")), e(r.get("account")), money(r.get("budget")), money(r.get("final_realized")),
              money(r.get("audited")), money(r.get("audit_adjustment")), f"<span class='mono small'>{e(str(r.get('source_sha256'))[:12])}…</span>"] for r in recs[:40]]
    sec(3, f"""{table(['來源 ID', '名稱', '期間', 'SHA-256', '列數', '解析'], srows, ['16%', '30%', '9%', '33%', '5%', '7%'], 'small')}
      <h2>下載或解析失敗的來源（原樣列出，不以其他資料填補）</h2>{table(['來源', '狀態', '原因'], frows, ['35%', '12%', '53%'], 'small')}
      <h2>官方資料列（前 {min(40, len(recs))} 列／共 {len(recs):,} 列；單位依各列 unit，多為新臺幣元）</h2>
      {table(['年度', '機關', '科目', '預算數', '決算數', '審定數', '審計調整', '來源 SHA'], rrows, None, 'small num')}
      <p class='muted small'>null 表示官方表沒有該欄，未以任何方式補值。</p>""")

    # 4 天衡結果
    rc = collections.Counter(f.get("risk_level") for f in findings)
    frows = [[e(f.get("fiscal_year")), e(f.get("title")), RISK_ZH.get(f.get("risk_level"), e(f.get("risk_level"))), e(f.get("conclusion")),
              e(f.get("legality_judgment") or "—")] for f in findings[:80]]
    sec(4, f"""<p>天衡獨立推理共 <b>{len(findings)}</b> 件（重大 {rc.get('critical',0)}、高 {rc.get('high',0)}、中 {rc.get('medium',0)}、低 {rc.get('low',0)}）。
      以下列出前 {min(80, len(findings))} 件。</p>{table(['年度', '標題', '風險', '結論', '合法性判斷'], frows, ['7%', '57%', '7%', '15%', '14%'], 'small')}""")

    # 5 審計部 AI
    nao_rows = [[e(c.get("subject_key")), e(CLASS_ZH.get(c.get("class"), c.get("class"))),
                 e(RISK_ZH.get((c.get("nao") or {}).get("risk_level"), (c.get("nao") or {}).get("risk_level") or "—"))] for c in comp if c.get("nao")]
    label = "<div class='banner amber'>測試模型：本章資料來自測試夾具（" + e(d.get("nao_origin")) + "），不是審計部 AI 的真實輸出。</div>" if is_fixture else ""
    sec(5, f"""{label}<p>來源：<b>{e(d.get('nao_origin') or '（未提供）')}</b>；測試夾具：<b>{'是' if is_fixture else '否'}</b>。</p>
      <p>{e(d.get('nao_disclaimer') or '')}</p><p>審計部 AI 側共有 {len(nao_rows)} 筆可比對項目（前 60 筆）。</p>
      {table(['比對鍵', '比對類別', '審計部 AI 風險'], nao_rows[:60], ['62%', '20%', '18%'], 'small')}""")

    # 6 五類比對
    cc = collections.Counter(c.get("class") for c in comp)
    crow = [[e(CLASS_ZH[k]), e(k), str(cc.get(k, 0))] for k in CLASS_ZH]
    chart6 = bar_chart([CLASS_ZH[k] for k in CLASS_ZH], [cc.get(k, 0) for k in CLASS_ZH], "五類比對件數", "#3b6ea5")
    mrow = [["共同發現率", pct(metrics.get("joint_discovery_rate"))], ["風險等級一致率", pct(metrics.get("risk_level_agreement_rate"))],
            ["證據完整率", pct(metrics.get("evidence_completeness_rate"))], ["可比對件數", e(metrics.get("comparable_count"))]]
    conf = [[e(c.get("subject_key")), e(c.get("reason"))] for c in comp if c.get("class") in ("conflict", "insufficient")][:40]
    sec(6, f"""{table(['類別', '代碼', '件數'], crow, ['40%', '35%', '25%'])}<img class='chart' src='{chart6}'/>
      {table(['指標', '數值'], mrow, ['50%', '50%'])}<p class='muted small'>{e(metrics.get('note') or '')}</p>
      <h2>衝突與資料不足項目</h2>{table(['比對鍵', '原因'], conf, ['55%', '45%'], 'small')}""")

    # 7 漏查與誤判
    def mr(name, m):
        m = m or {}
        if m.get("status") != "COMPUTED":
            return [e(name), "<b class='blocked'>BLOCKED</b>", e(m.get("reason") or "沒有人工覆核基準"), "—", "—"]
        return [e(name), "COMPUTED", e(m.get("reason") or ""), pct(m.get("tianheng")), pct(m.get("nao"))]
    sec(7, f"""<p>漏查率與誤判率只有在具備人工覆核基準（ground truth）時才計算；沒有基準時一律標示 <b class='blocked'>BLOCKED</b>，不推估。</p>
      {table(['指標', '狀態', '說明', '天衡', '審計部 AI'], [mr('漏查率', metrics.get('miss_rate')), mr('誤判率', metrics.get('false_positive_rate'))], ['12%', '14%', '46%', '14%', '14%'])}""")

    # 8 風險圖表
    rcd = d.get("risk_chart") or {k: rc.get(k, 0) for k in RISK_ZH}
    chart8 = bar_chart([RISK_ZH[k] for k in RISK_ZH], [int(rcd.get(k, 0) or 0) for k in RISK_ZH], "天衡風險分級件數（非處分統計）", "#b5523b")
    by_year = collections.Counter(f.get("fiscal_year") for f in findings if f.get("risk_level") in ("high", "critical"))
    ys = sorted(k for k in by_year if k)
    chart8b = bar_chart(ys or ["—"], [by_year[y] for y in ys] or [0], "各年度高／重大風險件數", "#7a5195")
    sec(8, f"<img class='chart' src='{chart8}'/><img class='chart' src='{chart8b}'/><p class='muted small'>圖表為天衡推理件數，不代表任何機關違法或受處分。</p>")

    # 9 重大案件證據
    major = [f for f in findings if f.get("risk_level") in ("critical", "high")][:25]
    blocks = []
    for f in major:
        ev = [[e(x.get("source_id")), e(x.get("original_filename")) + notes.ref(x.get("official_url") or x.get("dataset_page")),
               f"<span class='mono small'>{e(x.get('source_sha256') or x.get('content_sha256'))}</span>"] for x in (f.get("evidence") or [])]
        blocks.append(f"""<div class='case'><h3>{e(f.get('title'))}（風險：{RISK_ZH.get(f.get('risk_level'), '')}）</h3>
          <p class='small'>案件：{e(f.get('case_id') or f.get('subject_key'))}</p>
          <b>事實</b><ul>{''.join(f'<li>{e(x)}</li>' for x in f.get('facts') or [])}</ul>
          <b>推論</b><ul>{''.join(f'<li>{e(x)}</li>' for x in f.get('inferences') or []) or '<li class="muted">（無）</li>'}</ul>
          <b>計算方式</b><ul>{''.join(f'<li class="mono small">{e(x)}</li>' for x in f.get('calculations') or []) or '<li class="muted">（未提供）</li>'}</ul>
          {table(['來源 ID', '原始檔', 'SHA-256'], ev, ['22%', '30%', '48%'], 'small')}</div>""")
    more = len([f for f in findings if f.get("risk_level") in ("critical", "high")]) - len(major)
    sec(9, ("".join(blocks) or "<p class='muted'>本次沒有高或重大風險案件。</p>") + (f"<p class='muted'>另有 {more} 件未展開。</p>" if more > 0 else ""))

    # 10 建議與覆核清單
    recs_all = collections.Counter(r for f in findings for r in (f.get("recommendations") or []))
    chk = [["☐", e(f.get("case_id") or f.get("subject_key")), RISK_ZH.get(f.get("risk_level"), ""), "核對原始檔與 SHA-256、確認計算、決定是否深入"] for f in major]
    chk += [["☐", e(c.get("subject_key")), e(CLASS_ZH.get(c.get("class"))), "補齊資料或釐清衝突原因"] for c in comp if c.get("class") in ("conflict", "insufficient")][:20]
    sec(10, f"""<h2>建議（依出現次數）</h2><ul>{''.join(f'<li>{e(k)}（{v} 件）</li>' for k, v in recs_all.most_common(15)) or '<li class="muted">（無）</li>'}</ul>
      <h2>人工覆核清單</h2>{table(['完成', '項目', '等級／類別', '覆核動作'], chk, ['7%', '48%', '13%', '32%'], 'small')}""")

    # 11 模型、參數與紀錄
    eng = d.get("engine") or {}
    steps = d.get("reasoning_steps") or []
    srow = [[e(s.get("step")), e(s.get("name")), "<b class='blocked'>" + e(s.get("status")) + "</b>" if s.get("status") in ("BLOCKED", "FAILED") else e(s.get("status")), e(s.get("summary"))] for s in steps]
    logs = [[e(tw_time(l.get("at"))), e(l.get("action")), e(l.get("actor")), e(str(l.get("detail", ""))[:80])] for l in (d.get("operation_log") or [])[:40]]
    verr_html = ""
    if errs: verr_html = "<h2>輸入 schema 驗證錯誤</h2><ul>" + "".join(f"<li class='small'>{e(x)}</li>" for x in errs[:30]) + "</ul>"
    elif errs == []: verr_html = "<p>輸入已通過 run-result.schema.json 驗證（0 錯誤）。</p>"
    else: verr_html = f"<p class='muted'>{e(verr)}</p>"
    sec(11, f"""{table(['項目', '內容'], [['引擎名稱', e(eng.get('name'))], ['版本', e(eng.get('version'))], ['模型狀態', e(eng.get('model_status'))], ['說明', e(eng.get('model_note'))]], ['25%', '75%'])}
      <h2>十步推理紀錄</h2>{table(['步', '名稱', '狀態', '摘要'], srow, ['6%', '14%', '12%', '68%'], 'small') if steps else "<p><b class='blocked'>BLOCKED</b>：輸入未提供 reasoning_steps。</p>"}
      <h2>操作紀錄（前 40 筆）</h2>{table(['時間', '動作', '執行者', '內容'], logs, ['30%', '18%', '20%', '32%'], 'small')}{verr_html}""")

    # 12 限制與免責
    lim = (d.get("limitations") or []) + [
        "本報告為模擬與研究用途，非審計部或任何機關之正式文件，不構成審計意見、法律意見或行政處分依據。",
        "所有金額均取自官方原始檔；官方未列欄位以 null 表示，未經推估或補值。",
        "風險分級為規則引擎之統計標記，不代表任何機關或人員違法。",
        "漏查率與誤判率須有人工覆核基準方能計算；未具備時標示 BLOCKED。"]
    if is_fixture: lim.append("審計部 AI 側為測試模型（測試夾具），雙 AI 比對尚未以真實審計部 AI 結果完成。")
    sec(12, "<ol>" + "".join(f"<li>{e(x)}</li>" for x in lim) + "</ol>")
    return "\n".join(H), report_no

CSS = """
@page { size: A4; margin: 20mm 16mm 22mm 16mm;
  @bottom-center { content: "第 " counter(page) " 頁／共 " counter(pages) " 頁"; font-family: 'Noto Sans CJK TC'; font-size: 8.5pt; color: #555; }
  @top-right { content: string(rno); font-family: 'Noto Sans CJK TC'; font-size: 8pt; color: #888; }
  @footnote { border-top: 0.5pt solid #999; padding-top: 2mm; } }
@page :first { @top-right { content: none; } }
@page { @top-left { content: element(exmark); } }
.exmark { position: running(exmark); font-family: 'Noto Sans CJK TC'; font-size: 8pt; font-weight: 700; color: #c0392b; }
html { font-family: 'Noto Serif CJK TC', 'Noto Sans CJK TC', serif; font-size: 10pt; line-height: 1.55; color: #111; }
h0 { display:block; font-family: 'Noto Sans CJK TC'; font-size: 26pt; font-weight: 700; margin: 30mm 0 4mm; string-set: rno attr(data-x); }
h1 { font-family: 'Noto Sans CJK TC'; font-size: 15pt; border-bottom: 1.5pt solid #1f3b63; padding-bottom: 1.5mm; color: #1f3b63; margin-top: 0; }
h2 { font-family: 'Noto Sans CJK TC'; font-size: 11.5pt; color: #1f3b63; margin: 5mm 0 2mm; }
h3 { font-family: 'Noto Sans CJK TC'; font-size: 10.5pt; margin: 2mm 0; }
.sec { page-break-before: always; }
.cover .chap { font-family: 'Noto Sans CJK TC'; font-size: 9pt; color: #888; }
.cover .org { font-family: 'Noto Sans CJK TC'; color: #1f3b63; font-size: 11pt; }
.cover .sub { color: #555; margin-bottom: 10mm; }
table { width: 100%; border-collapse: collapse; margin: 2mm 0 4mm; font-size: 9pt; }
th, td { border: 0.5pt solid #9aa5b1; padding: 1.2mm 1.6mm; vertical-align: top; word-break: break-all; }
th { background: #e8eef5; font-family: 'Noto Sans CJK TC'; font-weight: 700; }
table.small { font-size: 7.6pt; } table.num td { text-align: right; } table.num td:nth-child(-n+3) { text-align: left; }
table.kv th { width: 28%; text-align: left; }
.mono { font-family: 'DejaVu Sans Mono', monospace; } .small { font-size: 7.6pt; } .muted { color: #666; }
.banner { padding: 2.5mm 3mm; margin: 3mm 0; font-family: 'Noto Sans CJK TC'; font-weight: 700; border-radius: 1mm; }
.banner.red { background: #fde8e8; border: 1pt solid #c0392b; color: #8e1b10; }
.banner.amber { background: #fff4d6; border: 1pt solid #d68910; color: #7d5100; }
.blocked { color: #b03a2e; }
.toc { margin-top: 10mm; font-family: 'Noto Sans CJK TC'; }
img.chart { width: 150mm; display: block; margin: 3mm auto; }
.case { border-left: 2pt solid #b5523b; padding-left: 3mm; margin-bottom: 5mm; page-break-inside: avoid; }
.fn { float: footnote; font-size: 7pt; font-family: 'DejaVu Sans', 'Noto Sans CJK TC'; word-break: break-all; }
::footnote-call { font-size: 6.5pt; vertical-align: super; color: #1f3b63; }
::footnote-marker { font-size: 6.5pt; }
"""

def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--input", required=True); ap.add_argument("--output", required=True)
    ap.add_argument("--schema-dir", default=os.path.join(os.path.dirname(__file__), "..", "..", "docs", "tianheng-audit"))
    a = ap.parse_args()
    d = json.load(open(a.input, encoding="utf-8"))
    errs, verr = validate(d, a.schema_dir)
    if errs: print(f"警告：輸入有 {len(errs)} 項 schema 錯誤，仍產出並於報告中列出", file=sys.stderr)
    setup_fonts()
    body, rno = build_html(d, errs, verr, os.path.basename(a.input))
    body = body.replace("<h0>", f"<h0 data-x='{e(rno)}'>", 1)
    stamp = None
    if d.get("example_notice"):
        stamp = "EXAMPLE／測試資料・示範用・非正式審計結果"
    elif d.get("nao_is_test_fixture"):
        stamp = "測試模型／示範資料・非正式審計結果・不得視為雙 AI 比對已完成"
    if stamp:
        # 每頁頁首都要有測試／示範標示（含封面以外頁面）
        body = f"<div class='exmark'>{stamp}</div>" + body
    from weasyprint import HTML, CSS as WCSS
    doc = f"<!doctype html><html lang='zh-Hant'><head><meta charset='utf-8'><title>天衡雙盲模擬審計報告 {e(rno)}</title></head><body>{body}</body></html>"
    HTML(string=doc).write_pdf(a.output, stylesheets=[WCSS(string=CSS)])
    print(a.output)

if __name__ == "__main__":
    main()
