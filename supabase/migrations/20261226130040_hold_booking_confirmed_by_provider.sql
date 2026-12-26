-- Card hold: the dossier was created only when the customer's browser came back from the payment
-- page. A customer who closed the page kept an authorization on the card and no dossier. The trusted
-- server now confirms the booking when the provider reports the completed page (after reading the
-- authorization itself at the provider), or frees the authorization when the booking can no longer
-- be created. Same writer and same locks as the browser path: whichever comes first wins, the other
-- finds the dossier already created.
begin;

create function public.confirm_authorized_phone_booking(p_actor uuid,p_request_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare b public.phone_booking_requests;
 old_sub text=current_setting('request.jwt.claim.sub',true); old_claims text=current_setting('request.jwt.claims',true);
begin
 if p_actor is null or p_request_id is null then raise invalid_parameter_value; end if;
 select * into b from public.phone_booking_requests where actor_id=p_actor and request_id=p_request_id;
 if not found then raise no_data_found; end if;
 if b.method<>'card_hold' then raise insufficient_privilege; end if;
 if b.intervention_id is not null then return 'confirmed'; end if;
 if b.status in('cancelled','cancelling') then return 'cancelled'; end if;
 -- The existing writer runs exactly as the booking's own customer (ownership, verified contact,
 -- fresh authorization, quota, locks); the caller's claims are restored whatever happens.
 perform set_config('request.jwt.claim.sub',p_actor::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',p_actor,'role','authenticated')::text,true);
 perform public.submit_phone_booking(p_request_id);
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 return 'confirmed';
exception when others then
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 raise;
end; $$;
revoke all on function public.confirm_authorized_phone_booking(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.confirm_authorized_phone_booking(uuid,uuid) to service_role;

-- Service variant of begin_phone_booking_cancel: durably blocks submission before the server frees
-- the authorization at the provider. Never touches a booking that already has a dossier.
create function public.begin_phone_booking_release(p_actor uuid,p_request_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare b public.phone_booking_requests;
begin
 if p_actor is null or p_request_id is null then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended('phone-booking:'||p_actor::text||':'||p_request_id::text,0));
 select * into b from public.phone_booking_requests where actor_id=p_actor and request_id=p_request_id for update;
 if not found then raise no_data_found; end if;
 if b.method<>'card_hold' then raise insufficient_privilege; end if;
 if b.intervention_id is not null then return 'confirmed'; end if;
 if b.status='cancelled' then return 'cancelled'; end if;
 update public.phone_booking_requests set status='cancelling',updated_at=now() where actor_id=p_actor and request_id=p_request_id;
 return 'cancelling';
end; $$;
revoke all on function public.begin_phone_booking_release(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.begin_phone_booking_release(uuid,uuid) to service_role;

commit;
