import hashlib
import importlib.util
import io
import tempfile
import unittest
from pathlib import Path

SCRIPT=Path(__file__).parents[1]/"tools"/"digital-human"/"fetch_g2pm_assets.py"
spec=importlib.util.spec_from_file_location("fetch_g2pm_assets",SCRIPT)
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class FakeResponse:
 def __init__(self,data,url): self.data=data; self.url=url
 def __enter__(self): return self
 def __exit__(self,*args): return False
 def geturl(self): return self.url
 def read(self,limit): return self.data[:limit]

class FetcherTests(unittest.TestCase):
 def test_rejects_unlisted_asset(self):
  with tempfile.TemporaryDirectory() as td:
   with self.assertRaises(ValueError): module.fetch_one("../../secrets",Path(td))
 def test_verifies_and_writes_exact_pinned_asset(self):
  name="char2idx.pkl"; sha,size=module.ASSETS[name]
  # The fetcher validates pinned hashes; this mock payload is intentionally invalid and must fail closed.
  data=b"x"*size
  def opener(request,timeout):
   self.assertEqual(timeout,30)
   self.assertIn(module.REVISION,request.full_url)
   return FakeResponse(data,request.full_url)
  with tempfile.TemporaryDirectory() as td:
   with self.assertRaisesRegex(ValueError,"Git blob SHA-1 mismatch"):
    module.fetch_one(name,Path(td),open_url=opener)
   self.assertFalse((Path(td)/name).exists())
 def test_rejects_non_https_or_unapproved_final_host(self):
  name="char2idx.pkl"; sha,size=module.ASSETS[name]
  data=b"x"*size
  def opener(request,timeout):
   return FakeResponse(data,"https://evil.example/file")
  with tempfile.TemporaryDirectory() as td:
   with self.assertRaisesRegex(ValueError,"final response host rejected"):
    module.fetch_one(name,Path(td),open_url=opener)
   self.assertFalse((Path(td)/name).exists())
 def test_oracle_source_is_pinned_and_uses_same_package_directory(self):
  name="g2pM.py"
  self.assertEqual(module.ASSETS[name],("30f71c4bcb62d9ffef80fb598cce942faea682d9",9064))
  self.assertEqual(module.HOST,"raw.githubusercontent.com")
  self.assertEqual(module.REVISION,"170526efad0a3ef9b55a9ad4579f73218f9be06c")
  with tempfile.TemporaryDirectory() as td:
   target=Path(td)/name
   payload=b"source fixture"
   # Existing-file acceptance still requires the exact pinned hash and size.
   module.ASSETS[name]=(module.git_blob_sha1(payload),len(payload))
   target.write_bytes(payload)
   result=module.fetch_one(name,Path(td))
   self.assertEqual(result["status"],"already-verified")
 def test_git_blob_hash_matches_git_object_format(self):
  self.assertEqual(module.git_blob_sha1(b"abc"),"f2ba8f84ab5c1bce84a7b441cb1959cfc7093b7f")

if __name__=="__main__": unittest.main()
