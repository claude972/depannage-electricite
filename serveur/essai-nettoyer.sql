-- Retire l'artisan fictif des recherches et annule les dossiers d'essai. Rejouable ; ne vise que les adresses
-- @essai.domdepannage.invalid. Les lignes restent : des dossiers et des devis s'y rattachent.
begin;
update public.artisan_profiles set available=false,application_status='suspended',updated_at=now()
 where user_id in (select id from auth.users where email='artisan@essai.domdepannage.invalid') and (available or application_status<>'suspended');
update public.profiles set artisan_approved=false
 where id in (select id from auth.users where email='artisan@essai.domdepannage.invalid') and artisan_approved;
update public.interventions set status='cancelled',updated_at=now()
 where client_id in (select id from auth.users where email='client@essai.domdepannage.invalid') and status not in ('completed','paid','cancelled');
commit;
