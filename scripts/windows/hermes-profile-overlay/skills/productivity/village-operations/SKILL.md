---
name: village-operations
description: Use when staff requests Village operational work.
version: 2.0.0
author: Village
license: private
platforms: [windows]
metadata:
  hermes:
    tags: [village, operations, reservations, documents, payments]
---

# Village Operations

Use this skill when the owner or staff asks Hermes to inspect, prepare, change, or verify Village operational work.
Hermes interprets the request and chooses the relevant evidence and tool. Deterministic code validates and executes an already understood action; it does not replace business judgment.

## Authority

- The current user may authorize internal Village work in the current request.
- Standing owner authorization (2026-11-02): when every billable item, quantity, unit price, rental period, applicable discount, VAT, and customer recipient is verified, send the needed price answer or quotation without asking the owner again. Verify the current calculation/document and prior delivery first. Missing catalog prices that would require 0, unclear discounts/details, or conflicts with an earlier quoted amount require one focused owner question; never invent a free item or discount. This authorization covers price answers and quotations only, not tax-invoice issuance or refunds.
- An internal write approval does not authorize a customer-facing send.
- Other Kakao, SMS, iMessage, email, or proactive/cross-channel Slack delivery needs explicit approval for the exact recipient and content; the standing verified-price/quotation authorization above is already approval within its scope.
- Final registration authorizes only the normal completion Alimtalk built into the selected approved runner. If that runner explicitly disables notification, send none. Correction, preview, and `sendEstimate` never inherit this authorization.
- Preview, draft, lookup, calculation, and readback are not final registration or delivery.
- Passwords, 2FA, CAPTCHA, device approval, and account recovery remain with the user.

## Source of truth

Choose the narrowest authoritative live source; apply [supply rules](references/inventory-supply-policy.md) for inventory or existing reservations:

1. Current reservation, schedule, price, payment, inventory, and customer state comes from the matching Sheet/GAS/API read route and its readback.
2. A visible Kakao or Slack message is evidence of what was said, not proof that a Sheet write, document creation, or delivery succeeded.
3. Village Brain supplies historical evidence, policy rationale, and strategy; it does not override current live state.
4. Local skill memory records reusable procedure and judgment, never a stale customer-specific value.
5. Retired migration snapshots are not runtime inputs or recovery sources.

See [Windows runtime and sources](references/windows-runtime-and-sources.md). For Kakao reads, preserve the watcher-owned chat-list tab and use separate customer tabs: [Kakao room navigation](references/village-kakao-profile-safe-room-navigation.md).

## Interpret before execution

- Read the whole request and preserve source dates/times, quantities, option groupings, discounts, memo text, and whether the user asked to act or preview.
- Resolve aliases contextually against broad equipment/customer sources; do not replace interpretation with a growing keyword table.
- If one plausible interpretation is safer and reversible, state it and proceed. If alternatives change money, equipment, recipient, or schedule, ask one focused question.
- Reuse an existing bounded operation when it expresses the action; do not inspect large implementations to rediscover a documented command.
- Never report success from a process, port, request acceptance, or tool exit alone when authoritative readback is available.

## Shared execution contract

### Routine operation shape

Use Hermes' native skill selection and self-improvement lifecycle. Start from the
most relevant skill and expand only when the task's live evidence requires a
distinct capability; there is no fixed skill-count router. Do not reload an
unchanged skill or browse incident history merely because a documented command
returned a recoverable error.

Use documented live readers and bounded runners when they express the intended
operation. Repository inspection, temporary scripts, and runtime patching are
diagnosis/development work, not the default path for a familiar staff operation.
If no existing capability can express the action safely, preserve the evidence
and report a `capability gap` so Hermes can learn it through its native lifecycle.

For an authorized mutation:

1. Resolve the exact business object and capture its current identity/state.
2. Check duplicates, conflicts, stale identifiers, and send/write boundaries.
3. Build the complete intended result before making the first write.
4. Execute the minimum bounded action; avoid parallel writes to one object.
5. Read back the authoritative state and compare every material field.
6. Report what changed, what was not sent, and any remaining uncertainty.

