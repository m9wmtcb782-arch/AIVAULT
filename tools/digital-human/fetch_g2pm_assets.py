#!/usr/bin/env python3
"""Fetch four pinned model assets plus the exact upstream oracle source."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
import tempfile
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, HTTPRedirectHandler, build_opener

REVISION="170526efad0a3ef9b55a9ad4579f73218f9be06c"
HOST="raw.githubusercontent.com"
ASSETS={
 "char2idx.pkl":("6a13d290353ebcec0950ecd6c5c2d7579177f0d1",85262),
 "class2idx.pkl":("336e8a419d8d86e9df33d8780834ecb0818d15de",14000),
 "digest_cedict.pkl":("7a5e07fd35f556ab037335d3fd6c32555f66f1d8",379072),
 "np_ckpt.pkl":("ea8198781ee8c6dc589720fcd7048729a41def43",1607180),
 "g2pM.py":("30f71c4bcb62d9ffef80fb598cce942faea682d9",9064),
}
MAX_TIMEOUT_SECONDS=30

class PinnedRedirectHandler(HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):
  parsed=urlsplit(newurl)
  if parsed.scheme!="https" or parsed.hostname!=HOST:
   raise HTTPError(newurl,code,"redirect host rejected",headers,fp)
  return super().redirect_request(req,fp,code,msg,headers,newurl)

def safe_open(request,timeout=MAX_TIMEOUT_SECONDS):
 return build_opener(PinnedRedirectHandler()).open(request,timeout=timeout)

def git_blob_sha1(data:bytes)->str:
 return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()

def fetch_one(filename:str,destination:Path,open_url=safe_open):
 if filename not in ASSETS:
  raise ValueError("asset name is not allowlisted")
 expected_sha,size=ASSETS[filename]
 destination.mkdir(parents=True,exist_ok=True)
 target=destination/filename
 if target.exists():
  existing=target.read_bytes()
  if len(existing)==size and git_blob_sha1(existing)==expected_sha:
   return {"file":filename,"status":"already-verified","bytes":size,"gitBlobSha1":expected_sha,"sha256":hashlib.sha256(existing).hexdigest()}
  raise ValueError(f"{filename}: existing file does not match pinned upstream asset; refusing overwrite")
 url=f"https://{HOST}/kakaobrain/g2pm/{REVISION}/g2pM/{filename}"
 request=Request(url,headers={"User-Agent":"AIVAULT-DH31-Asset-Fetcher/1.0","Accept":"application/octet-stream"})
 with open_url(request,timeout=MAX_TIMEOUT_SECONDS) as response:
  final=urlsplit(response.geturl())
  if final.scheme!="https" or final.hostname!=HOST:
   raise ValueError("final response host rejected")
  expected_path=f"/kakaobrain/g2pm/{REVISION}/g2pM/{filename}"
  if final.path!=expected_path:
   raise ValueError("final response path rejected")
  data=response.read(size+1)
 if len(data)!=size:
  raise ValueError(f"{filename}: byte size mismatch ({len(data)} != {size})")
 actual=git_blob_sha1(data)
 if actual!=expected_sha:
  raise ValueError(f"{filename}: Git blob SHA-1 mismatch")
 fd,tmp=tempfile.mkstemp(prefix=filename+".",suffix=".tmp",dir=destination)
 try:
  with os.fdopen(fd,"wb") as handle:
   handle.write(data)
   handle.flush()
   os.fsync(handle.fileno())
  os.replace(tmp,target)
 except Exception:
  try: os.unlink(tmp)
  except FileNotFoundError: pass
  raise
 return {"file":filename,"status":"downloaded-and-verified","bytes":size,"gitBlobSha1":actual,"sha256":hashlib.sha256(data).hexdigest()}

def download_all(destination:Path,open_url=safe_open):
 return [fetch_one(name,destination,open_url=open_url) for name in ASSETS]

def main():
 parser=argparse.ArgumentParser()
 parser.add_argument("--output-dir",required=True,type=Path)
 args=parser.parse_args()
 results=download_all(args.output_dir)
 print(json.dumps({"upstreamRevision":REVISION,"results":results},ensure_ascii=False,indent=2))

if __name__=="__main__":
 main()
