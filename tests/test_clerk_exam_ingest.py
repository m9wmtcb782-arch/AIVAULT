import unittest
from scripts.clerk_exam_ingest import clean, is_target, roc_year, grade_number, manifest_rows, validate_official_url, validate_manifest, source_identity, storage_object_path


class ImporterTests(unittest.TestCase):
    def test_roc_year(self):
        self.assertEqual(roc_year("民國114年"), 114)
        self.assertIsNone(roc_year("unknown"))

    def test_clean_whitespace(self):
        self.assertEqual(clean("  民法\n概要  "), "民法概要")

    def test_official_url_host_validation(self):
        self.assertEqual(validate_official_url("https://wwwc.moex.gov.tw/exam/a.pdf"), "https://wwwc.moex.gov.tw/exam/a.pdf")
        with self.assertRaises(ValueError):
            validate_official_url("https://example.test/a.pdf")

    def test_manifest_validation_rejects_wrong_category(self):
        row = {
            "roc_year": 114, "grade": 4,
            "exam_name": "114年公務人員特種考試司法人員考試",
            "category": "司法官", "subject_name": "民法概要",
            "question_url": "https://wwwc.moex.gov.tw/q.pdf",
        }
        with self.assertRaises(ValueError):
            validate_manifest([row])

    def test_manifest_validation_accepts_corrected_answer_url(self):
        row = {
            "roc_year": 110, "grade": 4,
            "exam_name": "110年公務人員特種考試司法人員考試",
            "category": "法院書記官", "subject_name": "法學知識與英文",
            "question_url": "https://wwwq.moex.gov.tw/q.pdf",
            "answer_url": "https://wwwq.moex.gov.tw/a.pdf",
            "corrected_answer_url": "https://wwwq.moex.gov.tw/corrected.pdf",
        }
        self.assertEqual(validate_manifest([row]), [row])

    def test_manifest_validation_rejects_nonofficial_corrected_answer_url(self):
        row = {
            "roc_year": 110, "grade": 4,
            "exam_name": "110年公務人員特種考試司法人員考試",
            "category": "法院書記官", "subject_name": "法學知識與英文",
            "question_url": "https://wwwq.moex.gov.tw/q.pdf",
            "corrected_answer_url": "https://example.test/corrected.pdf",
        }
        with self.assertRaises(ValueError):
            validate_manifest([row])

    def test_manifest_validation_accepts_target_and_official_urls(self):
        row = {
            "roc_year": 114, "grade": 4,
            "exam_name": "114年公務人員特種考試司法人員考試",
            "category": "法院書記官", "subject_name": "民法概要",
            "question_url": "https://wwwc.moex.gov.tw/q.pdf",
            "answer_url": "",
        }
        self.assertEqual(validate_manifest([row]), [row])

    def test_grade(self):
        self.assertEqual(grade_number("四等考試"), 4)
        self.assertEqual(grade_number("三等考試_法院書記官"), 3)

    def test_target_only_court_clerk(self):
        row = {
            "考試年度": "114",
            "考試名稱": "114年公務人員特種考試司法人員考試",
            "等級分類": "四等考試",
            "類科組別": "法院書記官",
            "科目全名": "民法概要",
            "試題網址": "https://example.test/q.pdf",
        }
        self.assertTrue(is_target(row))
        row["類科組別"] = "司法官"
        self.assertFalse(is_target(row))

    def test_manifest_does_not_mislabel_session_as_subject_code(self):
        row = {
            "考試年度": "114",
            "考試名稱": "114年公務人員特種考試司法人員考試",
            "等級分類": "四等考試",
            "類科組別": "法院書記官",
            "節次": "1",
            "科目全名": "民法概要",
            "試題網址": "https://example.test/q.pdf",
        }
        item = manifest_rows([row])[0]
        self.assertEqual(item["subject_code"], "NOT_LISTED")
        self.assertEqual(item["session"], "1")

    def test_six_year_grade_coverage_matrix(self):
        from scripts.clerk_exam_ingest import YEARS
        self.assertEqual(sorted(YEARS), [110, 111, 112, 113, 114, 115])
        pairs = [(year, grade) for year in sorted(YEARS) for grade in (3, 4)]
        self.assertEqual(len(pairs), 12)
        self.assertEqual(pairs[0], (110, 3))
        self.assertEqual(pairs[-1], (115, 4))

    def test_shared_pdf_can_have_distinct_source_records(self):
        shared_url = "https://wwwc.moex.gov.tw/shared.pdf"
        source_110 = (110, 4, "民法概要", shared_url)
        source_111 = (111, 4, "民法概要", shared_url)
        self.assertEqual(source_110[3], source_111[3])
        self.assertNotEqual(source_110[:3], source_111[:3])

    def test_source_identity_preserves_provenance_for_shared_pdf(self):
        digest = "a" * 64
        source_110 = {"roc_year": 110, "grade": 4, "subject_name": "民法概要"}
        source_111 = {"roc_year": 111, "grade": 4, "subject_name": "民法概要"}
        identity_110 = source_identity(digest, source_110, "question")
        identity_111 = source_identity(digest, source_111, "question")
        self.assertEqual(identity_110[0], identity_111[0])
        self.assertNotEqual(identity_110, identity_111)
        self.assertEqual(identity_110, (digest, 110, 4, "民法概要", "question", "", "", ""))

    def test_source_identity_separates_document_type_and_subject(self):
        digest = "b" * 64
        row = {"roc_year": 114, "grade": 3, "subject_name": "民事訴訟法"}
        question = source_identity(digest, row, "question")
        answer = source_identity(digest, row, "answer")
        other_subject = source_identity(digest, {**row, "subject_name": "刑法"}, "question")
        self.assertNotEqual(question, answer)
        self.assertNotEqual(question, other_subject)

    def test_source_identity_preserves_exam_category_and_session(self):
        digest = "d" * 64
        base = {
            "roc_year": 114, "grade": 4, "subject_name": "民法概要",
            "exam_name": "司法人員考試", "category": "法院書記官", "session": "1",
        }
        same = source_identity(digest, base, "question")
        other_category = source_identity(digest, {**base, "category": "法院書記官、執達員"}, "question")
        other_session = source_identity(digest, {**base, "session": "2"}, "question")
        other_exam = source_identity(digest, {**base, "exam_name": "另一司法考試"}, "question")
        self.assertEqual(len({same, other_category, other_session, other_exam}), 4)

    def test_storage_object_path_is_content_addressed_and_validated(self):
        digest = "c" * 64
        self.assertEqual(storage_object_path(digest), f"clerk-exams/sha256/{digest}.pdf")
        with self.assertRaises(ValueError):
            storage_object_path("../not-a-hash")

    def test_excludes_outside_year_range(self):
        row = {
            "考試年度": "109",
            "考試名稱": "109年公務人員特種考試司法人員考試",
            "等級分類": "四等考試",
            "類科組別": "法院書記官",
            "科目全名": "民法概要",
            "試題網址": "https://example.test/q.pdf",
        }
        self.assertFalse(is_target(row))


if __name__ == "__main__":
    unittest.main()
