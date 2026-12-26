-- Report a message and block a person (Apple review guideline 1.2, Google Play user content policy).
--
--  - A participant reports a received message with a reason: an assistance request is opened in the
--    participant's name, with the message quoted by the server, linked to the dossier.
--  - A participant blocks the person on the other side of the dossier (client side <-> artisan side,
--    never a colleague nor the administration). A blocked person can no longer write in any dossier
--    shared with the blocker; the dossier itself (quote, visit, payment) and the assistance go on.
--    The administration is told by an assistance request; the platform journal keeps both acts.
--  - The blocker lifts the block at any time.
begin;

create table public.message_reports (
 message_id uuid not null references public.messages(id) on delete cascade,
 reporter_id uuid not null references public.profiles(id) on delete cascade,
 author_id uuid not null references public.profiles(id) on delete cascade,
 ticket_id uuid not null references public.support_tickets(id),
 reason text not null check(reason in ('insult','harassment','hate','sexual','fraud','other')),
 created_at timestamptz not null default now(),
 primary key(message_id,reporter_id)
);
create index message_reports_author on public.message_reports(author_id);
create index message_reports_ticket on public.message_reports(ticket_id);
create table public.user_blocks (
 blocker_id uuid not null references public.profiles(id) on delete cascade,
 blocked_id uuid not null references public.profiles(id) on delete cascade,
 -- Dossier where the block was decided, and the request that told the administration.
 intervention_id uuid not null references public.interventions(id),
 ticket_id uuid not null references public.support_tickets(id),
 created_at timestamptz not null default now(),
 primary key(blocker_id,blocked_id), check(blocker_id<>blocked_id)
);
create index user_blocks_blocked on public.user_blocks(blocked_id);
alter table public.message_reports enable row level security;
alter table public.user_blocks enable row level security;
revoke all on public.message_reports,public.user_blocks from public,anon,authenticated;
grant select on public.message_reports,public.user_blocks to authenticated;
grant all on public.message_reports,public.user_blocks to service_role;
-- The person reported or blocked reads nothing here.
create policy message_reports_read on public.message_reports for select to authenticated using(reporter_id=auth.uid() or public.has_platform_scope('support_read'));
create policy user_blocks_read on public.user_blocks for select to authenticated using(blocker_id=auth.uid() or public.has_platform_scope('support_read'));

-- True when a current participant of the dossier has blocked this author.
create function public.message_author_blocked(p_intervention_id uuid,p_author uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.user_blocks b where b.blocked_id=p_author and b.blocker_id in (
  select r from public.intervention_requester_recipients(p_intervention_id) r
  union select i.artisan_id from public.interventions i where i.id=p_intervention_id and i.artisan_id is not null));
$$;
revoke all on function public.message_author_blocked(uuid,uuid) from public,anon,authenticated,service_role;

-- How a person is named to the other side: the artisan and the client of the dossier by their name,
-- another member of the client's team without it (same rule as the conversation).
create function public.message_person_label(p_intervention_id uuid,p_person uuid) returns text
language sql stable security definer set search_path='' as $$
 select case when p.role='artisan' or i.client_id=p.id then p.full_name else 'Un membre de l’équipe du client' end
 from public.profiles p, public.interventions i where p.id=p_person and i.id=p_intervention_id;
$$;
revoke all on function public.message_person_label(uuid,uuid) from public,anon,authenticated,service_role;

create function public.report_message(p_message_id uuid,p_reason text,p_details text default '') returns jsonb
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
 ref=public.intervention_reference(message.intervention_id);
 content='Motif : '||reason_label||case when details='' then '' else E'\nPrécisions : '||details end
  ||E'\n\nMessage signalé, écrit par '||public.message_person_label(message.intervention_id,author.id)||case when author.role='artisan' then ' (artisan)' else ' (client)' end
  ||' le '||to_char(message.created_at at time zone 'America/Martinique','DD/MM/YYYY "à" HH24:MI')||', dossier '||ref||' :'
  ||case when message.body='' then '' else E'\n« '||left(message.body,2000)||case when char_length(message.body)>2000 then '…' else '' end||' »' end
  ||case when message.attachment_id is null then '' else E'\nUne photo est jointe à ce message : elle se trouve dans le dossier.' end;
 ticket=(public.create_support_ticket(gen_random_uuid(),'Message signalé, dossier '||ref,content,message.intervention_id)->'ticket'->>'id')::uuid;
 insert into public.message_reports(message_id,reporter_id,author_id,ticket_id,reason) values(p_message_id,actor,author.id,ticket,p_reason);
 perform public.platform_audit_write('message_reported','support_ticket',ticket::text,jsonb_build_object('message_id',p_message_id,'author_id',author.id,'intervention_id',message.intervention_id,'reason',p_reason));
 return jsonb_build_object('ticket_id',ticket,'replayed',false);
