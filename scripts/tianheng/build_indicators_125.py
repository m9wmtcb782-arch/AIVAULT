#!/usr/bin/env python3
"""Build data/tianheng/indicators-125.json from the official 125-item list.

The list (codes, names, groups) is parsed verbatim from
data/tianheng/tianheng-125-indicators.source.md (copy of the user-supplied md, 2026-12-01).
Status/source mapping below is hand-curated and conservative:
  CONNECTED     = repo already ingests a live-verified official source covering this indicator.
  PARTIAL       = a live-verified official source exists, but it is not ingested, or what is
                  ingested only covers part of the indicator.
  NOT_CONNECTED = no live-verified source wired; nothing inferred or hard-coded.
Groups 1-4 were researched in this pass. Groups 5-8 are 'pending source research'.
Run: python3 scripts/tianheng/build_indicators_125.py
"""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC_MD = ROOT / "data/tianheng/tianheng-125-indicators.source.md"
OUT = ROOT / "data/tianheng/indicators-125.json"
EXPECTED = {f"{g:02d}": (20 if g == 8 else 15) for g in range(1, 9)}

# ---------- live-verified sources (verified 2026-12-01 Asia/Taipei) ----------
AUDIT_PAGE_CHECK = "headless Chrome (Playwright, zh-TW) page load HTTP 200; page title/heading matched report name"
DATAGOV_CHECK = "data.gov.tw API GET /api/v2/rest/dataset/{id} success=true; title matched"
S = {
    "ST114": {
        "id": "AUDITREPORT-114-CENTRAL-SIMPLE-TABLES",
        "name": "114年度中央政府總決算審核報告各類決算審定(簡)表",
        "agency": "審計部",
        "url": "https://auditreport.audit.gov.tw/Book/Chapter/639203950904162473489634371a404e6aaa6229334a9ab601",
        "verified_live_at": "2026-12-01T06:17:34+08:00", "verification": AUDIT_PAGE_CHECK,
        "repo_path": "data/national-audit/parsed/AUDITREPORT-114-CENTRAL-SIMPLE-TABLES.json",
        "sha256": "a6fcbafa1ff6983d77c4d956928e153bc0bf969d74037b3e6747bcf5fd18e9da",
        "ingested": True,
    },
    "FLI5": {
        "id": "NAO-114-FLI-5",
        "name": "中央政府前瞻基礎建設計畫第5期特別決算審核報告（114年度）",
        "agency": "審計部",
        "url": "https://auditreport.audit.gov.tw/Book/Chapter/639204828515160602c2a3223c3a2f4442b84b07c44efde53a",
        "verified_live_at": "2026-12-01T06:17:40+08:00", "verification": AUDIT_PAGE_CHECK,
        "repo_path": "data/national-audit/baseline/findings.json",
        "sha256": "2a22bc6a17951c281d8b32593e76878f2df70be1c7eba103e436424684cecc4c",
        "ingested": True,
    },
    "PRSB": {
        "id": "NAO-112-114-PRSB",
        "name": "中央政府疫後強化經濟與社會韌性及全民共享經濟成果特別決算審核報告（112-114年度）",
        "agency": "審計部",
        "url": "https://auditreport.audit.gov.tw/Book/Chapter/639202445739382074522cab7f381342de8d8967205734630e",
        "verified_live_at": "2026-12-01T06:17:45+08:00", "verification": AUDIT_PAGE_CHECK,
        "repo_path": "data/national-audit/baseline/findings.json",
        "sha256": "78130d15565c7678d1fccd0d02c88dddcfa9c35a72e0dcd7bd1391b1b4959064",
        "ingested": True,
    },
    "NAO11503": {
        "id": "NAO-115-03-SPECIAL-AUDIT",
        "name": "NAO-115-03 國軍對美軍事採購案執行情形專案審計報告",
        "agency": "審計部",
        "url": "https://www.audit.gov.tw/p/405-1000-11893,c158.php?Lang=zh-tw",
        "verified_live_at": "2026-12-01T06:18:11+08:00", "verification": AUDIT_PAGE_CHECK,
        "repo_path": "data/national-audit/raw/NAO-115-03-專案審計報告.pdf",
        "sha256": "1e46929dc3b7a2e225aa230f4c0fdcfa1a6a85109c7d883fdd37ed1fbb503082",
        "ingested": False,  # raw PDF in repo, parse_status FAILED in manifest; not parsed into records
    },
}
def dg(i, name, agency, at):
    return {"id": f"data.gov.tw {i}", "name": name, "agency": agency,
            "url": f"https://data.gov.tw/dataset/{i}", "verified_live_at": at,
            "verification": DATAGOV_CHECK.format(id=i), "repo_path": None, "ingested": False}
