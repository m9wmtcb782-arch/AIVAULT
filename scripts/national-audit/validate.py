#!/usr/bin/env python3
"""用天衡分支的 JSON Schema 驗證 parsed/*.json。
用法：python3 validate.py [schema_dir]
schema_dir 預設 docs/tianheng-audit（合併天衡分支後即存在）；
未合併時可先：git show origin/feat/tianheng-audit-blind-sim:docs/tianheng-audit/<f> > /tmp/thschema/<f>
"""
import glob, json, os, sys
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sd = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "docs/tianheng-audit")
rec = json.load(open(os.path.join(sd, "parsed-record.schema.json")))
ds = json.load(open(os.path.join(sd, "parsed-dataset.schema.json")))
reg = Registry().with_resources([(u, Resource.from_contents(rec)) for u in ("parsed-record.schema.json", rec["$id"])])
v = Draft202012Validator(ds, registry=reg)
total_err = total_rec = 0
for p in sorted(glob.glob(os.path.join(ROOT, "data/national-audit/parsed/*.json"))):
    d = json.load(open(p))
    if not isinstance(d, dict) or d.get("format") != "tianheng-official-parsed-dataset-v1":
        print("SKIP（非 parsed-dataset 格式，#98 開發輸入）", os.path.basename(p)); continue
    errs = list(v.iter_errors(d))
    total_err += len(errs); total_rec += len(d.get("records", []))
    print(("OK  " if not errs else f"ERR {len(errs)} "), len(d.get("records", [])), os.path.basename(p))
    for e in errs[:3]: print("    ", list(e.absolute_path)[:3], e.message[:160])
print(f"TOTAL records={total_rec} errors={total_err}")
sys.exit(1 if total_err else 0)
