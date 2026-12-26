-- Ouvre l'envoi planifié des notifications. Joué par notifications.sh avec le rôle supabase_admin. Rejouable.
begin;
-- Le secret d'appel passe par ces deux tables : aucun rôle joignable depuis l'API ne doit les lire.
revoke all on vault.decrypted_secrets, net.http_request_queue from public, anon, authenticated, authenticator, service_role;
grant select, insert, update, delete on net.http_request_queue to postgres;
do $$
declare tache bigint;
begin
  select jobid into strict tache from cron.job where jobname = 'depannage_external_notification_dispatch_v1';
  perform cron.alter_job(tache, active := true);
end;
$$;
update notification_delivery_private.control set enabled = true where not enabled;
commit;