S.update({
    "DG177892": dg(177892, "各級學校經費支出－按學年分", "教育部統計處", "2026-12-01T06:18:42+08:00"),
    "DG91635": dg(91635, "國立大專校院校務基金及附設醫院作業基金附屬單位決算", "教育部會計處", "2026-12-01T06:18:42+08:00"),
    "DG91636": dg(91636, "國立大專校院校務基金及附設醫院作業基金附屬單位預算", "教育部會計處", "2026-12-01T06:18:43+08:00"),
    "DG14536": dg(14536, "教育部補助全國大專校院經費", "教育部", "2026-12-01T06:18:44+08:00"),
    "DG24739": dg(24739, "教育部獎勵私立大學校院校務發展計畫之各校核定經費", "教育部高等教育司", "2026-12-01T06:18:45+08:00"),
    "DG39392": dg(39392, "國家科學及技術委員會專題研究計畫申請及核定統計資料", "國家科學及技術委員會", "2026-12-01T06:18:45+08:00"),
    "DG45501": dg(45501, "水庫水情資料", "經濟部水利署", "2026-12-01T06:18:46+08:00"),
    "DG41568": dg(41568, "水庫每日營運狀況", "經濟部水利署", "2026-12-01T06:18:46+08:00"),
    "DG172023": dg(172023, "近半年GPA決標資料集", "行政院公共工程委員會", "2026-12-01T06:18:47+08:00"),
    "DG158101": dg(158101, "巨額逾期6個月未完工標案", "行政院公共工程委員會", "2026-12-01T06:18:48+08:00"),
    "DG171095": dg(171095, "重大工程執行情形", "行政院公共工程委員會", "2026-12-01T06:18:48+08:00"),
})

ST = "114 審定簡表"
def st(doc, rows):
    return {"source": "ST114", "source_document": doc, "rows": rows}
def fl(*ids):
    return {"source": "FLI5", "finding_ids": [f"NAO-114-FLI-{i:03d}" for i in ids]}
def pr(*ids):
    return {"source": "PRSB", "finding_ids": [f"NAO-112-114-PRSB-{i:03d}" for i in ids]}