end; $$;

create function public.block_message_author(p_message_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); me public.profiles; target public.profiles; message public.messages; job public.interventions; ref text; ticket uuid;
begin
 if actor is null or public.is_admin() then raise insufficient_privilege; end if;
 if p_message_id is null then raise invalid_parameter_value; end if;
 select * into message from public.messages where id=p_message_id;
 if not found or not public.can_access_intervention(message.intervention_id) then raise no_data_found; end if;
 select * into job from public.interventions where id=message.intervention_id;
 -- Reading a dossier is not enough: a block silences someone for the whole client side.
 if not (public.owns_intervention(job.id) or job.artisan_id is not distinct from actor) then raise insufficient_privilege; end if;
 select * into me from public.profiles where id=actor;
 select * into target from public.profiles where id=message.author_id;
 if target.id=actor or target.role='admin' or (me.role='artisan')=(target.role='artisan') then raise exception 'Person cannot be blocked' using errcode='P0001'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('block:'||actor::text||target.id::text,0));
 if exists(select 1 from public.user_blocks where blocker_id=actor and blocked_id=target.id) then
  return jsonb_build_object('user_id',target.id,'blocked',true);
 end if;
 ref=public.intervention_reference(job.id);
 ticket=(public.create_support_ticket(gen_random_uuid(),'Personne bloquée dans les messages, dossier '||ref,
  'J’ai bloqué cette personne dans les messages : '||public.message_person_label(job.id,target.id)||case when target.role='artisan' then ' (artisan)' else ' (client)' end
  ||'. Elle ne peut plus écrire de message dans nos dossiers communs. Le dossier '||ref||' continue.',job.id)->'ticket'->>'id')::uuid;
 insert into public.user_blocks(blocker_id,blocked_id,intervention_id,ticket_id) values(actor,target.id,job.id,ticket);
 perform public.platform_audit_write('user_blocked','support_ticket',ticket::text,jsonb_build_object('blocked_id',target.id,'intervention_id',job.id));
 return jsonb_build_object('user_id',target.id,'blocked',true);
end; $$;

