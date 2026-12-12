#!/usr/bin/env python3
"""把 fetch-log 與 blocked_sources 的失敗紀錄寫入 source-status.json。不造假、不刪除仍列為失敗的來源。"""
import datetime, json
from pathlib import Path

TZ = datetime.timezone(datetime.timedelta(hours=8))
ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "data/national-audit"

def main():
    log = {}
    if (BASE / "fetch-log.json").exists():
        log = json.loads((BASE / "fetch-log.json").read_text())
    failed = []
    for sid, ent in log.items():
        st = ent.get("status")
        if st in (None, "DOWNLOADED"):
            continue
        failed.append({
            "id": sid,
            "official_url": ent.get("url"),
            "status": st,
            "http": ent.get("http_status"),
            "reason": ent.get("reason"),
            "checked_at": ent.get("attempted_at") or datetime.datetime.now(TZ).isoformat(timespec="seconds"),
        })
    blocked_path = Path(__file__).with_name("blocked_sources.json")
    if blocked_path.exists():
        for b in json.loads(blocked_path.read_text()):
            if b.get("status") not in ("BLOCKED", "FAILED", "NOT_DOWNLOADABLE", "REACHABLE_NOT_INGESTED", "INGESTED"):
                continue
            if any((x.get("official_url") == b.get("official_url") and x.get("id") == b.get("id")) for x in failed):
                continue
            failed.append({
                "name": b.get("name"),
                "official_url": b.get("official_url"),
                "status": b.get("status"),
                "http": b.get("http"),
                "reason": b.get("reason") or b.get("alternatives_checked") or b.get("http"),
                "checked_at": b.get("checked_at"),
                **{k: b[k] for k in ("ui_kind", "dataset", "alternative") if b.get(k)},
            })
    out = {
        "generated_at": datetime.datetime.now(TZ).isoformat(timespec="seconds"),
        "timezone": "Asia/Taipei",
        "failed_sources": failed,
    }
    (BASE / "source-status.json").write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n")
    print("failed_sources", len(failed))

if __name__ == "__main__":
    main()
