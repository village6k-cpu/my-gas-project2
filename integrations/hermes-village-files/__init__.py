"""Read-only access to locally synchronized business files, independent of shell HOME."""

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import unicodedata


DOCUMENTS = {
    ".pdf", ".hwp", ".hwpx", ".doc", ".docx", ".odt", ".rtf", ".txt",
    ".xls", ".xlsx", ".ods", ".csv", ".ppt", ".pptx", ".odp",
    ".png", ".jpg", ".jpeg", ".webp", ".heic", ".tiff",
}
CLOUD_REFERENCES = {".gdoc", ".gsheet", ".gslides", ".gdraw", ".gshortcut"}
RESULT_LIMIT = 12


def normalized(text):
    return unicodedata.normalize("NFC", text).casefold()


def document_type(path):
    extension = path.suffix.lower()
    if extension in DOCUMENTS:
        return "file"
    if extension in CLOUD_REFERENCES:
        return "cloud_reference"
    return None


def search(roots, name):
    query = normalized(name.strip())
    tokens = re.findall(r"[^\W_]+", query)
    if sum(map(len, tokens)) < 2 or "/" in query or "\\" in query:
        return {"status": "invalid_filename_query"}
    matches = []
    unavailable_sources = []
    for source, directory in roots.items():
        errors = []
        counts = 0
        for parent, folders, filenames in os.walk(directory, onerror=errors.append):
            folders[:] = sorted(folder for folder in folders if not folder.startswith("."))
            for filename in filenames:
                counts += 1
                if filename.startswith("."):
                    continue
                candidate = Path(parent, filename)
                kind = document_type(candidate)
                if not kind:
                    continue
                label = normalized(filename)
                stem = normalized(candidate.stem)
                score = 0 if query in {label, stem} else 1
                if score and not all(token in label for token in tokens):
                    continue
                if candidate.is_symlink():
                    continue
                matches.append((score, source, candidate.relative_to(directory).as_posix(), kind))
            if counts >= 150_000:
                errors.append("scope_too_large")
                break
        if errors:
            unavailable_sources.append(source)
    matches.sort()
    if matches and matches[0][0] == 0:
        matches = [match for match in matches if match[0] == 0]
    result = [{"source": source, "relative_path": relative, "kind": kind}
              for _, source, relative, kind in matches[:RESULT_LIMIT]]
    if unavailable_sources:
        status = "incomplete"
    elif len(matches) > 1:
        status = "multiple_matches"
    else:
        status = "found" if matches else "not_found_in_configured_sources"
    return {"status": status, "matches": result, "match_count": len(matches),
            "checked_sources": list(roots), "incomplete_sources": unavailable_sources}


def inspect(roots, source, relative_path):
    requested = PurePosixPath(relative_path)
    if (requested.is_absolute() or not requested.parts or "\\" in relative_path
            or any(part.startswith(".") for part in requested.parts)):
        return {"status": "invalid_relative_path"}
    if source not in roots:
        return {"status": "unknown_source"}
    root = roots[source].resolve(strict=True)
    file = root.joinpath(*requested.parts)
    if file.resolve(strict=True) != file or not file.is_file():
        return {"status": "file_outside_source_or_not_regular"}
    kind = document_type(file)
    if kind != "file":
        return {"status": kind if kind else "unsupported_file_type"}
    sha = hashlib.sha256()
    size = 0
    with file.open("rb") as stream:
        before = os.fstat(stream.fileno())
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
            size += len(chunk)
        after = os.fstat(stream.fileno())
    if not size or size != before.st_size or before.st_mtime_ns != after.st_mtime_ns:
        return {"status": "empty_or_changed_during_read"}
    return {"status": "verified_original_bytes", "file": str(file), "size": size,
            "sha256": sha.hexdigest(), "source": source}


def dispatch(config, args):
    roots = {alias: Path(path) for alias, path in config["sources"].items()}
    action = args.get("action")
    source = args.get("source")
    if source is not None and source not in roots:
        return {"status": "unknown_source", "available_sources": list(roots)}
    if action == "find" and isinstance(args.get("filename"), str):
        return search({source: roots[source]} if source else roots, args["filename"])
    if action == "inspect" and source and isinstance(args.get("relative_path"), str):
        try:
            return inspect(roots, source, args["relative_path"])
        except FileNotFoundError:
            return {"status": "source_or_file_unavailable", "source": source}
        except OSError:
            return {"status": "file_read_failed", "source": source}
    return {"status": "invalid_arguments", "available_sources": list(roots)}


def handle(args, **_context):
    from hermes_constants import get_hermes_home

    config_path = Path(get_hermes_home()) / "village-files-config.json"
    try:
        if config_path.is_symlink() or config_path.stat().st_mode & 0o077:
            return json.dumps({"status": "private_source_configuration_required"})
        # A synchronized file can block in macOS File Provider. Isolate that I/O
        # so a timeout remains a distinct result and cannot hold the gateway.
        result = subprocess.run([sys.executable, __file__, str(config_path)],
                                input=json.dumps(args), capture_output=True,
                                text=True, timeout=20, check=False)
        if result.returncode == 0:
            return result.stdout
        return json.dumps({"status": "source_lookup_failed"})
    except subprocess.TimeoutExpired:
        return json.dumps({"status": "source_timeout", "action": args.get("action")})
    except OSError:
        return json.dumps({"status": "source_configuration_unavailable"})


SCHEMA = {
    "name": "village_files",
    "description": (
        "Find an existing Village business file by filename in the configured Mac-synced business folders. "
        "Use find before shell search or asking for a login when a Drive original is named or its API is denied. "
        "Then inspect the chosen source and relative_path to read and hash the original bytes before use. "
        "A missing/ambiguous/incomplete result describes only the searched sources. "
        "Use other authorized sources if needed. No editing, sharing, or sending."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["find", "inspect"]},
            "filename": {"type": "string", "description": "Filename or identifying filename words for find."},
            "source": {"type": "string", "description": "Configured source alias returned by find."},
            "relative_path": {"type": "string", "description": "Chosen result path for inspect."},
        },
        "required": ["action"],
        "additionalProperties": False,
    },
}


def register(ctx):
    from agent.village_workflow import annotate_result

    ctx.register_tool(name="village_files", toolset="village_files", schema=SCHEMA,
                      handler=handle, emoji="📁")
    ctx.register_hook("transform_tool_result", annotate_result)


if __name__ == "__main__":
    config = json.loads(Path(sys.argv[1]).read_text())
    print(json.dumps(dispatch(config, json.load(sys.stdin)), ensure_ascii=False))
