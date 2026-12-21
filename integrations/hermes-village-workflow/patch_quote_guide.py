"""Update the two conflicting instructions without replacing learned skill content."""
from pathlib import Path

REF = "references/scoped-price-replies-and-partial-documents.md"
RULE = ("**할인 표시:** 할인은 품목으로 넣지 않는다. 거래 한정 승인율은 수동 견적의 "
        '`할인유형`에 백분율 문자열(예: `"15%"`)로 전달한다. 확인된 자격은 기존 유형을 쓴다. '
        "원래 단가와 무상 품목을 유지하고, 정가 소계·하단 할인율과 차감액·공급가·세액·합계를 검증한다.")
REPLACEMENTS = (
    ("- If no matching native discount exists,",
     "- Keep percentage discounts out of item rows, including review drafts. Use the approved percentage "
     "as the manual 할인유형 string, retaining unresolved items as pending. Never assign a qualification "
     "from the percentage alone. If the approved amount is missing from the discount summary, stop and "
     "correct the source before presenting the file."),
    ("- **Final quote with a trade-only percentage and no verified native category:**",
     "- **Trade-only percentage.** Keep only the rental items, including expressly free items at zero. "
     "Use the approved rate once in 할인유형. Reconcile any duration discount separately. Verify the "
     "original item subtotal, negative discount in the summary, supply, VAT and total in the rendered PDF. "
     "A matching total with a discount line in the item table fails verification. For an authorized private "
     "preview, sendEstimateManual with previewOnly=true returns the PDF and digest without customer delivery. "
     "Preserve the reservation. Show the complete file in Slack and apply the existing approval scope."),
)


def update(folder):
    result = {}
    for rel in ("SKILL.md", REF):
        path = Path(folder) / rel
        text = path.read_text()
        if rel == REF:
            for prefix, revised in REPLACEMENTS:
                if revised in text:
                    continue
                old, = [line for line in text.splitlines() if line.startswith(prefix)]
                text = text.replace(old, revised, 1)
        elif RULE not in text:
            anchor = "# Village official quote delivery\n"
            if text.count(anchor) != 1:
                raise ValueError("Quote skill header changed")
            text = text.replace(anchor, anchor + "\n" + RULE + "\n", 1)
        if rel == "SKILL.md" and len(text) >= 100000:
            old, = [line for line in text.splitlines() if line.startswith("Keep captions short and native labels/layout intact.")]
            text = text.replace(old, (
                "Keep captions brief and the original layout. Urgency or a waiver never skips first preview. "
                "[Room recovery](references/room-lookup-recovery-and-partner-discounts.md) · "
                "[Delivery](references/explicit-free-item-final-preview-and-send.md). "
                "Recover the exact approved PDF if missing. Verify recipient, period, items, discounts and totals. "
                "Never substitute an older file or treat a generic follow-up as approval of new terms. "
                "Verify file and text separately, then attach that PDF to the originating thread. "
                "[Readback](references/resume-final-quote-artifact-and-delivery.md)."
            ), 1)
        result[path] = text
    return result
