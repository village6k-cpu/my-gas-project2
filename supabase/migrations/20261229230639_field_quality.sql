-- 점검·고장 이력은 원장과 독립적으로 추가만 허용한다. 인증된 서버가 직원 명부를 대조한다.
create table village.field_quality_events (
  scope_key text not null,
  revision integer not null check (revision > 0),
  kind text not null check (kind in ('prep', 'shop', 'issue')),
  topic text not null check (length(topic) between 1 and 40),
  state text not null,
  note text not null default '' check (length(note) <= 400),
  snapshot text not null check (length(snapshot) between 10 and 64),
  issue_id uuid,
  staff_key text not null references village.return_staff(staff_key),
  staff_name text not null check (length(trim(staff_name)) between 1 and 40),
  created_at timestamptz not null default clock_timestamp(),
  primary key (scope_key, revision),
  check (case when kind='shop' then scope_key ~ '^shop:[0-9]{4}-[0-9]{2}-[0-9]{2}$'
              else scope_key ~ '^[0-9]{6}-[0-9]{3}$' end),
  check (case when kind='issue' then
            issue_id is not null and length(trim(note)) >= 2 and
            state in ('고장 접수','교체 장비 준비','퀵 발송','근처 대여점 연결','진행 안내','촬영 재개 확인','다음 날 확인 완료')
          else issue_id is null and (state in ('확인','취소') or
            (kind='prep' and state='해당 없음' and length(trim(note)) >= 2)) end)
);
create index field_quality_issues_idx on village.field_quality_events (issue_id, revision desc)
  where kind='issue';
alter table village.field_quality_events enable row level security;
revoke all on village.field_quality_events from public, anon, authenticated, service_role;
grant select, insert on village.field_quality_events to service_role;

-- 접수한 직원에게 그날부터 노출한다. 진행 기록을 추가해도 다음 날 기한은 밀리지 않는다.
create view village.field_quality_followups with (security_invoker=true) as
select opened.scope_key as trade_id, opened.staff_key, opened.issue_id,
       opened.created_at as opened_at,
       (opened.created_at at time zone 'Asia/Seoul')::date + 1 as due_date,
       latest.state as stage, latest.note, latest.created_at as updated_at
from village.field_quality_events opened
cross join lateral (
  select state, note, created_at from village.field_quality_events ev
  where ev.kind='issue' and ev.issue_id=opened.issue_id and ev.scope_key=opened.scope_key
  order by ev.revision desc limit 1
) latest
where opened.kind='issue' and opened.state='고장 접수' and latest.state<>'다음 날 확인 완료';
revoke all on village.field_quality_followups from public, anon, authenticated;
grant select on village.field_quality_followups to service_role;
notify pgrst, 'reload schema';
