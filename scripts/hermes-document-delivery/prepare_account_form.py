#!/usr/bin/env python3
"""Prepare an already reviewed Sookmyung account form using the designated local seal."""

import argparse
import hashlib
import json
import os
from datetime import datetime
from pathlib import Path
import pwd
import re
import tempfile
from zoneinfo import ZoneInfo

import pymupdf


DRIVE_SEAL = Path(
    "Library/CloudStorage/GoogleDrive-village.6k@gmail.com/"
    "내 드라이브/증빙자료/빌리지_대표_도장.png"
)
SEAL_SHA256 = "069b872faf798cb0597a752da4d074403d269aa4ab2db6f7d2d74f64bcf6d768"


class FormError(ValueError):
    pass


def designated_seal(host_home):
    seal = host_home / DRIVE_SEAL
    try:
        if seal.resolve() != host_home.resolve() / DRIVE_SEAL:
            raise FormError("seal_unexpected_location")
        with seal.open("rb") as original:
            data = original.read(128 * 1024)
    except OSError as exc:
        raise FormError("seal_unavailable") from exc
    if not data.startswith(b"\x89PNG\r\n\x1a\n") or hashlib.sha256(data).hexdigest() != SEAL_SHA256:
        raise FormError("seal_identity_mismatch")
    return data


def find_placement(page):
    extracted = page.get_text()
    text = "".join(extracted.split())
    required = (
        "입금계좌(신규,변경)신청서",
        "교내제출부서/연락처:",
        "상호빌(BILL.)(인)",
        "신청인감은세금계산서(영수증)의인감과동일하여야합니다.",
    )
    dates = page.search_for("년 월 일")
    seals = page.search_for("(인)")
    if not all(label in text for label in required) or len(dates) != 1 or len(seals) != 1:
        raise FormError("unsupported_or_already_signed_form")
    if re.search(r"\d{4}\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일", extracted):
        raise FormError("unsupported_or_already_signed_form")
    department_labels = page.search_for("교내 제출부서/연락처")
    if len(department_labels) != 1:
        raise FormError("unsupported_form_layout")
    label = department_labels[0]
    value_box = pymupdf.Rect(label.x1, label.y0 - 2, page.rect.x1, label.y1 + 2)
    value = "".join(page.get_textbox(value_box).split()).lstrip(":")
    if not re.fullmatch(r"[^\d:]+\d{2,3}-\d{3,4}-\d{4}", value):
        raise FormError("missing_school_department_or_phone")
    date, seal = dates[0], seals[0]
    if not 0 < date.y0 < seal.y0 < page.rect.height - 24 or page.rotation:
        raise FormError("unsupported_form_layout")
    if any(pymupdf.Rect(image["bbox"]).intersects(seal) for image in page.get_image_info()):
        raise FormError("unsupported_or_already_signed_form")
    return date, seal


def render_signed(doc, seal_bytes, date_text):
    page = doc[0]
    date, seal = find_placement(page)
    page.add_redact_annot(date, fill=(1, 1, 1), cross_out=False)
    page.apply_redactions(images=0, graphics=0)
    font = pymupdf.Font("cjk")
    size = 11
    date_x = (date.x0 + date.x1 - font.text_length(date_text, fontsize=size)) / 2
    page.insert_font(fontname="accountDate", fontbuffer=font.buffer)
    page.insert_text((date_x, date.y1 - 2), date_text, fontsize=size, fontname="accountDate")
    center = (seal.x0 + seal.x1) / 2 + 2
    y = (seal.y0 + seal.y1) / 2
    page.insert_image(pymupdf.Rect(center - 19, y - 19, center + 19, y + 19), stream=seal_bytes)
    doc.subset_fonts()
    final = doc.tobytes(garbage=3, deflate=True)
    with pymupdf.open(stream=final, filetype="pdf") as verified:
        if date_text not in verified[0].get_text() or not verified[0].get_images():
            raise FormError("signed_pdf_verification_failed")
    return final


def prepare(source, document_root, host_home, date_text):
    source = source.resolve()
    if not source.is_relative_to(document_root.resolve()) or source.suffix.lower() != ".pdf":
        raise FormError("source_outside_private_document_workspace")
    target = source.with_name(source.stem.removesuffix("_날인전") + "_날인본.pdf")
    if target.exists():
        raise FormError("signed_pdf_already_exists")
    with pymupdf.open(source) as doc:
        if not doc.is_pdf or doc.needs_pass or len(doc) != 1:
            raise FormError("unsupported_or_already_signed_form")
        final = render_signed(doc, designated_seal(host_home), date_text)
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".account-form-", suffix=".pdf") as draft:
        draft.write(final)
        draft.flush()
        try:
            os.link(draft.name, target)
        except FileExistsError as exc:
            raise FormError("signed_pdf_already_exists") from exc
    return target, hashlib.sha256(final).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Reviewed unsigned PDF in the private document workspace")
    source = parser.parse_args().source
    hermes_home = Path(__file__).resolve().parents[1] / "hermes-root"
    host_home = Path(pwd.getpwuid(os.getuid()).pw_dir)
    now = datetime.now(ZoneInfo("Asia/Seoul"))
    date_text = f"{now.year}년 {now.month}월 {now.day}일"
    try:
        target, checksum = prepare(
            source, hermes_home / "village-documents/customer-request-docs", host_home, date_text
        )
    except (FormError, pymupdf.FileDataError, OSError) as exc:
        reason = str(exc) if isinstance(exc, FormError) else "source_or_output_unavailable"
        print(json.dumps({"status": "blocked", "reason": reason}))
        return 1
    print(json.dumps({"status": "prepared", "file": str(target), "sha256": checksum, "date": date_text}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
