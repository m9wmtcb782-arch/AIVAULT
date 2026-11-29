#!/usr/bin/env python3
"""產生 EXAMPLE（測試資料）run-result JSON，供 PDF 產生器示範。

- official_records：直接取自 data/national-audit/parsed 的官方解析列（110–114 年度各級政府總決算修正及審定數額彙總表，中央政府）。
- tianheng_findings：本腳本以「示範規則」就上述官方數字做簡單算術（審計修正數 ÷ 決算數），**不是天衡引擎的結果**。
- 審計部 AI 側：測試夾具（TEST_FIXTURE），nao_is_test_fixture = true，不是審計部 AI 的任何輸出。
用法：python3 make_example_input.py --output example-run-result.json
"""
import argparse, datetime, hashlib, json, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
P = os.path.join(ROOT, "data/national-audit/parsed")
TZ = datetime.timezone(datetime.timedelta(hours=8))
STD = ["fiscal_year", "agency", "account", "budget", "final_realized", "audited", "audit_adjustment", "source_sha256",
       "unit", "official_url", "official_page", "original_filename", "category"]

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--output", required=True); a = ap.parse_args()
    manifest = json.load(open(os.path.join(ROOT, "data/national-audit/manifest.json")))
    by_id = {d["id"]: d for d in manifest["datasets"]}
    recs, sources = [], []
    for y in ("110", "111", "112", "113", "114"):
        sid = f"NAO-{y}-FINAL-AUDIT-SUMMARY-ODS"
        d = json.load(open(os.path.join(P, sid + ".json")))
        rows = [{k: r.get(k) for k in STD} for r in d["records"] if r["agency"] in ("中央政府", "臺北市", "新北市", "高雄市")]
        recs += rows
        m = by_id[sid]
        sources.append({"source_id": sid, "title": m["name"], "agency": m["agency"], "period": f"{y}年度",
                        "dataset_page": m["official_page"], "official_url": m["url"], "original_filename": m["filename"],
                        "content_sha256": m["sha256"], "record_count": len(rows), "parse_status": m["parse_status"]})
    findings = []
    for r in recs:
        if r["account"] == "歲入歲出餘絀" or not r["final_realized"]: continue
        ratio = abs(r["audit_adjustment"] or 0) / abs(r["final_realized"])
        lvl = "high" if ratio >= 0.001 else "medium" if ratio >= 0.0001 else "low"
        key = f"{r['fiscal_year']}|{r['agency']}|{r['account']}|audit_adjustment"
        src = next(s for s in sources if s["content_sha256"] == r["source_sha256"])
        findings.append({
            "case_id": "EXAMPLE:" + key, "subject_key": key, "fiscal_year": r["fiscal_year"], "agency": r["agency"],
            "account": r["account"], "kind": "audit_adjustment_ratio", "anomaly": lvl != "low",
            "title": f"【EXAMPLE】{r['fiscal_year']}年度 {r['agency']} {r['account']} 審計修正占決算 {ratio*100:.4f}%",
            "risk_level": lvl, "conclusion": "example_only",
            "facts": [f"官方表記載：決算數 {r['final_realized']:,.0f} 元、修正增(減)列淨額 {r['audit_adjustment']:,.0f} 元、決算審定數 {r['audited']:,.0f} 元。"],
            "inferences": ["示範規則分級，不代表天衡引擎結論，也不是違法判定。"],
            "calculations": [f"|{r['audit_adjustment']:,.0f}| ÷ {r['final_realized']:,.0f} = {ratio*100:.4f}%", "示範門檻：≥0.1% 高、≥0.01% 中、其餘低"],
            "evidence": [{"source_id": src["source_id"], "original_filename": src["original_filename"], "source_sha256": r["source_sha256"],
                          "official_url": src["official_url"], "dataset_page": src["dataset_page"]}],
            "recommendations": ["請人工對照審核報告該年度修正說明，確認修正原因。"],
            "legality_judgment": "not_determined", "claim_types": ["fact", "inference"]})
    # 測試夾具：只對中央政府列「鏡射」一份風險標記，用來驗證比對程式；不是審計部 AI 結果
    comp = []
    for f in findings:
        if f["agency"] == "中央政府":
            nao = {"subject_key": f["subject_key"], "risk_level": f["risk_level"], "origin": "TEST_FIXTURE", "label": "測試夾具，非審計部 AI 結果"}
            comp.append({"subject_key": f["subject_key"], "class": "both", "reason": "【測試夾具】鏡射天衡示範結果，非審計部 AI 輸出", "tianheng": {"risk_level": f["risk_level"]}, "nao": nao})
        else:
            comp.append({"subject_key": f["subject_key"], "class": "tianheng_only", "reason": "【測試夾具】未涵蓋地方政府", "tianheng": {"risk_level": f["risk_level"]}, "nao": None})
    comp.append({"subject_key": "114|中央政府|歲入歲出餘絀|baseline", "class": "insufficient", "reason": "【EXAMPLE】餘絀列未定義比對規則", "tianheng": None, "nao": None})
    cnt = lambda c: sum(1 for x in comp if x["class"] == c)
    rc = {k: sum(1 for f in findings if f["risk_level"] == k) for k in ("low", "medium", "high", "critical")}
    steps = ["完整性", "數字與單位", "預決算差異", "跨年度", "跨機關", "異常偵測", "證據追溯", "風險分級", "改善建議", "歷史案例驗證"]
    st = {"預決算差異": ("insufficient", "彙總表無預算數（官方欄位為 null），未做預決算差異。"),
          "歷史案例驗證": ("BLOCKED", "無人工覆核基準，未驗證。")}
    reasoning = [{"step": i + 1, "name": s, "status": st.get(s, ("ok",))[0],
                  "summary": "【EXAMPLE】" + (st[s][1] if s in st else f"示範腳本完成「{s}」步驟的資料檢查。"),
                  "source_sha256": [x["content_sha256"] for x in sources]} for i, s in enumerate(steps)]
    now = datetime.datetime.now(TZ).isoformat(timespec="seconds")
    body = {
        "format": "tianheng-blind-sim-report-v1", "generated_at": now, "data_version": manifest["version"],
        "example_notice": "EXAMPLE / 測試資料：天衡結果為示範規則、審計部 AI 側為測試夾具。官方數字取自實際下載檔。",
        "engine": {"name": "example-input-builder", "version": "example-v1", "model_status": "BLOCKED",
                   "model_note": "示範輸入，未呼叫任何模型或付費 API。"},
        "governance": {"version": "example", "rules": ["只用官方原始檔數字", "官方未列欄位為 null", "不判定違法", "審計部 AI 側為測試夾具"]},
        "official_records": recs, "sources": sources,
        "failed_sources": [{"name": b["name"], "dataset": b.get("dataset", ""), "official_url": b["official_url"], "status": "FAILED",
                            "reason": f"{b['status']}：{b['http']}"} for b in manifest["blocked_sources"]],
        "tianheng_finding_count": len(findings), "tianheng_findings": findings,
        "nao_origin": "TEST_FIXTURE", "nao_is_test_fixture": True,
        "nao_disclaimer": "審計部 AI 真實結果未取得；本欄為測試夾具，不得解讀為雙 AI 比對已完成。",
        "comparison": comp,
        "metrics": {"both_count": cnt("both"), "tianheng_independent_count": cnt("tianheng_only"), "nao_independent_count": cnt("nao_only"),
                    "conflict_count": cnt("conflict"), "insufficient_count": cnt("insufficient"), "comparable_count": len(comp) - cnt("insufficient"),
                    "joint_discovery_rate": None, "risk_level_agreement_rate": None, "evidence_completeness_rate": 1.0,
                    "miss_rate": {"status": "BLOCKED", "reason": "沒有人工覆核基準，漏查率不計算。"},
                    "false_positive_rate": {"status": "BLOCKED", "reason": "沒有人工覆核基準，誤判率不計算。"},
                    "note": "測試夾具指標只能驗證程式，不代表真實審計表現。"},
        "reasoning_steps": reasoning, "risk_chart": rc,
        "operation_log": [{"at": now, "action": "build_example_input", "actor": "make_example_input.py", "detail": f"{len(recs)} official records"}],
        "limitations": ["本輸入為 EXAMPLE，天衡結果非引擎輸出。", "彙總表無預算數欄位。"]}
    body["sha256"] = hashlib.sha256(json.dumps(body, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    body["report_no"] = "TH-EXAMPLE-" + body["sha256"][:12].upper()
    json.dump(body, open(a.output, "w"), ensure_ascii=False, indent=1)
    print(a.output, len(recs), "records", len(findings), "findings")

if __name__ == "__main__":
    main()
