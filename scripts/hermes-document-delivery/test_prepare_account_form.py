import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import pymupdf

import prepare_account_form as account_form


class AccountFormTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.docs = self.root / "documents"
        self.docs.mkdir()
        self.source = self.docs / "신청서_날인전.pdf"
        self.seal = self.root / account_form.DRIVE_SEAL
        self.seal.parent.mkdir(parents=True)
        image = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 20, 20), False)
        image.clear_with(190)
        self.seal.write_bytes(image.tobytes())
        approval = patch.object(account_form, "SEAL_SHA256", hashlib.sha256(self.seal.read_bytes()).hexdigest())
        approval.start()
        self.addCleanup(approval.stop)

    def make_form(self, institution="입금계좌 (신규, 변경) 신청서", department="영화학과 02-710-1234", stamp=False):
        with pymupdf.open() as pdf:
            page = pdf.new_page()
            lines = [
                institution,
                "교내 제출부서/연락처 :",
                "년 월 일",
                "상호 빌(BILL.) (인)",
                "신청인감은 세금계산서(영수증)의 인감과 동일하여야 합니다.",
            ]
            for index, line in enumerate(lines):
                page.insert_text((60, 120 + index * 45), line, fontname="korea", fontsize=11)
            # The filled field can be a later PDF layer while sharing the label's row.
            page.insert_text((220, 165), department, fontname="korea", fontsize=11)
            if stamp:
                rect = page.search_for("(인)")[0]
                page.insert_image(rect + (-3, -3, 3, 3), stream=self.seal.read_bytes())
            pdf.save(self.source)

    def prepare(self):
        return account_form.prepare(self.source, self.docs, self.root, "2026년 12월 11일")

    def test_prepares_private_pdf_without_modifying_source(self):
        self.make_form()
        before = self.source.read_bytes()
        final, checksum = self.prepare()
        self.assertEqual("신청서_날인본.pdf", final.name)
        self.assertEqual(checksum, hashlib.sha256(final.read_bytes()).hexdigest())
        self.assertEqual(final.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.source.read_bytes(), before)
        with pymupdf.open(final) as pdf:
            self.assertEqual(len(pdf[0].get_images()), 1)
            self.assertIn("2026년 12월 11일", pdf[0].get_text())
        with self.assertRaisesRegex(account_form.FormError, "signed_pdf_already_exists"):
            self.prepare()

    def test_rejects_changed_seal_bytes(self):
        self.make_form()
        self.seal.write_bytes(self.seal.read_bytes() + b"changed")
        with self.assertRaisesRegex(account_form.FormError, "seal_identity_mismatch"):
            self.prepare()

    def test_rejects_unavailable_seal(self):
        self.make_form()
        self.seal.unlink()
        with self.assertRaisesRegex(account_form.FormError, "seal_unavailable"):
            self.prepare()

    def test_rejects_unrecognized_form(self):
        self.make_form(institution="일반 계약서")
        with self.assertRaisesRegex(account_form.FormError, "unsupported_or_already_signed_form"):
            self.prepare()

    def test_rejects_missing_department_and_phone(self):
        self.make_form(department="")
        with self.assertRaisesRegex(account_form.FormError, "missing_school_department_or_phone"):
            self.prepare()

    def test_rejects_already_stamped_pdf(self):
        self.make_form(stamp=True)
        with self.assertRaisesRegex(account_form.FormError, "unsupported_or_already_signed_form"):
            self.prepare()

    def test_rejects_source_outside_document_workspace(self):
        self.make_form()
        self.source = self.source.rename(self.root / self.source.name)
        with self.assertRaisesRegex(account_form.FormError, "source_outside_private_document_workspace"):
            self.prepare()


if __name__ == "__main__":
    unittest.main()
