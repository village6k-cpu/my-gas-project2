import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import unicodedata


plugin = Path(__file__).resolve().parents[1] / "integrations/hermes-village-files/__init__.py"
spec = importlib.util.spec_from_file_location("village_files", plugin)
village_files = importlib.util.module_from_spec(spec)
spec.loader.exec_module(village_files)


class VillageFilesTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.drive = self.base / "Drive"
        self.docs = self.base / "Documents"
        self.drive.mkdir()
        self.docs.mkdir()
        self.config = {"sources": {"drive": str(self.drive), "documents": str(self.docs)}}

    def request(self, **args):
        return village_files.dispatch(self.config, args)

    def test_lookup_handles_korean_normalization_and_distinct_document_types(self):
        korean = unicodedata.normalize("NFD", "대여 안내.pdf")
        content = b"%PDF-1.7"
        (self.drive / korean).write_bytes(content)
        (self.docs / "거래 내역.xlsx").write_bytes(b"spreadsheet")
        for name, source in [("대여 안내", "drive"), ("거래 내역.xlsx", "documents")]:
            found = self.request(action="find", filename=name)
            self.assertEqual(found["status"], "found")
            self.assertEqual(found["matches"][0]["source"], source)
        verified = self.request(action="inspect", source="drive", relative_path=korean)
        self.assertEqual(verified["status"], "verified_original_bytes")
        self.assertEqual(verified["sha256"], hashlib.sha256(content).hexdigest())

    def test_same_names_keep_both_candidates(self):
        for source in (self.drive, self.docs):
            (source / "결산.pdf").write_bytes(b"pdf")
        found = self.request(action="find", filename="결산")
        self.assertEqual(found["status"], "multiple_matches")
        self.assertEqual(found["match_count"], 2)

    def test_failed_source_is_distinct_from_successful_empty_search(self):
        self.assertEqual(self.request(action="find", filename="운영표")["status"],
                         "not_found_in_configured_sources")
        self.drive.rmdir()
        found = self.request(action="find", filename="운영표")
        self.assertEqual(found["status"], "incomplete")
        self.assertEqual(found["incomplete_sources"], ["drive"])

    def test_cloud_shortcut_does_not_count_as_original_content(self):
        (self.drive / "운영 회의.gdoc").write_text(json.dumps({"doc_id": "synthetic"}))
        found = self.request(action="find", filename="운영 회의")
        self.assertEqual(found["matches"][0]["kind"], "cloud_reference")
        inspected = self.request(action="inspect", source="drive", relative_path="운영 회의.gdoc")
        self.assertEqual(inspected, {"status": "cloud_reference"})

    def test_link_and_parent_escape_are_rejected(self):
        external = self.base / "기밀.pdf"
        external.write_bytes(b"external")
        (self.drive / "기밀.pdf").symlink_to(external)
        found = self.request(action="find", filename="기밀")
        self.assertEqual(found["matches"], [])
        for path in ("../기밀.pdf", str(external), "기밀.pdf"):
            self.assertNotIn("file", self.request(action="inspect", source="drive", relative_path=path))

    def test_empty_placeholder_does_not_count_as_original_content(self):
        (self.drive / "빈 파일.pdf").touch()
        result = self.request(action="inspect", source="drive", relative_path="빈 파일.pdf")
        self.assertEqual(result, {"status": "empty_or_changed_during_read"})


if __name__ == "__main__":
    unittest.main()
