-- Scheduled jobs: what was missing around them.
--   1. The two jobs that only write in-app notifications (deadline reminders, personal payment
--      reminders) were created inactive « until the hosted recipe » and nothing ever activated them.
--      activate_internal_reminder_jobs() does it, safely and as many times as wanted; the server
--      script calls it after the migrations. The external dispatch job is deliberately left alone.
--   2. scheduled_jobs_status(): what the administration needs to see (name, active, last result).
--   3. A daily purge of purely technical history (scheduler runs, per-minute action counters).
--   4. A purge of personal data by retention period, ready but empty: no period, no deletion.
begin;

-- 1 --------------------------------------------------------------------------------------------
-- Only our own jobs, in this database, and only if their command is exactly the reviewed one.
create function public.activate_internal_reminder_jobs() returns jsonb
language plpgsql security definer set search_path='' as $$
declare job_ record; result jsonb='[]'::jsonb; changed boolean;
begin
 if to_regclass('cron.job') is null then raise exception 'The application scheduler is not installed' using errcode='P0001'; end if;
 for job_ in select j.jobid,j.jobname,j.active from cron.job j
  join (values ('depannage_operational_reminders_v1','select public.emit_due_operational_reminders(100);'),
               ('depannage_personal_payment_reminders_v1','select public.emit_due_payment_reminders(20);')) expected(name,command)
   on expected.name=j.jobname and expected.command=j.command
  where j.username=current_user and j.database=current_database() and j.schedule='* * * * *' order by j.jobname loop
  changed=false;
  if not job_.active then
   if to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') is null then
    raise exception 'The scheduler cannot activate a job (cron.alter_job is missing)' using errcode='P0001';
   end if;
   execute 'select cron.alter_job(job_id := $1, active := true)' using job_.jobid;
   changed=true;
  end if;
  result=result||jsonb_build_object('name',job_.jobname,'active',true,'changed',changed);
 end loop;
 if jsonb_array_length(result)<>2 then
  raise exception 'Internal reminder jobs not found as reviewed (% of 2): nothing else was changed',jsonb_array_length(result) using errcode='P0001';
 end if;
 return result;
end; $$;
revoke all on function public.activate_internal_reminder_jobs() from public,anon,authenticated,service_role;

-- 2 --------------------------------------------------------------------------------------------
create function public.scheduled_jobs_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if to_regclass('cron.job') is null then return '[]'::jsonb; end if;
 if to_regclass('cron.job_run_details') is not null then
  execute $q$
   select coalesce(jsonb_agg(jsonb_build_object('name',j.jobname,'schedule',j.schedule,'active',j.active,
    'last_status',d.status,'last_end',d.end_time,'last_message',left(d.return_message,200)) order by j.jobname),'[]'::jsonb)
   from cron.job j left join lateral (
    select r.status,r.end_time,r.return_message from cron.job_run_details r where r.jobid=j.jobid order by r.runid desc limit 1) d on true
   where j.username=current_user and j.jobname like 'depannage\_%' $q$ into result;
 else
  select coalesce(jsonb_agg(jsonb_build_object('name',j.jobname,'schedule',j.schedule,'active',j.active,
   'last_status',null,'last_end',null,'last_message',null) order by j.jobname),'[]'::jsonb) into result
  from cron.job j where j.username=current_user and j.jobname like 'depannage\_%';
 end if;
 return result;
end; $$;
revoke all on function public.scheduled_jobs_status() from public,anon,authenticated,service_role;
grant execute on function public.scheduled_jobs_status() to service_role;

