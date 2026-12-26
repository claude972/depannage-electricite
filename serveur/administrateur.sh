#!/usr/bin/env bash
# Ouvre le compte administrateur du propriétaire. À lancer par lui : le mot de passe se tape ici, il n'est ni affiché ni enregistré.
#   ssh -t root@serveur /opt/domdepannage/code/serveur/administrateur.sh
. "$(dirname "$0")/commun.sh"
echo "Compte administrateur de DomDépannage"
read -r -p "Adresse e-mail : " ADRESSE; ADRESSE="$(printf %s "$ADRESSE" | tr '[:upper:]' '[:lower:]')"
[[ "$ADRESSE" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$ ]] || erreur "Cette adresse n'est pas valable."
[[ "$ADRESSE" != *@essai.domdepannage.invalid ]] || erreur "Cette adresse est réservée aux essais."
read -r -p "Prénom : " PRENOM; read -r -p "Nom : " NOM
[ -n "$PRENOM" ] && [ -n "$NOM" ] || erreur "Indiquez le prénom et le nom."
IFS= read -r -s -p "Mot de passe, 10 caractères au moins (rien ne s'affiche) : " PASSE; echo
[ "${#PASSE}" -ge 10 ] && [ "${#PASSE}" -le 72 ] || erreur "Le mot de passe doit compter de 10 à 72 caractères."
IFS= read -r -s -p "Le même, une seconde fois : " ENCORE; echo
[ "$PASSE" = "$ENCORE" ] || erreur "Les deux mots de passe sont différents. Rien n'a été créé."
# Les valeurs passent par l'entrée standard, jamais par la ligne de commande.
printf '%s\n' "$ADRESSE" "$PASSE" "$PRENOM" "$NOM" | dc exec -T site node -e '
const [email,password,first_name,last_name]=require("node:fs").readFileSync(0,"utf8").split("\n");
const cle=process.env.SUPABASE_SERVICE_ROLE_KEY;
const stop=m=>{console.error(m);process.exit(1)};
async function appel(url,o={}){const r=await fetch(url,{signal:AbortSignal.timeout(15000),...o,headers:{apikey:cle,Authorization:"Bearer "+cle,"Content-Type":"application/json",Prefer:"return=representation"}});return{status:r.status,corps:await r.json().catch(()=>({}))}}
(async()=>{
 let id,existant=false;
 const cree=await appel("http://comptes:9999/admin/users",{method:"POST",body:JSON.stringify({email,password,email_confirm:true,user_metadata:{first_name,last_name,full_name:first_name+" "+last_name,role:"client"}})});
 if(cree.corps.id)id=cree.corps.id;
 else if(cree.corps.error_code==="email_exists"){
  existant=true;
  for(let page=1;!id&&page<=100;page++){const l=(await appel("http://comptes:9999/admin/users?per_page=1000&page="+page)).corps.users??[];id=l.find(u=>u.email===email)?.id;if(l.length<1000)break}
 }
 if(!id)stop("Le compte n’a pas pu être créé ("+(cree.corps.error_code||cree.status)+").");
 const profil="http://api:3000/profiles?id=eq."+id;
 const avant=(await appel(profil+"&select=role")).corps[0]?.role;
 if(avant==="artisan"||avant==="manager")stop("Cette adresse appartient déjà à un compte artisan ou professionnel. Choisissez-en une autre.");
 if(avant!=="admin"){const r=await appel(profil,{method:"PATCH",body:JSON.stringify({role:"admin"})});if(r.corps[0]?.role!=="admin")stop("Le compte existe, mais le rôle administrateur n’a pas pu lui être donné. Relancez la commande.")}
 console.log(existant?"✓ Ce compte existait déjà : il est administrateur et garde son mot de passe actuel.":"✓ Compte administrateur créé.");
})().catch(()=>stop("Le service de comptes ne répond pas. Réessayez."))' || exit 1
echo "Connectez-vous : https://$(lire_env HOTE_SITE)"
