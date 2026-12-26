-- Moderation of a reported message (Apple review guideline 1.2, Google Play user content policy).
--
--  - The administration (support_read + support_status, as for the state of a request) removes a
--    reported message with a reason, or puts it back. The original leaves public.messages: the row
--    itself carries « Message retiré par l’équipe DomDépannage » and no attachment, so every reading
--    (site, mobile app, PostgREST, realtime, export of personal data) is closed by construction.
--  - The original is kept in message_removals, which no account reads directly; the photo of a
--    removed message is hidden in documents and in the private storage as well.
--  - The quote of the message in the assistance requests of the people who reported it follows.
--  - A report and a block notify the administration.
begin;

create table public.message_removals (
 message_id uuid primary key references public.messages(id) on delete cascade,
 author_id uuid not null references public.profiles(id) on delete cascade,
 body text not null,
 -- Restrict, as public.messages: the evidence cannot be deleted by the person who wrote it.
 attachment_id uuid references public.documents(id) on delete restrict,
 reason text not null check(char_length(reason) between 3 and 500),
 removed_by uuid not null references public.profiles(id),
 removed_at timestamptz not null default now()
);
create index message_removals_author on public.message_removals(author_id);
create index message_removals_attachment on public.message_removals(attachment_id) where attachment_id is not null;
alter table public.message_removals enable row level security;
revoke all on public.message_removals from public,anon,authenticated;
grant all on public.message_removals to service_role;

-- Same sentence as shared/message-safety.ts (MESSAGE_REMOVED_TEXT).
create function public.message_removed_text() returns text language sql immutable set search_path='' as $$
 select 'Message retiré par l’équipe DomDépannage'::text;
$$;
revoke all on function public.message_removed_text() from public,anon,authenticated,service_role;

-- How a message is quoted at the end of an assistance request (20261226194001, unchanged).
create function public.message_report_quote(p_body text,p_photo boolean) returns text language sql immutable set search_path='' as $$
 select case when p_body='' then '' else E'\n« '||left(p_body,2000)||case when char_length(p_body)>2000 then '…' else '' end||' »' end
  ||case when p_photo then E'\nUne photo est jointe à ce message : elle se trouve dans le dossier.' else '' end;
$$;
revoke all on function public.message_report_quote(text,boolean) from public,anon,authenticated,service_role;

-- The photo of a removed message: hidden from everyone but the administration.
create function public.document_readable(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.message_removals r where r.attachment_id=p_id) or public.has_platform_scope('support_read');
$$;
create function public.document_file_readable(p_path text) returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.message_removals r join public.documents d on d.id=r.attachment_id where d.path=p_path) or public.has_platform_scope('support_read');
$$;
revoke all on function public.document_readable(uuid),public.document_file_readable(text) from public,anon,authenticated,service_role;
grant execute on function public.document_readable(uuid),public.document_file_readable(text) to authenticated;
create policy documents_of_removed_messages on public.documents as restrictive for select to authenticated using(public.document_readable(id));
create policy documents_of_removed_messages_files on storage.objects as restrictive for select to authenticated using(bucket_id<>'intervention-documents' or public.document_file_readable(name));

-- Latest version: 20261110103000. A removed photo is not offered to other artisans either.
create or replace function public.read_mission_offer_photos(p_id uuid, p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare job public.interventions;
begin
  select * into job from public.interventions where id = p_id and status = 'requested' and artisan_id is null;
  if not found or not (
    public.mission_eligible(p_id, p_actor) or
    (job.client_id = p_actor and exists(select 1 from public.profiles where id = p_actor and role = 'client'))
  ) then raise no_data_found; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'path',d.path) order by d.id),'[]'::jsonb)
    from public.mission_offer_photo_consent c
    join public.documents d on d.id = c.document_id and d.intervention_id = c.intervention_id and d.owner_id = c.owner_id
    where c.intervention_id = p_id and c.owner_id = job.client_id and c.shared
      and c.offer_updated_at = job.updated_at and d.mime_type in ('image/jpeg','image/png','image/webp')
      and not exists(select 1 from public.message_removals r where r.attachment_id = d.id)
  );
