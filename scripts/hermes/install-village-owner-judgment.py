#!/usr/bin/env python3
"""Expose one native Slack skill to the Mac Kakao Hermes profile."""

import argparse
import json
import os
from pathlib import Path
import shutil
import stat
import tempfile

import yaml
from yaml.nodes import MappingNode, SequenceNode


PACKAGE = Path(__file__).resolve().with_name("village-owner-judgment")


def add_external_dir(text, directory):
    """Preserve the other YAML and comments, and verify the parsed result."""
    before = yaml.safe_load(text)
    tree = yaml.compose(text)
    if not isinstance(before, dict) or not isinstance(tree, MappingNode) or tree.flow_style:
        raise ValueError("Expected a block Hermes configuration mapping")
    skills = before.get("skills") or {}
    if not isinstance(skills, dict):
        raise ValueError("Expected a Hermes skills mapping")
    current = skills.get("external_dirs") or []
    if isinstance(current, str):
        current = [current]
    if not isinstance(current, list) or not all(isinstance(entry, str) for entry in current):
        raise ValueError("Expected skill directories as path strings")
    if directory in current:
        return text

    new_dirs = [*current, directory]
    updated = {**skills, "external_dirs": new_dirs}
    node = next((value for key, value in tree.value if key.value == "skills"), None)
    if node is None:
        separator = "" if text.endswith("\n") else "\n"
        result = text + separator + "skills:\n  external_dirs: " + json.dumps(new_dirs) + "\n"
    elif not isinstance(node, MappingNode) or node.flow_style or not node.value:
        result = text[:node.start_mark.index] + json.dumps(updated) + text[node.end_mark.index:]
    else:
        external = next((value for key, value in node.value if key.value == "external_dirs"), None)
        if external is None:
            mark = node.value[0][0].start_mark
            start = mark.index - mark.column
            addition = " " * mark.column + "external_dirs: " + json.dumps(new_dirs) + "\n"
            result = text[:start] + addition + text[start:]
        elif isinstance(external, SequenceNode) and not external.flow_style and external.value:
            end = external.value[-1].end_mark.index
            newline = text.find("\n", end)
            start = len(text) if newline < 0 else newline + 1
            separator = "" if newline >= 0 else "\n"
            addition = separator + " " * external.start_mark.column + "- " + json.dumps(directory) + "\n"
            result = text[:start] + addition + text[start:]
        else:
            result = text[:external.start_mark.index] + json.dumps(new_dirs) + text[external.end_mark.index:]
    if yaml.safe_load(result) != {**before, "skills": updated}:
        raise ValueError("Skill directory edit would change other Hermes settings")
    return result


def install(runtime, apply):
    root = runtime / "hermes-root"
    worker = root / "profiles/kakaoworker"
    if not (root / "config.yaml").is_file():
        raise ValueError("Root Hermes profile not found")
    config = worker / "config.yaml"
    original = config.read_text(encoding="utf-8")
    shared = root / "skills/village-shared"
    target = shared / PACKAGE.name
    configured = add_external_dir(original, str(shared))
    for home in (root, worker):
        for entry in (home / "skills").rglob(f"{PACKAGE.name}/SKILL.md"):
            if entry.parent != target:
                raise ValueError(f"Existing local skill would shadow the shared skill: {entry}")
    required = ("SKILL.md", "references/owner-principles.md")
    seed = not target.exists()
    if not all(((PACKAGE if seed else target) / file).is_file() for file in required):
        raise ValueError("Missing native owner-judgment skill or principles reference")
    print(f"Native skill installation needed: {seed}; Kakao config edit needed: {configured != original}")
    if not apply:
        return

    if seed:
        shared.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".owner-judgment-", dir=shared) as staging:
            candidate = Path(staging) / PACKAGE.name
            shutil.copytree(PACKAGE, candidate)
            candidate.rename(target)
    if configured != original:
        backup = runtime / "control"
        backup.mkdir(mode=0o700, exist_ok=True)
        with tempfile.NamedTemporaryFile(prefix="owner-judgment-before-", suffix=".yaml",
                                         dir=backup, delete=False, mode="w", encoding="utf-8") as copy:
            copy.write(original)
        print(f"Kakao configuration backup: {copy.name}")
        with tempfile.NamedTemporaryFile(prefix=".owner-judgment-", dir=config.parent, delete=False,
                                         mode="w", encoding="utf-8") as edit:
            edit.write(configured)
        candidate = Path(edit.name)
        try:
            candidate.chmod(stat.S_IMODE(config.stat().st_mode))
            if config.read_text(encoding="utf-8") != original:
                raise RuntimeError("Kakao configuration changed during install. Re-read it before retrying.")
            os.replace(candidate, config)
            if config.read_text(encoding="utf-8") != configured:
                raise RuntimeError("Kakao configuration readback differs from the edit")
        finally:
            candidate.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path, required=True)
    parser.add_argument("--apply", action="store_true", help="Default is a read-only dry run")
    args = parser.parse_args()
    install(args.runtime.resolve(), args.apply)
