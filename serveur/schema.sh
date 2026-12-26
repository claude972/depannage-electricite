#!/usr/bin/env bash
# Applique, dans l'ordre, les migrations absentes. S'arrête à la première erreur.
. "$(dirname "$0")/commun.sh"
sql -c "create extension if not exists pg_cron with schema pg_catalog" \
    -c "create extension if not exists pg_net" \
    -c "create extension if not exists supabase_vault" \
    -c "create schema if not exists supabase_migrations" \
    -c "create table if not exists supabase_migrations.schema_migrations(version text primary key, name text, applied_at timestamptz default now())" 2>/dev/null
FAITES="$(sql -At -c 'select version from supabase_migrations.schema_migrations')"
N=0
for f in "$RACINE"/supabase/migrations/*.sql; do
  nom="$(basename "$f" .sql)"; version="${nom%%_*}"
  ! grep -qxF "$version" <<<"$FAITES" || continue
  NOTER="insert into supabase_migrations.schema_migrations(version,name) values('$version','${nom#*_}')"
  if grep -qiE '^[[:space:]]*begin;' "$f"; then
    # Elle porte sa propre transaction.
    sql -f - < "$f" >/dev/null || erreur "$nom a échoué. Rien n'est appliqué après elle."
    sql -c "$NOTER"
  else
    sql --single-transaction -f - -c "$NOTER" < "$f" >/dev/null || erreur "$nom a échoué et n'a rien laissé. Rien n'est appliqué après elle."
  fi
  N=$((N + 1))
done
# Destination et secret des envois planifiés. Les envois restent fermés par défaut en base.
sql >/dev/null <<FIN
do \$\$ declare r record; begin
 for r in select * from (values ('depannage_notification_dispatch_origin','https://$(lire_env HOTE_SITE)'),('depannage_notification_dispatch_secret','$(lire_env NOTIFICATION_DELIVERY_SECRET)')) v(nom,valeur) loop
  if exists(select 1 from vault.secrets where name=r.nom) then perform vault.update_secret((select id from vault.secrets where name=r.nom),r.valeur);
  else perform vault.create_secret(r.valeur,r.nom); end if;
 end loop; end \$\$;
notify pgrst, 'reload schema';
FIN
echo "✓ $N migration(s) appliquée(s), $(sql -At -c 'select count(*) from supabase_migrations.schema_migrations') au total"
