#!/usr/bin/env python3
"""Run the pinned upstream G2pM Python implementation as a local parity oracle."""
from __future__ import annotations
import argparse, json, sys
from pathlib import Path
REVISION = "170526efad0a3ef9b55a9ad4579f73218f9be06c"
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--package-dir",required=True,type=Path)
    parser.add_argument("--input",required=True,type=Path)
    parser.add_argument("--output",required=True,type=Path)
    args=parser.parse_args()
    package_dir=args.package_dir.resolve()
    if not (package_dir/"g2pM.py").is_file(): raise SystemExit("package-dir must contain official g2pM.py")
    sys.path.insert(0,str(package_dir))
    from g2pM import G2pM
    request=json.loads(args.input.read_text(encoding="utf-8"))
    texts=request.get("texts")
    if not isinstance(texts,list) or not texts or any(not isinstance(x,str) for x in texts): raise SystemExit("texts must be a non-empty string array")
    tone=request.get("tone",True); char_split=request.get("charSplit",True)
    if not isinstance(tone,bool) or not isinstance(char_split,bool): raise SystemExit("tone and charSplit must be booleans")
    model=G2pM()
    rows=[{"text":s,"output":model(s,tone=tone,char_split=char_split)} for s in texts]
    result={"schemaVersion":1,"upstreamRevision":REVISION,"tone":tone,"charSplit":char_split,"results":rows}
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"status":"generated","cases":len(rows),"output":str(args.output)},ensure_ascii=False))
if __name__=="__main__": main()
