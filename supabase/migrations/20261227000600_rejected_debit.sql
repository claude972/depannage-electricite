begin;
-- Only before binding an intent. The same row locks and order as record_artisan_debit
-- make a simultaneous successful binding win or cause the binding to return no row.
create function public.fail_unbound_artisan_debit(p_attempt uuid)
returns void language plpgsql security definer set search_path='' as $$
declare d public.artisan_dues;
begin
 select * into strict d from public.artisan_dues where id=(select due_id from public.artisan_debit_attempts where id=p_attempt) for update;
 if d.status <> 'processing' then return; end if;
 update public.artisan_debit_attempts set status='failed',checked_at=now(),finished_at=now()
 where id=p_attempt and status='processing' and intent_id is null;
 if found then update public.artisan_dues set status='failed' where id=d.id; end if;
end $$;
revoke all on function public.fail_unbound_artisan_debit(uuid) from public,anon,authenticated;
grant execute on function public.fail_unbound_artisan_debit(uuid) to service_role;
commit;
