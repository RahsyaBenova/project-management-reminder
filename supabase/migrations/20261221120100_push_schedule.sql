create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create or replace function focus_event_kit.dispatch_push(check_connection boolean default false)
returns bigint language plpgsql set search_path = pg_catalog as $$
declare ticket uuid;
begin
  delete from focus_event_kit.push_ticks where created_at < now() - interval '5 minutes';
  if not check_connection and not exists(select 1 from focus_event_kit.push_devices) then return null; end if;
  insert into focus_event_kit.push_ticks default values returning token into ticket;
  return net.http_post(
    url := 'https://project-management-reminder.vercel.app/events/api/push-dispatch',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || ticket),
    body := '{}'::jsonb, timeout_milliseconds := 55000
  );
end $$;
revoke all on function focus_event_kit.dispatch_push(boolean) from public, anon, authenticated, service_role;
select cron.schedule('focus-event-kit-dispatch','* * * * *','select focus_event_kit.dispatch_push()');
select cron.schedule('focus-event-kit-cleanup','10 3 * * *',$job$delete from focus_event_kit.push_receipts where created_at < now() - interval '10 days'$job$);