C, P, N = "CONNECTED", "PARTIAL", "NOT_CONNECTED"
# code: (status, [source keys], [repo evidence], notes)
M = {
 "01-01": (C, ["ST114"], [st("120100.歲出機關別決算審定總表", ["教育部主管"]), st("161101.教育部主管", ["教育部主管"])], "114 年度教育部主管歲出預算數、決算數、審定數已入庫（單一年度）。"),
 "01-02": (P, ["DG177892", "ST114"], [st("161101.教育部主管", ["高等教育", "國民及學前教育"])], "全國各級學校經費支出資料集已驗證存在但未入庫；倉庫只有中央教育部主管工作計畫層級數字。"),
 "01-03": (P, ["DG177892"], [], "各級學校經費支出資料集已驗證存在，未入庫；無逐校年度支出。"),
 "01-04": (P, ["ST114", "DG14536"], [st("162601.直轄市及縣市政府", ["直轄市及縣市教育補助"])], "已入庫：中央對直轄市及縣市教育補助（114）；教育部補助全國大專校院經費資料集已驗證存在但未入庫。"),
 "01-05": (P, ["DG24739"], [], "資料集已驗證存在但未入庫；依資料集說明僅涵蓋私立大學校院校務發展計畫核定經費（年度較舊），不含全部私校補助。"),
 "01-06": (P, ["DG91635", "DG91636"], [], "國立大專校院校務基金附屬單位預算／決算資料集已驗證存在，未入庫。"),
 "01-07": (N, [], [], "未找到並驗證可直接對應的學生獎助學金官方資料；疫後特別決算審核意見 PRSB-001~003 屬就學貸款，非獎助學金，不據以連結。"),
 "01-08": (N, [], [], "未驗證校舍工程專屬來源；前瞻審核意見 FLI-039/040 為公共圖書館耐震與使用執照，非校舍，不據以連結。"),
 "01-09": (P, ["ST114", "DG39392"], [st("162201. 國家科學及技術委員會主管", ["國家科學及技術委員會主管"])], "國科會主管歲出已入庫（114）；專題研究計畫申請及核定統計資料集已驗證存在但未入庫。"),
 "01-10": (P, ["DG39392", "ST114"], [st("162201. 國家科學及技術委員會主管", ["國家科學及技術委員會主管"])], "同 01-09；倉庫無逐案科研補助明細。"),
 "01-11": (P, ["FLI5"], [fl(54, 55, 56, 57, 58, 59, 60)], "僅有前瞻第5期特別決算中雙語／英語人才培育相關審核意見（教育部、國教署），未涵蓋其他人才培育計畫。"),
 "01-12": (N, [], [], "未驗證來源。"),
 "01-13": (N, [], [], "未驗證來源；審定簡表為工作計畫別，無教育人事費用途別拆分。"),
 "01-14": (P, ["FLI5"], [fl(57, 58, 59)], "僅有前瞻審核意見中英語學習城鄉差距的發現，非全面教育資源城鄉分配數據。"),
 "01-15": (P, ["FLI5", "PRSB"], [fl(54, 55, 56, 57, 58, 59, 60), pr(1, 2, 3)], "僅以審計部審核意見（雙語政策、疫後就學貸款方案）作為政策績效證據；無績效指標數據。"),
 "02-01": (C, ["ST114"], [st("120100.歲出機關別決算審定總表", ["國防部主管"]), st("160901.國防部主管", ["國防部主管"])], "114 年度國防部主管歲出已入庫；含機密部分總額，但機密部分無明細。特別預算未含。"),
 "02-02": (P, ["ST114"], [st("160901.國防部主管", ["軍事人員"])], "已入庫「軍事人員」工作計畫（114）；人事費為用途別，散見其他計畫及機密部分，故只算部分。"),
 "02-03": (P, ["ST114", "NAO11503"], [st("160901.國防部主管", ["一般裝備"])], "已入庫「一般裝備」工作計畫（114）；對美軍購專案審計報告原檔已在倉庫但未解析成資料列。"),
 "02-04": (P, ["NAO11503"], [], "對美軍購專案審計報告已驗證並存原檔，未解析；武器系統特別預算未入庫。"),
 "02-05": (N, [], [], "未驗證來源。"),
 "02-06": (N, [], [], "未驗證來源；「後勤及通資業務」為混合計畫，不據以連結。"),
 "02-07": (P, ["ST114"], [st("160901.國防部主管", ["一般科學研究", "科學支出（機密計畫"])], "已入庫國防部主管一般科學研究及機密科學支出總額（114），無計畫明細。"),
 "02-08": (N, [], [], "未驗證來源；「後勤及通資業務」為混合計畫，不據以連結。"),
 "02-09": (P, ["NAO11503"], [], "對美軍購專案審計報告（含付款、交運、結案退款等）原檔在倉庫，未解析；無一般軍事採購契約資料。"),
 "02-10": (N, [], [], "未驗證來源；國防特別預算未入庫。"),
 "02-11": (C, ["ST114"], [st("120100.歲出機關別決算審定總表", ["外交部主管"]), st("160801.外交部主管", ["外交部主管"])], "114 年度外交部主管歲出已入庫（含機密部分總額）。"),
 "02-12": (P, ["ST114"], [st("160801.外交部主管", ["駐外機構業務"])], "已入庫「駐外機構業務」工作計畫（114）；駐外人員費用可能列於一般行政，故只算部分。"),
 "02-13": (C, ["ST114"], [st("160801.外交部主管", ["國際合作及關懷"])], "114 年度外交部「國際合作及關懷」工作計畫已入庫（單一年度）。"),
 "02-14": (C, ["ST114"], [st("160801.外交部主管", ["國際會議及交流"])], "114 年度外交部「國際會議及交流」工作計畫已入庫（單一年度）。"),
 "02-15": (N, [], [], "綜合性指標，未驗證直接來源。"),
 "03-01": (C, ["ST114"], [st("120100.歲出機關別決算審定總表", ["交通部主管"]), st("161401.交通部主管", ["交通部主管"])], "114 年度交通部主管歲出已入庫（單一年度，公務預算；前瞻特別預算另見 FLI5）。"),
 "03-02": (P, ["ST114", "FLI5"], [st("161401.交通部主管", ["都市大眾捷運系統建設計畫"]), fl(5, 6, 7, 8, 10)], "公務預算捷運建設計畫數字＋前瞻軌道審核意見；前瞻特別預算金額未入庫成資料列。"),
 "03-03": (P, ["ST114", "FLI5"], [st("161401.交通部主管", ["國家鐵道建設與管理", "鐵公路重要交通工程"]), fl(6, 8, 9, 10)], "同上。"),
 "03-04": (P, ["ST114", "FLI5"], [st("161401.交通部主管", ["公路建設及改善計畫"]), fl(41, 42)], "公路局公務預算數字＋前瞻停車場補助審核意見。"),
 "03-05": (N, [], [], "未驗證來源。"),
 "03-06": (P, ["ST114", "FLI5"], [st("161401.交通部主管", ["航港業務管理及發展", "空運管理業務"]), fl(7, 47)], "只有航港局、民航局公務預算工作計畫及少數審核意見；機場建設多在作業基金，未入庫。"),
 "03-07": (P, ["DG172023"], [], "GPA 決標資料集已驗證存在但未入庫，且只涵蓋 GPA 適用案件，非全部公共工程採購。"),
 "03-08": (P, ["FLI5"], [fl(10)], "僅一筆前瞻審核意見（高鐵彰化站轉乘接駁計畫基本設計階段增加經費）。無追加預算資料列。"),
 "03-09": (P, ["FLI5", "DG158101", "DG171095"], [fl(7, 9, 38, 45, 49)], "前瞻審核意見中多筆進度落後；工程會「巨額逾期6個月未完工標案」「重大工程執行情形」資料集已驗證存在但未入庫。"),
 "03-10": (P, ["FLI5"], [fl(2, 44, 46)], "僅有前瞻審核意見中未結清／保留款發現；無付款或驗收資料列。"),
 "03-11": (N, [], [], "未驗證全國社會住宅財務來源（僅見地方或國產署土地清冊，不據以連結）。"),
 "03-12": (N, [], [], "未驗證來源。"),
 "03-13": (P, ["FLI5"], [fl(39, 40, 53)], "僅有前瞻審核意見（公共圖書館耐震與使用執照、食藥署昆陽大樓）。"),
 "03-14": (P, ["ST114", "FLI5", "DG45501", "DG41568"], [st("161301.經濟部主管", ["水利署及所屬", "水利建設及保育管理"]), fl(11, 12, 13, 15, 16)], "水利署公務預算＋前瞻水環境審核意見已入庫；水庫水情／營運資料集已驗證但未入庫（非財政數字）。"),
 "03-15": (P, ["FLI5"], [fl(11, 14, 15)], "僅有前瞻審核意見（河川排水、雨水下水道、淹水熱點）。"),
 "04-01": (C, ["ST114"], [st("120100.歲出機關別決算審定總表", ["經濟部主管"]), st("161301.經濟部主管", ["經濟部主管"])], "114 年度經濟部主管歲出已入庫（單一年度）。"),
 "04-02": (P, ["ST114", "PRSB"], [st("161301.經濟部主管", ["產業發展署"]), pr(4, 6)], "產業發展署公務預算＋疫後審核意見。"),
 "04-03": (P, ["ST114", "PRSB", "FLI5"], [st("161301.經濟部主管", ["中小及新創企業署"]), pr(5), fl(35)], "中小及新創企業署公務預算＋審核意見；無逐案補助資料。"),
 "04-04": (N, [], [], "未驗證來源。"),
 "04-05": (P, ["ST114"], [st("161301.經濟部主管", ["科技專案"]), st("162201. 國家科學及技術委員會主管", ["國家科學及技術委員會主管"])], "經濟部科技專案與國科會主管總額（114）已入庫；無跨部會科技計畫明細。"),
 "04-06": (P, ["FLI5"], [fl(33)], "僅一筆前瞻審核意見（AI晶片異質整合模組前瞻製造平台計畫）。"),
 "04-07": (P, ["FLI5"], [fl(33, 34)], "僅前瞻審核意見（AI晶片異質整合、矽基量子計算）。"),
 "04-08": (P, ["ST114", "FLI5"], [st("161301.經濟部主管", ["產業園區管理局及所屬", "產業園區業務"]), fl(38)], "產業園區管理局公務預算＋前瞻審核意見。"),
 "04-09": (P, ["ST114"], [st("161301.經濟部主管", ["促進投資", "投資審議"])], "僅經濟部相關工作計畫數字；無招商成果資料。"),
 "04-10": (P, ["ST114"], [st("161301.經濟部主管", ["國際貿易署"])], "僅國際貿易署公務預算；無進出口統計入庫。"),
 "04-11": (C, ["ST114"], [st("120100.歲出機關別決算審定總表", ["農業部主管"]), st("161601.農業部主管", ["農業部主管"])], "114 年度農業部主管歲出已入庫（單一年度）。"),
 "04-12": (P, ["ST114", "PRSB"], [st("161601.農業部主管", ["農業發展", "農民福利業務"]), pr(11, 12)], "農業部工作計畫層級數字＋疫後農田水利審核意見；無逐項補助資料。"),
 "04-13": (P, ["ST114"], [st("161601.農業部主管", ["農糧署及所屬", "農糧管理"])], "僅農糧署公務預算工作計畫。"),
 "04-14": (P, ["ST114"], [st("161601.農業部主管", ["漁業署及所屬", "漁業發展", "畜產試驗所及所屬"])], "僅漁業署、畜產試驗所公務預算；無畜牧／漁業補助明細。"),
 "04-15": (N, [], [], "未驗證來源；審定簡表中「災害準備金」為全政府通用科目，不據以連結農業補償。"),
}
PENDING_NOTE = "pending source research"

