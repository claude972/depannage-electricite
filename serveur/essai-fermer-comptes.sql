-- Ferme les trois comptes d'essai sans les supprimer. Le dernier administrateur reste protégé par la base.
begin;
update public.profiles set role='client'
 where id in (select id from auth.users where email='admin@essai.domdepannage.invalid') and role='admin';
update auth.users set banned_until=now()+interval '100 years'
 where email in ('client@essai.domdepannage.invalid','artisan@essai.domdepannage.invalid','admin@essai.domdepannage.invalid');
delete from auth.sessions
 where user_id in (select id from auth.users where email in ('client@essai.domdepannage.invalid','artisan@essai.domdepannage.invalid','admin@essai.domdepannage.invalid'));
commit;
