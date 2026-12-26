-- pg_cron keeps one row per run and never removes any: with jobs running every minute the table (and every
-- backup of it) grows without end. Seven days are enough to diagnose. The extension already grants DELETE on
-- its history under row security, so the job only ever sees the runs of its own owner.
begin;
do $$
declare name_ constant text='depannage_cron_history_v1';command_ constant text='delete from cron.job_run_details where coalesce(end_time,start_time) < now() - interval ''7 days'';';job_ record;n integer;
begin
 if current_user<>'postgres' or to_regclass('cron.job')is null or to_regprocedure('cron.schedule(text,text,text)')is null then
  raise exception 'Cron history retention requires the application pg_cron scheduler and postgres installer'using errcode='P0001';end if;
 if has_schema_privilege('anon','cron','USAGE')or has_schema_privilege('authenticated','cron','USAGE')then raise insufficient_privilege;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('scheduler:cron-history:'||current_database()||':'||current_user,0))then raise lock_not_available;end if;
 select count(*)into n from cron.job where jobname=name_ and username=current_user;
 if n=0 then perform cron.schedule(name_,'17 7 * * *',command_);elsif n<>1 then raise exception 'Cron history scheduler collision'using errcode='P0001';end if;
 select *into job_ from cron.job where jobname=name_ and username=current_user;
 if not found or job_.command is distinct from command_ or job_.schedule is distinct from '17 7 * * *'or job_.database is distinct from current_database()or job_.active is distinct from true then raise exception 'Incompatible cron history scheduler target'using errcode='P0001';end if;
end;$$;
commit;
