import importlib.util
import pickle
import tempfile
import unittest
from pathlib import Path

import numpy as np

SCRIPT = Path(__file__).parents[1] / "tools" / "digital-human" / "convert_g2pm_assets.py"
spec = importlib.util.spec_from_file_location("convert_g2pm_assets", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class ConverterTests(unittest.TestCase):
    def test_safe_numpy_pickle_roundtrip(self):
        payload = pickle.dumps({"tensor": np.asarray([[1.0, 2.0]], dtype=np.float32)}, protocol=4)
        decoded = module.safe_load_pickle(payload)
        self.assertEqual(decoded["tensor"].shape, (1, 2))

    def test_blocks_unapproved_global(self):
        import os
        payload = pickle.dumps(os.system, protocol=4)
        with self.assertRaises(pickle.UnpicklingError):
            module.safe_load_pickle(payload)

    def test_numpy_pickle_aliases_resolve_to_active_multiarray(self):
        active = module._NUMPY_MULTIARRAY
        self.assertIs(module.SAFE_GLOBALS[("numpy.core.multiarray", "_reconstruct")], active._reconstruct)
        self.assertIs(module.SAFE_GLOBALS[("numpy._core.multiarray", "_reconstruct")], active._reconstruct)
        self.assertIs(module.SAFE_GLOBALS[("numpy.core.multiarray", "scalar")], active.scalar)
        self.assertIs(module.SAFE_GLOBALS[("numpy._core.multiarray", "scalar")], active.scalar)

    def test_git_blob_sha1_matches_git_object_format(self):
        payload = b"abc"
        self.assertEqual(module.git_blob_sha1(payload), "f2ba8f84ab5c1bce84a7b441cb1959cfc7093b7f")

    def test_char_and_class_ids_must_be_unique_and_contiguous(self):
        self.assertEqual(module.validate_contiguous_ids({"a": 0, "b": 1}, "char2idx"), {0, 1})
        with self.assertRaises(ValueError):
            module.validate_contiguous_ids({"a": 0, "b": 0}, "class2idx")
        with self.assertRaises(ValueError):
            module.validate_contiguous_ids({"a": 0, "b": 2}, "char2idx")

    def test_checkpoint_requires_exact_parameter_keys(self):
        with self.assertRaises(ValueError):
            module.convert_checkpoint({"unexpected": np.asarray([1.0])})

    def test_official_checkpoint_shape_audit_rejects_wrong_embedding_width(self):
        tensors = {}
        shapes = {
            "embedding.weight": [4943, 64],
            "lstm.weight_ih_l0": [256, 64], "lstm.weight_hh_l0": [256, 64],
            "lstm.bias_ih_l0": [256], "lstm.bias_hh_l0": [256],
            "lstm.weight_ih_l0_reverse": [256, 64], "lstm.weight_hh_l0_reverse": [256, 64],
            "lstm.bias_ih_l0_reverse": [256], "lstm.bias_hh_l0_reverse": [256],
            "logit_layer.0.weight": [64, 128], "logit_layer.0.bias": [64],
            "logit_layer.2.weight": [1324, 64], "logit_layer.2.bias": [1324],
        }
        for name, shape in shapes.items():
            tensors[name] = {"shape": shape, "data": [0.0] * int(np.prod(shape))}
        with self.assertRaises(ValueError):
            module.validate_official_checkpoint_shapes(tensors, 4942, 1324)

    def test_official_checkpoint_shape_audit_accepts_documented_architecture(self):
        tensors = {}
        shapes = {
            "embedding.weight": [4943, 64],
            "lstm.weight_ih_l0": [256, 64], "lstm.weight_hh_l0": [256, 64],
            "lstm.bias_ih_l0": [256], "lstm.bias_hh_l0": [256],
            "lstm.weight_ih_l0_reverse": [256, 64], "lstm.weight_hh_l0_reverse": [256, 64],
            "lstm.bias_ih_l0_reverse": [256], "lstm.bias_hh_l0_reverse": [256],
            "logit_layer.0.weight": [64, 128], "logit_layer.0.bias": [64],
            "logit_layer.2.weight": [1324, 64], "logit_layer.2.bias": [1324],
        }
        for name, shape in shapes.items():
            tensors[name] = {"shape": shape, "data": [0.0] * int(np.prod(shape))}
        self.assertEqual(module.validate_official_checkpoint_shapes(tensors, 4943, 1324), 477228)

    def test_checkpoint_exports_finite_float32_tensors(self):
        state = {name: np.asarray([1.25, -2.0], dtype=np.float64) for name in module.TENSOR_KEYS}
        result = module.convert_checkpoint(state)
        self.assertEqual(result["embedding.weight"]["shape"], [2])
        self.assertEqual(result["embedding.weight"]["data"], [1.25, -2.0])

if __name__ == "__main__":
    unittest.main()
