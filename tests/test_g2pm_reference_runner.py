import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "tools" / "digital-human" / "run_g2pm_reference.py"
spec = importlib.util.spec_from_file_location("run_g2pm_reference", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class OracleProvenanceTests(unittest.TestCase):
    def test_oracle_loader_uses_the_verified_file_path(self):
        source = SCRIPT.read_text(encoding="utf-8")
        self.assertIn("spec_from_file_location", source)
        self.assertIn("PINNED_SOURCE[0]", source)
        self.assertNotIn("sys.path.insert", source)

    def test_git_blob_sha1_uses_git_object_header(self):
        self.assertEqual(module.git_blob_sha1(b"abc"),
                         "f2ba8f84ab5c1bce84a7b441cb1959cfc7093b7f")

    def test_verifies_source_and_every_pickle_before_oracle_import(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = b"pinned source fixture"
            asset = b"pinned pickle fixture"
            (root / "g2pM.py").write_bytes(source)
            (root / "char2idx.pkl").write_bytes(asset)
            module.PINNED_SOURCE = ("g2pM.py", module.git_blob_sha1(source), len(source))
            module.PINNED_ASSETS = {
                "char2idx.pkl": (module.git_blob_sha1(asset), len(asset))
            }
            staged = root / "private-stage"
            result = module.stage_verified_package(root, staged)
            self.assertEqual((staged / "g2pM.py").read_bytes(), source)
            self.assertEqual((staged / "char2idx.pkl").read_bytes(), asset)
            self.assertEqual(result["source"]["gitBlobSha1"], module.git_blob_sha1(source))
            self.assertEqual(result["assets"]["char2idx.pkl"]["gitBlobSha1"],
                             module.git_blob_sha1(asset))

    def test_rejects_modified_pickle_before_import(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = b"pinned source fixture"
            (root / "g2pM.py").write_bytes(source)
            (root / "char2idx.pkl").write_bytes(b"tampered pickle")
            module.PINNED_SOURCE = ("g2pM.py", module.git_blob_sha1(source), len(source))
            module.PINNED_ASSETS = {
                "char2idx.pkl": (module.git_blob_sha1(b"expected pickle"), len(b"expected pickle"))
            }
            with self.assertRaises(SystemExit):
                module.stage_verified_package(root, root / "private-stage")

    def test_staged_snapshot_is_independent_of_later_source_replacement(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            staged = root / "private-stage"
            source = b"pinned source fixture"
            asset = b"pinned pickle fixture"
            (root / "g2pM.py").write_bytes(source)
            (root / "char2idx.pkl").write_bytes(asset)
            module.PINNED_SOURCE = ("g2pM.py", module.git_blob_sha1(source), len(source))
            module.PINNED_ASSETS = {
                "char2idx.pkl": (module.git_blob_sha1(asset), len(asset))
            }
            module.stage_verified_package(root, staged)
            (root / "g2pM.py").write_bytes(b"replaced source")
            (root / "char2idx.pkl").write_bytes(b"replaced pickle")
            self.assertEqual((staged / "g2pM.py").read_bytes(), source)
            self.assertEqual((staged / "char2idx.pkl").read_bytes(), asset)

    def test_rejects_modified_upstream_source(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "g2pM.py").write_bytes(b"modified source")
            module.PINNED_SOURCE = ("g2pM.py", "0" * 40, len(b"modified source"))
            with self.assertRaises(SystemExit):
                module.stage_verified_package(root, root / "private-stage")


if __name__ == "__main__":
    unittest.main()
