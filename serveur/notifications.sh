#!/usr/bin/env bash
# Ouvre les notifications par e-mail après un essai réel ; « notifications.sh fermer » les arrête. Rejouable.
. "$(dirname "$0")/commun.sh"
admin() { dc exec -T base psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin -h 127.0.0.1 -d postgres "$@"; }
fermer() {
  admin >/dev/null <<'FIN'
update notification_delivery_private.control set enabled = false where enabled;
select cron.alter_job(jobid, active := false) from cron.job where jobname = 'depannage_external_notification_dispatch_v1';
FIN
}
if [ "${1:-}" = fermer ]; then fermer; echo "✓ Notifications par e-mail arrêtées"; exit; fi
admin -f - < "$ICI/base/envois.sql" >/dev/null || erreur "Les notifications par e-mail n'ont pas pu être ouvertes."
# Essai par le même chemin que la tâche planifiée : base, puis site, puis compte d'envoi.
sql -c 'select notification_delivery_private.dispatch_due()' >/dev/null || { fermer; erreur "La tâche d'envoi est refusée par la base."; }
APPEL="$(sql -At <<'FIN'
select net.http_post(
  url := (select decrypted_secret from vault.decrypted_secrets where name = 'depannage_notification_dispatch_origin') || '/api/internal/notifications/email',
  headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'depannage_notification_dispatch_secret')),
  timeout_milliseconds := 60000);
FIN
)" || APPEL=
[[ "$APPEL" =~ ^[0-9]+$ ]] || { fermer; erreur "La base ne peut pas appeler le site."; }
CODE=
for _ in $(seq 1 65); do
  CODE="$(admin -At -c "select coalesce(status_code::text, 'injoignable') from net._http_response where id = $APPEL")" || CODE=
  [ -z "$CODE" ] || break
  sleep 1
done
[ "$CODE" = 200 ] || { fermer; erreur "L'essai d'envoi a échoué (réponse : ${CODE:-aucune}). Les notifications par e-mail restent arrêtées."; }
echo "✓ Notifications par e-mail ouvertes, pour les personnes qui les ont activées dans leurs préférences."
