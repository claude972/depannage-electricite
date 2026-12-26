-- Joué une seule fois, à la création de la base : les services s'y connectent
-- chacun avec son propre rôle. installer.sh donne ensuite à chacun son propre mot de passe.
\set mdp `echo "$POSTGRES_PASSWORD"`
\set duree `echo "$JWT_EXP"`
alter user authenticator with password :'mdp';
alter user supabase_auth_admin with password :'mdp';
alter user supabase_storage_admin with password :'mdp';
alter database postgres set "app.settings.jwt_exp" to :'duree';