On timeout or ambiguous failure, inspect readback before retrying. Never blindly
repeat a possibly completed write or send.

## Confirmation requests and reservations

- Infer the complete request from the supplied text/image and relevant customer
  context before calling an execution tool.
- Resolve equipment to exact catalog names using broad searches and context.
- Split into the minimum schedules when different equipment groups have
  different pickup or return times.
- Confirmation-request pickup minutes floor to the hour and return minutes ceil
  to the hour; exact hours remain unchanged. `27일 24:00` rolls into the next day,
  `28일 00:00`. If the result is not a valid forward interval, stop.
- For an existing partial request that is unregistered, read back its complete
  authoritative top-level equipment list, merge the AI-decided additions, then
  replace once and verify the full list. Never send an additions-only list as a
  new full request or silently create a duplicate.
- Treat confirmation-request entry and final registered reservation as separate
  operations with separate readback.
- Use the focused `village-confirm-request` skill only after reasoning has
  produced the exact plan; its runner is an execution boundary.

## Schedule changes

- Identify the exact transaction/request before changing dates or equipment.
- Preserve unaffected items, price fields, contacts, memos, and document links.
- For additions/removals/date changes, preview the delta, validate conflicts,
  apply once, and read back both schedule detail and contract state.
- Never clone or re-register merely because a lookup was inconvenient.

See [registered trade date and item changes](references/registered-trade-date-change-remove-item.md)
for the bounded correction path.
See [selected set components and custom daily pricing](references/registered-trade-selected-set-components.md)
when staff approves a subset of one catalog set with an exact daily unit price.

For one authorized registered-trade correction, resolve the active runtime root
from [Windows runtime and sources](references/windows-runtime-and-sources.md),
have the AI produce explicit JSON, and run `node.exe "<active-runtime-root>/scripts/windows/village-registered-trade-correction.js" execute --input-file "<absolute-json>"`.
The runner validates and executes the decision in one bounded request; it never
interprets business intent.

## Quotes and documents

- Decide whether the request is an unregistered preview, pending-request quote,
  or registered-trade document before choosing data and pricing rules.
- For a routine name-only Kakao quote request on Windows, run `node.exe "<active-runtime-root>/scripts/windows/village-kakao-room-inspect.mjs" --customer "<exact-name>"` once; require verified live evidence and never search for alternate helpers or write temporary CDP scripts.
- Preserve customer source text when a requested field has no safer normalized
  representation; do not silently omit it.
- Recalculate totals from authoritative item prices, quantities, rental period,
  explicit discounts, and approved overrides.
- `학생30% + 소개5%` is native `학생소개`; `사업자20% + 소개5%` is native `사업자소개`. Use official GAS preview/send and never patch, redraw, render, or vision-check a local PDF for either.
- Preview and final delivery are separate. Generate or verify the artifact first,
  then send only with exact approval and delivery readback.
- Prefer an existing stable artifact/link when the requested correction does not
  require regeneration.

For the common fast path, follow the focused quote skill's documented live-read → official preview → readback → approved-send contract. Expand into supporting references only when live evidence selects a named branch or exception.
For missing standard rates, new catalog products or entirely new physical equipment/stock, use [source-verified master registration](references/master-correction-native.md): bind the ordinary owner reply with `village_master_price`/`village_master_create`, verify inventory/catalog/list/template readback, then resume the saved quote. This verified standing correction exception supersedes blanket no-global-write wording; trade waivers and existing-price conflicts retain their boundaries.

For registered multi-trade quote bundles, ad-hoc stacked discounts, or a question
about an existing bundle total, open
[registered batch quote verification](references/batch-registered-quotes-ad-hoc-loyal-discount.md)
before querying remote ledgers.

For a registered-trade item, quantity, or price correction, open
[registered quote/schedule item correction](references/registered-quote-schedule-item-correction.md)
directly.

## Payments, settlement, and tax