def parse_md():
    groups, items, cur = {}, [], None
    for line in SRC_MD.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^## 第(.)組：(.+?)（(\d+)項）\s*$", line)
        if m:
            cur = len(groups) + 1
            groups[f"{cur:02d}"] = {"name": m.group(2), "declared_count": int(m.group(3))}
            continue
        if re.match(r"^\d\d-\d\d ", line):
            for part in line.split("|"):
                code, name = part.strip().split(" ", 1)
                items.append({"code": code, "name": name, "group": code[:2]})
    return groups, items

def main():
    groups, items = parse_md()
    counts = {}
    for it in items: counts[it["group"]] = counts.get(it["group"], 0) + 1
    if counts != EXPECTED or len(items) != 125 or any(groups[g]["declared_count"] != EXPECTED[g] for g in EXPECTED):
        sys.exit(f"STOP: count mismatch {counts} (expected {EXPECTED}); not fixing automatically")
    out_items = []
    for it in items:
        if it["code"] in M:
            status, srcs, ev, note = M[it["code"]]
        elif int(it["group"]) >= 5:
            status, srcs, ev, note = N, [], [], PENDING_NOTE
        else:
            sys.exit(f"missing mapping for {it['code']}")
        out_items.append({
            "code": it["code"], "name": it["name"], "group": it["group"],
            "group_name": groups[it["group"]]["name"], "status": status,
            "source": [S[k] for k in srcs] if srcs else None,
            "repo_evidence": ev or None, "notes": note,
        })
    summary = {}
    for o in out_items:
        g = summary.setdefault(o["group"], {"CONNECTED": 0, "PARTIAL": 0, "NOT_CONNECTED": 0})
        g[o["status"]] += 1
    total = {k: sum(v[k] for v in summary.values()) for k in ("CONNECTED", "PARTIAL", "NOT_CONNECTED")}
    doc = {
        "format": "tianheng-indicators-125-v1",
        "title": "天衡 AI 八大資料組 125項國家財政審計指標",
        "source_list": "data/tianheng/tianheng-125-indicators.source.md",
        "source_list_note": "使用者 2026-12-01 提供之正式基準；不可用舊 94 項清單取代或混用。代碼與名稱逐字照錄。",
        "generated_at": "2026-12-01T06:30:00+08:00",
        "timezone": "Asia/Taipei",
        "status_definitions": {
            "CONNECTED": "倉庫已入庫經即時驗證之官方來源，且該來源直接涵蓋此指標（目前多為 114 年度單一年度）。",
            "PARTIAL": "官方來源已即時驗證存在，但尚未入庫，或已入庫部分只涵蓋此指標的一部分。",
            "NOT_CONNECTED": "沒有經驗證並接上的來源；不推估、不硬編碼。",
        },
        "research_scope": {"groups_researched": ["01", "02", "03", "04"],
                           "groups_pending": ["05", "06", "07", "08"],
                           "pending_note": PENDING_NOTE},
        "expected_group_counts": EXPECTED,
        "groups": {g: {"name": v["name"], "count": counts[g]} for g, v in groups.items()},
        "status_counts": {"total": total, "by_group": summary},
        "items": out_items,
    }
    OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(doc["status_counts"], ensure_ascii=False))

if __name__ == "__main__":
    main()
