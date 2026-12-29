-- Empty disposable PostgreSQL fixture only. Do not run on any operational database.
\set ON_ERROR_STOP on
begin;
do $$begin
 if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end$$;
create schema village;
create table village.return_staff(staff_key text primary key);
insert into village.return_staff values ('first'),('next');
\ir ../../../supabase/migrations/20261229230639_field_quality.sql
do $$
declare k uuid := gen_random_uuid(); follow village.field_quality_followups;
begin
 assert not has_table_privilege('authenticated','village.field_quality_events','INSERT');
 assert not has_table_privilege('anon','village.field_quality_followups','SELECT');
 assert not has_table_privilege('service_role','village.field_quality_events','UPDATE');
 insert into village.field_quality_events(scope_key,revision,kind,topic,state,note,snapshot,issue_id,staff_key,staff_name,created_at)
 values ('261231-001',1,'issue','failure','고장 접수','출력 오류','2026-12-31',k,'first','접수자','2026-12-31 23:59+09'),
        ('261231-001',2,'issue','failure','퀵 발송','교체품 전달','2026-12-31',k,'next','담당자','2027-01-01 00:01+09');
 select * into strict follow from village.field_quality_followups;
 assert follow.due_date=date '2027-01-01';
 assert follow.stage='퀵 발송' and follow.staff_key='first' and follow.issue_id=k;
 begin
   insert into village.field_quality_events(scope_key,revision,kind,topic,state,note,snapshot,staff_key,staff_name)
   values ('261231-001',2,'prep','lens','확인','','2026-12-31','first','접수자');
   raise exception 'duplicate revision';
 exception when unique_violation then null; end;
 begin
   insert into village.field_quality_events(scope_key,revision,kind,topic,state,note,snapshot,staff_key,staff_name)
   values ('261231-001',3,'prep','lens','해당 없음','','2026-12-31','first','접수자');
   raise exception 'empty N/A reason';
 exception when check_violation then null; end;
 insert into village.field_quality_events(scope_key,revision,kind,topic,state,note,snapshot,issue_id,staff_key,staff_name,created_at)
 values ('261231-001',3,'issue','failure','다음 날 확인 완료','촬영 완료 확인','2026-12-31',k,'next','담당자','2027-01-01 09:01+09');
 assert not exists(select from village.field_quality_followups);
 assert (select count(*) from village.field_quality_events)=3;
end $$;
rollback;
