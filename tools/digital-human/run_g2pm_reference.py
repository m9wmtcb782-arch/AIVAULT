#!/usr/bin/env python3
"""Run the pinned upstream G2pM Python implementation as a local parity oracle."""
from __future__ import annotations
import argparse, hashlib, json, sys
from pathlib import Path
REVISION = "170526efad0a3ef9b55a9ad4579f73218f9be06c"
SOURCE_GIT_BLOB_SHA1 = "30f71c4bcb62d9ffef80fb598cce942faea682d9"
def git_blob_sha1(data: bytes) -> str:
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\\0" + data).hexdigest()
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--package-dir",required=True,type=Path)
    parser.add_argument("--input",required=True,type=Path)
    parser.add_argument("--output",required=True,type=Path)
    args=parser.parse_args()
    package_dir=args.package_dir.resolve()
    source_path=package_dir/"g2pM.py"
    if not source_path.is_file(): raise SystemExit("package-dir must contain official g2pM.py")
    if git_blob_sha1(source_path.read_bytes()) != SOURCE_GIT_BLOB_SHA1:
        raise SystemExit("g2pM.py Git blob SHA-1 mismatch; use the exact pinned upstream source")
    sys.path.insert(0,str(package_dir))
    from g2pM import G2pM
    request=json.loads(args.input.read_text(encoding="utf-8"))
    cases=request.get("cases")
    if cases is None:
        texts=request.get("texts")
        if not isinstance(texts,list) or not texts or any(not isinstance(x,str) for x in texts): raise SystemExit("texts must be a non-empty string array")
        cases=[{"text":s,"tone":request.get("tone",True),"charSplit":request.get("charSplit",True)} for s in texts]
    if not isinstance(cases,list) or not cases: raise SystemExit("cases must be a non-empty array")
    model=G2pM()
    rows=[]
    for case in cases:
        if not isinstance(case,dict) or not isinstance(case.get("text"),str): raise SystemExit("each case needs text")
        tone=case.get("tone",True); char_split=case.get("charSplit",True)
        if not isinstance(tone,bool) or not isinstance(char_split,bool): raise SystemExit("tone and charSplit must be booleans")
        rows.append({"text":case["text"],"tone":tone,"charSplit":char_split,"output":model(case["text"],tone=tone,char_split=char_split)})
    result={"schemaVersion":1,"upstreamRevision":REVISION,"oracleSourceGitBlobSha1":SOURCE_GIT_BLOB_SHA1,"results":rows}
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\\n",encoding="utf-8")
    print(json.dumps({"status":"generated","cases":len(rows),"output":str(args.output)},ensure_ascii=False))
if __name__=="__main__": main()
