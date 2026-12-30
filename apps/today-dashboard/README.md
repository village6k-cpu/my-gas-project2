# Today Dashboard

## Work Orchestrator v2 Heybilli inbox flag

- The authenticated Heybilli owner inbox backed by `work_items_v2` is the default, including when `WORK_ORCHESTRATOR_V2_DASHBOARD_ENABLED` is unset. Set the variable to exactly `0` only for an explicit legacy rollback.
- The v2 `GET /api/follow-ups` inbox and versioned `PATCH /api/follow-ups` actions are available only after the server verifies the Heybilli user session.
- `SUPABASE_SERVICE_ROLE_KEY` is required while the v2 inbox is active. It remains server-only; the browser bundle must not contain it through `NEXT_PUBLIC_*`, direct props, or API responses, and the anonymous key is never a fallback for v2 reads or actions.

## Kakao Hermes automation audit

- The authenticated read-only `GET /api/automation-audit` route backs the fourth `자동처리` tab with immutable `kakao_automation_audit_events` rows. It is separate from `work_items_v2` and exposes no work-item or business mutation action.
- `SUPABASE_SERVICE_ROLE_KEY` is required on the server for this route. The anonymous key is never a fallback, and raw conversations, phone numbers, secrets, model logs, stack traces, and arbitrary receipts are not returned.
- The tab shows only externally proven Kakao Hermes effects and a content-free projection-delay indicator. Audit projection retries never repeat Hermes, GAS, DOM, document, or customer-send work.

## 반납 담당과 인수인계

- 반납 카드에서 로그인한 직원과 거래 담당자를 구분한다. 담당자가 없으면 직원은 직접 맡을 수 있고, 대표는 등록된 직원을 지정할 수 있다. 현재 담당자와 대표만 사유를 남겨 인계할 수 있다.
- 운영 명부는 `village.return_staff`에 관리한다. 인증된 직원의 Supabase 사용자 ID를 등록하고, 근무 알림 프로그램의 직원 키와 같은 키를 사용한다. 직원이 입력한 표시 이름과 이메일을 권한 판단에 쓰지 않는다. 대표 계정은 관리 권한을 가지며 자동 배정 대상에서는 제외한다.
- `village.return_ownership`에 거래별 순서, 전후 담당자, 변경자, 시각, 사유를 추가한다. 근무 시작 시 임시 배정된 거래는 최초 구성품 반납 검수, 수량 저장, 반납완료 시 실제 직원으로 확정한다. 수동 지정과 인수인계는 이후 검수로 덮어쓰지 않는다. 고객 조회 경로에는 직원 명부나 인계 내용을 노출하지 않는다.
- SQL 검증은 격리된 테스트 DB에서만 수행한다. `test/return-ownership.sql`은 가상 계정과 거래를 사용하는 롤백 테스트다. 거래명·계정 ID·인증 정보는 저장소에 넣지 않는다.