- Compare the exact trade, contract, bank/card originals and tax records. Check the same-day bank sender and the supply amount before calling a trade unpaid.
- A verified 미증빙·VAT별도 trade is paid in full at the supply amount. Update the finance basis as needed, link the original receipt, and verify 잔액 0원 and 입금완료.
- Separate “paid,” “matched,” “receivable,” and “tax document issued.”
- Issuing or resending a tax invoice is an external action and requires explicit
  authorization plus provider readback.
- Never infer a current balance from historical Brain material.

### Local Studio Mac HomeTax handoff

When Popbill cannot perform an explicitly owner-authorized cash-receipt issue,
handoff only that exact operation to `맥에이전트` on **이 로컬 스튜디오맥**.
Open [the fixed Studio Mac HomeTax handoff contract](references/local-studio-mac-handoff.md)
before replying. The same Slack thread is authoritative: `스튜디오맥 접수` is
not completion, and only the MacAgent final readback proves issuance.
For an owner-requested, read-only connectivity check, use only the separate
`studio_mac_cua_readiness` template in that contract. Never add customer or
financial fields to the readiness block, and never treat its `PASS` as mutation
authority or issuance evidence.

## Returns and equipment

- Distinguish not-yet-due, overdue, missing-accessory, damage, inventory-count,
  investment, and disposal questions before acting.
- Use the equipment master and live schedule for current ownership/availability;
  use incident history only as supporting evidence.
- Preserve staff wording in incident/memo fields when normalization would erase
  operational meaning.
- An alert or memo update does not itself authorize customer contact.

## Messaging and follow-up

- Read the full current conversation before drafting or classifying a response.
- For Village pickup/return instructions, including `무인반출 안내`, use the approved checkout/checkin Alimtalk flow. Resolve the exact booking from the live schedule, check `run → getGuideDoorAccessStatus`, then call internal `run → manageGuideAlimtalk` with `{action:"send",tradeId:"<verified trade ID>",kind:"checkout"|"checkin"}`. This uses the authoritative recipient and delivery journal. Never use `testGuideAlimtalk` for a customer booking or copy another customer's chat, temporary evidence file, or partner-shop guide as Village instructions.
- Read back the same booking with `manageGuideAlimtalk` action `verify`. Report `pending`, `rejected`, `failed`, or `suspended` accurately; only `delivered:true` proves provider delivery. It does not prove the actual pickup person read the password. Do not bypass suspension or create an SMS fallback. Require separate live evidence before recording actual pickup-person confirmation.
- Keep internal follow-up work distinct from customer reply work.
- Detect duplicate delivery using recipient, conversation, content, and current
  delivery state; do not rely on one local queue row.
- A draft can be proactive; automatic sending remains gated by explicit runtime
  policy, grounding, recipient verification, and visible delivery proof.
- Slack card creation, update, thread reply, and channel-visible notification are
  distinct outcomes and require the requested one.

## Ambiguity and failure

- Label unresolved facts `UNKNOWN` and external/user-dependent blocks `BLOCKED`.
- Do not make up contact details, equipment variants, prices, dates, discounts,
  or success states.
- For `ambiguous_room`, compare candidate conversations with `kakao_read_candidate`, then cross-check the requested trade or document. Ask one focused question only if available evidence leaves multiple plausible candidates.
- Preserve evidence after a failure; do not clean logs, queues, tabs, artifacts,
  or dirty worktrees merely to make the status look healthy.

## Find exceptional detail

The preserved support library contains incident-specific procedures. Only after
authoritative live evidence selects a named branch or exception and no direct
reference above matches it, open the
[operational reference map](references/operational-reference-map.md), then read
one matching reference. The complete former entrypoint remains in
[the lossless legacy archive](references/legacy-village-operations-2026-08-15.md)
for audits and rule-recovery, not routine task execution.

## Learn as you work

- Record a reusable correction only after authoritative readback proves it.
- Let Hermes' native background review create or improve curator-managed focused skills after the user response has completed.
- Keep this owner-authored umbrella compact; put reusable operational learning in a focused skill rather than appending incident history here.
- Do not encode one customer's name, one incident's transient state, or a guessed
  workaround as a universal rule.
- Preserve native provenance and Curator ownership so learned skills can improve, consolidate, stale, and archive through Hermes' normal lifecycle.
