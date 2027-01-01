create or replace function village.service_observe(p_id uuid,p_version int,p_source text,p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare why text; x record;
begin
 perform 1 from village.service_tasks where id=p_id and version=p_version for update;
 if not found then return false; end if;
 select * into x from village.service_observations where id=p_id and version=p_version and source=p_source;
 if not found then return false; end if;
 why:=case
   when x.origin='work' and p_reason='outgoing' then '대화 복구 후 빌리지 발신 안내 확인'
   when x.origin='channel' and p_reason='answered' then '동일 문의에 대한 카톡 답변 확인'
   when x.origin='promise' and p_reason='conditional' then '고객이 먼저 자료를 보내야 하는 조건부 안내'
   when x.origin='channel' and p_reason='notice' and x.title='고객 답변 확인' then '별도 질문 없는 인사 또는 반납 통보 확인'
   when x.origin='promise' and p_reason='conditional_return' then '장비 이상 시에만 연락하는 안내 · 반납 검수 별도'
   when x.origin='promise' and p_reason='confirmed_reply' then '동일한 예약 문의에 대한 확답 발신 확인 · 예약 등록 별도'
   when x.origin in ('promise','channel') and p_reason='replay' then '같은 대화가 다시 수집된 기록'
 end;
 if why is null then return false; end if;
 update village.service_tasks set lane='archive',assigned=null,proof=why,version=version+1,changed=now()
 where id=p_id and version=p_version;
 if not found then return false; end if;
 insert into village.service_activity(task_id,actor,event,note) values(p_id,'system','auto_archive',why);
 return true;
end $$;
revoke all on function village.service_observe(uuid,int,text,text) from public,anon,authenticated;
grant execute on function village.service_observe(uuid,int,text,text) to service_role;
