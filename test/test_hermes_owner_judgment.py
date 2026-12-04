import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import yaml


REPO = Path(__file__).resolve().parents[1]
INSTALLER = REPO / "scripts/hermes/install-village-owner-judgment.py"
SKILL = "village-owner-judgment"


class OwnerJudgmentInstallTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.runtime = Path(temporary.name).resolve()
        self.root = self.runtime / "hermes-root"
        self.worker = self.root / "profiles/kakaoworker"
        self.shared = self.root / "skills/village-shared"
        self.skill = self.shared / SKILL
        self.worker.mkdir(parents=True)
        (self.worker / "skills").mkdir()
        self.root_config = self.root / "config.yaml"
        self.root_config.write_text("# root settings\nagent:\n  max_turns: 90\n")
        self.worker_config = self.worker / "config.yaml"
        self.original = (
            "# worker settings\nskills: # native learning\n"
            "  creation_nudge_interval: 0\n  external_dirs:\n"
            "    - ../another-skills # keep existing entry\n"
            "agent:\n  max_turns: 90 # keep this comment\n"
        )
        self.worker_config.write_text(self.original)

    def install(self, *args):
        return subprocess.run(
            [sys.executable, str(INSTALLER), "--runtime", str(self.runtime), *args],
            capture_output=True, text=True, check=True,
        )

    def test_dry_run_changes_neither_profile(self):
        self.install()
        self.assertEqual(self.worker_config.read_text(), self.original)
        self.assertFalse(self.skill.exists())

    def test_install_shares_one_native_package_and_preserves_config(self):
        self.install("--apply")
        self.assertTrue((self.skill / "SKILL.md").is_file())
        self.assertTrue((self.skill / "references/owner-principles.md").is_file())
        self.assertFalse((self.worker / "skills/village-shared" / SKILL).exists())
        config = self.worker_config.read_text()
        self.assertEqual(yaml.safe_load(config)["skills"], {
            "creation_nudge_interval": 0,
            "external_dirs": ["../another-skills", str(self.shared)],
        })
        self.assertIn("# keep existing entry", config)
        self.assertIn("max_turns: 90 # keep this comment", config)
        self.assertEqual(self.root_config.read_text(), "# root settings\nagent:\n  max_turns: 90\n")

    def test_reinstall_preserves_native_learning(self):
        self.install("--apply")
        note = self.skill / "references/owner-principles.md"
        note.write_text(note.read_text() + "\n가상 사례에서 새로 배운 원칙을 보존한다.\n")
        edited = note.read_bytes()
        config = self.worker_config.read_bytes()
        self.install("--apply")
        self.assertEqual(note.read_bytes(), edited)
        self.assertEqual(self.worker_config.read_bytes(), config)

    def test_both_native_profiles_read_identical_complete_content(self):
        native_code = os.environ.get("HERMES_TEST_CODE")
        if not native_code:
            self.skipTest("set HERMES_TEST_CODE to a local Hermes source checkout")
        self.install("--apply")
        lesson = "가상 사례 학습: 계절 수요만으로 장비 조달이 확정되지는 않는다."
        environment = {**os.environ, "PYTHONPATH": native_code, "PYTHONDONTWRITEBYTECODE": "1"}
        subprocess.run(
            [sys.executable, "-c", """
import json, sys
from tools.skill_manager_tool import skill_manage
result = json.loads(skill_manage('write_file', 'village-owner-judgment',
                               file_path='references/sandbox-lesson.md', file_content=sys.argv[1]))
assert result.get('success') and not result.get('staged'), result
""", lesson], cwd=self.runtime, check=True, capture_output=True, text=True,
            env={**environment, "HERMES_HOME": str(self.root)},
        )
        probe = """
import json, sys
from tools.skills_tool import skill_view, skills_list
catalog = json.loads(skills_list())
entries = [skill for skill in catalog['skills'] if skill['name'] == 'village-owner-judgment']
assert len(entries) == 1 and entries[0]['description'] == sys.argv[1], entries
for file in ('SKILL.md', 'references/owner-principles.md', 'references/sandbox-lesson.md'):
    result = json.loads(skill_view('village-owner-judgment', file))
    assert result.get('success'), result
    assert not result.get('warnings'), result.get('warnings')
    print('PROBE:' + json.dumps(result['content'], ensure_ascii=False))
"""
        frontmatter = (self.skill / "SKILL.md").read_text().split("---", 2)[1]
        description = yaml.safe_load(frontmatter)["description"]
        for profile in [self.root, self.worker]:
            with self.subTest(profile=profile.name):
                proc = subprocess.run(
                    [sys.executable, "-c", probe, description], cwd=self.runtime, check=True,
                    env={**environment, "HERMES_HOME": str(profile)},
                    capture_output=True, text=True,
                )
                content = [json.loads(line[6:]) for line in proc.stdout.splitlines()
                           if line.startswith("PROBE:")]
                self.assertEqual(content, [(self.skill / file).read_text() for file in (
                    "SKILL.md", "references/owner-principles.md", "references/sandbox-lesson.md",
                )])
                self.assertEqual(content[-1].strip(), lesson)


if __name__ == "__main__":
    unittest.main()