create function public.unblock_user(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare lifted public.user_blocks;
begin
 if auth.uid() is null then raise insufficient_privilege; end if;
 if p_user_id is null then raise invalid_parameter_value; end if;
 delete from public.user_blocks where blocker_id=auth.uid() and blocked_id=p_user_id returning * into lifted;
 if found then
  perform public.platform_audit_write('user_unblocked','support_ticket',lifted.ticket_id::text,jsonb_build_object('blocked_id',p_user_id,'intervention_id',lifted.intervention_id));
 end if;
 return jsonb_build_object('user_id',p_user_id,'blocked',false);
end; $$;

-- What the conversation screen may offer: the server's own rules, never recomputed there.
create function public.conversation_safety(p_intervention_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid=auth.uid(); my_role text; may_block boolean;
begin
 if actor is null or public.is_admin() then raise insufficient_privilege; end if;
 if not public.can_access_intervention(p_intervention_id) then raise no_data_found; end if;
 select role into my_role from public.profiles where id=actor;
 may_block=public.owns_intervention(p_intervention_id) or exists(select 1 from public.interventions where id=p_intervention_id and artisan_id=actor);
 return jsonb_build_object(
  -- Someone of the dossier no longer accepts the caller's messages.
  'writing_blocked',public.message_author_blocked(p_intervention_id,actor),
  'reported_messages',coalesce((select jsonb_agg(r.message_id order by r.message_id) from public.message_reports r join public.messages m on m.id=r.message_id
   where r.reporter_id=actor and m.intervention_id=p_intervention_id),'[]'::jsonb),
  'authors',coalesce((select jsonb_agg(jsonb_build_object('user_id',a.id,
    'can_block',may_block and (a.role='artisan')<>(my_role='artisan') and not exists(select 1 from public.user_blocks b where b.blocker_id=actor and b.blocked_id=a.id)) order by a.id)
   from public.profiles a where a.id<>actor and a.role<>'admin' and exists(select 1 from public.messages m where m.intervention_id=p_intervention_id and m.author_id=a.id)),'[]'::jsonb),
  -- Every person the caller has blocked, so that a block can always be lifted.
  'blocked',coalesce((select jsonb_agg(jsonb_build_object('user_id',b.blocked_id,'name',public.message_person_label(b.intervention_id,b.blocked_id),'blocked_at',b.created_at) order by b.created_at,b.blocked_id)
   from public.user_blocks b where b.blocker_id=actor),'[]'::jsonb));
end; $$;
revoke all on function public.report_message(uuid,text,text),public.block_message_author(uuid),public.unblock_user(uuid),public.conversation_safety(uuid) from public,anon,authenticated,service_role;
grant execute on function public.report_message(uuid,text,text),public.block_message_author(uuid),public.unblock_user(uuid),public.conversation_safety(uuid) to authenticated;

-- Latest version: 20261108235034. A message already recorded still answers its exact replay.
create or replace function public.send_message(p_intervention_id uuid, p_body text, p_command_id uuid)
returns public.messages
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  dossier public.interventions;
  result public.messages;
  content text := regexp_replace(p_body, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if actor is null then raise insufficient_privilege; end if;
  if public.is_admin() then
    return public.admin_send_message(p_command_id, p_intervention_id, p_body);
  end if;
  if p_command_id is null or p_intervention_id is null
    or content is null or char_length(content) not between 1 and 4000 then
    raise invalid_parameter_value;
  end if;

  -- Same UUID and lock order as the existing photo command, preventing text/photo collisions.
  perform pg_advisory_xact_lock(hashtextextended(p_command_id::text, 0));
  perform public.lock_intervention_organization(p_intervention_id);
  select * into dossier from public.interventions where id = p_intervention_id for update;
  if not found or not (public.owns_intervention(p_intervention_id) or dossier.artisan_id is not distinct from actor)
    then raise insufficient_privilege; end if;
  if dossier.artisan_id is null or dossier.status = 'cancelled' then
    raise exception 'Conversation unavailable' using errcode = 'P0001';
  end if;

  select * into result from public.messages where id = p_command_id;
  if found then
    if result.intervention_id = p_intervention_id and result.author_id = actor
      and result.attachment_id is null and result.body = content then return result; end if;
    raise exception 'Message reference already used' using errcode = 'P0001';
  end if;

  if public.message_author_blocked(p_intervention_id, actor) then
    raise exception 'Messages refused by recipient' using errcode = 'P0001';
  end if;
  perform public.consume_action('send_message', 30);
  insert into public.messages (id, intervention_id, author_id, body)
    values (p_command_id, p_intervention_id, actor, content)
    returning * into result;
  return result;
end;
$$;

-- Latest version: 20261108050356.
create or replace function public.send_message_with_photo(p_id uuid, p_intervention_id uuid, p_document_id uuid, p_body text)
returns public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  dossier public.interventions;
  result public.messages;
  content text := regexp_replace(p_body, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if actor is null or public.is_admin() then raise insufficient_privilege; end if;
  if p_id is null or p_intervention_id is null or p_document_id is null
    or content is null or char_length(content) > 2000 then
    raise invalid_parameter_value;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text, 0));
  perform public.lock_intervention_organization(p_intervention_id);
  select * into dossier from public.interventions where id = p_intervention_id for update;
  if not found or not (public.owns_intervention(p_intervention_id) or dossier.artisan_id is not distinct from actor) then
    raise no_data_found;
  end if;
  if dossier.artisan_id is null or dossier.status = 'cancelled' then
    raise exception 'Conversation unavailable' using errcode = 'P0001';
  end if;

  perform 1 from public.documents
    where id = p_document_id and intervention_id = p_intervention_id and owner_id = actor
      and mime_type in ('image/jpeg', 'image/png', 'image/webp')
    for key share;
  if not found then raise no_data_found; end if;

  select * into result from public.messages where id = p_id;
  if found then
    if result.intervention_id = p_intervention_id and result.author_id = actor
      and result.attachment_id = p_document_id and result.body = content then
      return result;
    end if;
    raise exception 'Message reference already used' using errcode = 'P0001';
  end if;

  if public.message_author_blocked(p_intervention_id, actor) then
    raise exception 'Messages refused by recipient' using errcode = 'P0001';
  end if;
  perform public.consume_action('send_message', 30);
  insert into public.messages (id, intervention_id, author_id, body, attachment_id)
    values (p_id, p_intervention_id, actor, content, p_document_id)
    returning * into result;
  return result;
end;
$$;
revoke all on function public.send_message(uuid, text, uuid), public.send_message_with_photo(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.send_message(uuid, text, uuid), public.send_message_with_photo(uuid, uuid, uuid, text) to authenticated;

commit;