-- 3 --------------------------------------------------------------------------------------------
-- Scheduler history older than 14 days and action counters older than 2 days (the limit only reads
-- the current minute). A refusal on the scheduler's own table is reported, never fatal.
create function public.purge_technical_history() returns jsonb
language plpgsql security definer set search_path='' as $$
declare counters bigint; runs bigint; history text='absent';
begin
 delete from public.action_limits where window_start<now()-interval '2 days';
 get diagnostics counters=row_count;
 if to_regclass('cron.job_run_details') is not null then
  begin
   execute 'delete from cron.job_run_details where end_time<now()-interval ''14 days''';
   get diagnostics runs=row_count;
   history='purged';
  exception when insufficient_privilege then history='refused';
  end;
 end if;
 return jsonb_build_object('action_limits',counters,'job_run_details',coalesce(runs,0),'history',history);
end; $$;
revoke all on function public.purge_technical_history() from public,anon,authenticated,service_role;

-- 4 --------------------------------------------------------------------------------------------
-- One row per category once the owner has decided its period. No row, or a null period: kept.
create table public.data_retention_settings (
 category text primary key check(category in ('notifications','closed_callback_requests','request_drafts')),
 retention_days integer check(retention_days between 1 and 3650),
 updated_at timestamptz not null default now()
);
alter table public.data_retention_settings enable row level security;
revoke all on public.data_retention_settings from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.data_retention_settings to service_role;

create function public.purge_expired_personal_data() returns jsonb
language plpgsql security definer set search_path='' as $$
declare setting record; n bigint; result jsonb='{}'::jsonb;
begin
 for setting in select category,retention_days from public.data_retention_settings where retention_days is not null order by category loop
  if setting.category='notifications' then
   delete from public.notifications where created_at<now()-make_interval(days=>setting.retention_days);
  elsif setting.category='closed_callback_requests' then
   -- The phone number of a callback request, once the request is closed.
   delete from public.public_callback_requests where closed_at is not null and closed_at<now()-make_interval(days=>setting.retention_days);
  elsif setting.category='request_drafts' then
   -- The copy of a submitted request kept for retries: the key stays, its content goes.
   update public.intervention_request_keys set payload='{}'::jsonb
    where created_at<now()-make_interval(days=>setting.retention_days) and payload<>'{}'::jsonb;
  else continue;
  end if;
  get diagnostics n=row_count;
  result=result||jsonb_build_object(setting.category,n);
 end loop;
 return result;
end; $$;
revoke all on function public.purge_expired_personal_data() from public,anon,authenticated,service_role;

create function public.run_daily_purge() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 return jsonb_build_object('technical',public.purge_technical_history(),'personal',public.purge_expired_personal_data());
end; $$;
revoke all on function public.run_daily_purge() from public,anon,authenticated,service_role;

-- Daily, at 03:17 in Martinique (07:17 UTC). Same installer rules as the other application jobs.
do $$
declare name_ constant text='depannage_daily_purge_v1';command_ constant text='select public.run_daily_purge();';cadence_ constant text='17 7 * * *';job_ record;n integer;
begin
 if current_user<>'postgres' or to_regclass('cron.job')is null or to_regprocedure('cron.schedule_in_database(text,text,text,text,text,boolean)')is null then
  raise exception 'The daily purge requires the application pg_cron scheduler and postgres installer'using errcode='P0001';end if;
 if has_schema_privilege('anon','cron','USAGE')or has_schema_privilege('authenticated','cron','USAGE')then raise insufficient_privilege;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('scheduler:daily-purge:'||current_database()||':'||current_user,0))then raise lock_not_available;end if;
 select count(*)into n from cron.job where jobname=name_ and username=current_user;
 if n=0 then
  perform cron.schedule_in_database(name_,cadence_,command_,current_database(),active:=true);
 elsif n<>1 then raise exception 'Daily purge scheduler collision'using errcode='P0001';end if;
 select *into job_ from cron.job where jobname=name_ and username=current_user;
 if not found or job_.command is distinct from command_ or job_.schedule is distinct from cadence_ or job_.database is distinct from current_database()or job_.active is distinct from true or job_.nodename is distinct from 'localhost'or job_.nodeport is distinct from inet_server_port()then raise exception 'Incompatible daily purge scheduler target'using errcode='P0001';end if;
end;$$;

commit;
