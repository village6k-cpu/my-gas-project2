-- A session listener avoids replication polling. Publish only the opaque UUID.
alter publication supabase_realtime drop table village.terminal_revision_checks;
create function village.notify_terminal_revision() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  perform pg_notify('village_terminal_revision',new.id::text);
  return null;
end $$;
revoke all on function village.notify_terminal_revision() from public,anon,authenticated;
create trigger terminal_revision_insert after insert on village.terminal_revision_checks
  for each row execute function village.notify_terminal_revision();
