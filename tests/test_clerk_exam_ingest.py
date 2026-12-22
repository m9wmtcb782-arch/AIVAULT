import unittest
from scripts.clerk_exam_ingest import is_target, roc_year, grade_number, manifest_rows

class ImporterTests(unittest.TestCase):
    def test_roc_year(self):
        self.assertEqual(roc_year("民國114年"),114)
        self.assertIsNone(roc_year("unknown"))
    def test_grade(self):
        self.assertEqual(grade_number("四等考試"),4)
        self.assertEqual(grade_number("三等考試_法院書記官"),3)
    def test_target_only_court_clerk(self):
        row={"考試年度":"114","考試名稱":"114年公務人員特種考試司法人員考試","等級分類":"四等考試","類科組別":"法院書記官","科目全名":"民法概要","試題網址":"https://example.test/q.pdf"}
        self.assertTrue(is_target(row))
        row["類科組別"]="司法官"
        self.assertFalse(is_target(row))
    def test_excludes_outside_year_range(self):
        row={"考試年度":"109","考試名稱":"109年公務人員特種考試司法人員考試","等級分類":"四等考試","類科組別":"法院書記官","科目全名":"民法概要","試題網址":"https://example.test/q.pdf"}
        self.assertFalse(is_target(row))

if __name__ == "__main__":
    unittest.main()