end;
$$;
revoke all on function public.read_mission_offer_photos(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.read_mission_offer_photos(uuid,uuid) to service_role;

-- Latest version: 20261226194001. The message is locked while it is quoted, so that a removal in
-- progress always finds the quote; a removed message has nothing left to report.
create or replace function public.report_message(p_message_id uuid,p_reason text,p_details text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); message public.messages; author public.profiles; known public.message_reports;
 details text=regexp_replace(coalesce(p_details,''),'^[[:space:]]+|[[:space:]]+$','','g'); reason_label text; ref text; content text; ticket uuid;
begin
 if actor is null or public.is_admin() then raise insufficient_privilege; end if;
 reason_label=case p_reason when 'insult' then 'Insultes ou menaces' when 'harassment' then 'Harcèlement' when 'hate' then 'Propos haineux ou discriminatoires'
  when 'sexual' then 'Contenu sexuel ou choquant' when 'fraud' then 'Arnaque ou demande d’argent suspecte' when 'other' then 'Autre motif' end;
 if p_message_id is null or reason_label is null or char_length(details)>1000 or (p_reason='other' and char_length(details)<3) then raise invalid_parameter_value; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_message_id::text||actor::text,0));
 select * into message from public.messages where id=p_message_id;
 if not found or not public.can_access_intervention(message.intervention_id) then raise no_data_found; end if;
 select * into author from public.profiles where id=message.author_id;
 if author.id=actor or author.role='admin' then raise exception 'Message cannot be reported' using errcode='P0001'; end if;
 select * into known from public.message_reports where message_id=p_message_id and reporter_id=actor;
 if found then return jsonb_build_object('ticket_id',known.ticket_id,'replayed',true); end if;
 select * into message from public.messages where id=p_message_id for share;
 if exists(select 1 from public.message_removals where message_id=p_message_id) then raise exception 'Message already removed' using errcode='P0001'; end if;
 ref=public.intervention_reference(message.intervention_id);
 content='Motif : '||reason_label||case when details='' then '' else E'\nPrécisions : '||details end
  ||E'\n\nMessage signalé, écrit par '||public.message_person_label(message.intervention_id,author.id)||case when author.role='artisan' then ' (artisan)' else ' (client)' end
  ||' le '||to_char(message.created_at at time zone 'America/Martinique','DD/MM/YYYY "à" HH24:MI')||', dossier '||ref||' :'
  ||public.message_report_quote(message.body,message.attachment_id is not null);
 ticket=(public.create_support_ticket(gen_random_uuid(),'Message signalé, dossier '||ref,content,message.intervention_id)->'ticket'->>'id')::uuid;
 insert into public.message_reports(message_id,reporter_id,author_id,ticket_id,reason) values(p_message_id,actor,author.id,ticket,p_reason);
 perform public.platform_audit_write('message_reported','support_ticket',ticket::text,jsonb_build_object('message_id',p_message_id,'author_id',author.id,'intervention_id',message.intervention_id,'reason',p_reason));
 return jsonb_build_object('ticket_id',ticket,'replayed',false);
end; $$;
revoke all on function public.report_message(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.report_message(uuid,text,text) to authenticated;

-- The reported message behind an assistance request, original included: administration only.
-- `message` is null for a request that does not come from a report.
create function public.read_reported_message(p_ticket uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_platform_step_up();
 if not public.has_platform_scope('support_read') then raise insufficient_privilege; end if;
 if p_ticket is null then raise invalid_parameter_value; end if;
 return jsonb_build_object(
  'can_moderate',public.has_platform_scope('support_status'),
  'message',(select jsonb_build_object('id',m.id,'intervention_id',m.intervention_id,'reference',public.intervention_reference(m.intervention_id),
    'author_name',a.full_name,'author_role',a.role,'created_at',m.created_at,
    'body',coalesce(x.body,m.body),
    'photo_path',(select d.path from public.documents d where d.id=case when x.message_id is null then m.attachment_id else x.attachment_id end),
    'reports',(select count(*) from public.message_reports o where o.message_id=m.id),
    'removal',case when x.message_id is null then null else jsonb_build_object('reason',x.reason,'removed_at',x.removed_at,'removed_by',b.full_name) end)
   from public.message_reports r join public.messages m on m.id=r.message_id join public.profiles a on a.id=m.author_id
   left join public.message_removals x on x.message_id=m.id left join public.profiles b on b.id=x.removed_by
   where r.ticket_id=p_ticket limit 1));
end; $$;

create function public.moderate_reported_message(p_ticket uuid,p_action text,p_reason text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare message public.messages; removal public.message_removals; target uuid;
 note text=regexp_replace(coalesce(p_reason,''),'^[[:space:]]+|[[:space:]]+$','','g'); quoted text; replacement text;
begin
 perform public.require_platform_step_up();
 -- Both rights, held until the end of the transaction.
 if not public.lock_support_operator_permissions('set_status') then raise insufficient_privilege; end if;
 if p_ticket is null or p_action is null or p_action not in ('remove','restore') or char_length(note)>500
  or (p_action='remove' and char_length(note)<3) then raise invalid_parameter_value; end if;
 select r.message_id into target from public.message_reports r where r.ticket_id=p_ticket limit 1;
 if not found then raise no_data_found; end if;
 select * into message from public.messages where id=target for update;
 select * into removal from public.message_removals where message_id=target for update;
 if p_action='remove' then
  if found then raise exception 'Message already removed' using errcode='P0001'; end if;
  perform public.consume_action('message_moderation',30);
  insert into public.message_removals(message_id,author_id,body,attachment_id,reason,removed_by) values(target,message.author_id,message.body,message.attachment_id,note,auth.uid());
  update public.messages set body=public.message_removed_text(),attachment_id=null where id=target;
  quoted=public.message_report_quote(message.body,message.attachment_id is not null);
  replacement=public.message_report_quote(public.message_removed_text(),false);
 else
  if not found then raise exception 'Message not removed' using errcode='P0001'; end if;
  perform public.consume_action('message_moderation',30);
  update public.messages set body=removal.body,attachment_id=removal.attachment_id where id=target;
  delete from public.message_removals where message_id=target;
  quoted=public.message_report_quote(public.message_removed_text(),false);
  replacement=public.message_report_quote(removal.body,removal.attachment_id is not null);
 end if;
 -- The people who reported it read their own request: its quote is the end of the first message.
 update public.support_messages s set body=left(s.body,char_length(s.body)-char_length(quoted))||replacement
  from public.message_reports r where r.message_id=target and s.ticket_id=r.ticket_id and s.version=1 and right(s.body,char_length(quoted))=quoted;
 perform public.platform_audit_write(case when p_action='remove' then 'message_removed' else 'message_restored' end,'support_ticket',p_ticket::text,
  jsonb_build_object('message_id',target,'author_id',message.author_id,'intervention_id',message.intervention_id,'reason',note));
 return public.read_reported_message(p_ticket);
end; $$;
revoke all on function public.read_reported_message(uuid),public.moderate_reported_message(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.read_reported_message(uuid),public.moderate_reported_message(uuid,text,text) to authenticated;

-- Same recipients as the other alerts of the administration (20261226110004): administrators, and
-- the operators who read the assistance. No text of the message in the notification.
create function public.notify_message_safety() returns trigger language plpgsql security definer set search_path='' as $$
declare target uuid; actor uuid; ref text; reported boolean=(tg_table_name='message_reports');
begin
 if reported then
  actor=new.reporter_id;
  select public.intervention_reference(m.intervention_id) into ref from public.messages m where m.id=new.message_id;
 else
  actor=new.blocker_id;
  ref=public.intervention_reference(new.intervention_id);
 end if;
 for target in select r from public.platform_alert_recipients('support_read') r order by r loop
  perform public.notify(target,'support_status_changed',case when reported then 'Message signalé' else 'Personne bloquée dans les messages' end,
   case when reported then 'Un message du dossier '||ref||' a été signalé. Lisez-le dans la demande d’assistance pour décider s’il doit être retiré.'
    else 'Une personne en a bloqué une autre dans les messages du dossier '||ref||'. Le détail est dans la demande d’assistance.' end,
   'message_safety:'||new.ticket_id,null,null,null,actor,
   jsonb_build_object('subject',case when reported then 'message_reported' else 'user_blocked' end,'reference',ref,'ticket_id',new.ticket_id),new.ticket_id);
 end loop;
 return new;
end; $$;
revoke all on function public.notify_message_safety() from public,anon,authenticated,service_role;
create trigger message_report_notifications after insert on public.message_reports for each row execute function public.notify_message_safety();
create trigger user_block_notifications after insert on public.user_blocks for each row execute function public.notify_message_safety();

commit;
