#!/usr/bin/env bash
# Le secret reste dans le conteneur. Un passage échoué ne relance jamais une nouvelle tentative bancaire.
. "$(dirname "$0")/commun.sh"
verrou installation 0
dc exec -T site node -e '
const e=process.env;
if (!e.STRIPE_SECRET_KEY) process.exit(0);
if (!e.ARTISAN_COLLECTION_SECRET) process.exit(1);
fetch("http://127.0.0.1:3000/api/artisan-dues/worker",{method:"POST",headers:{authorization:"Bearer "+e.ARTISAN_COLLECTION_SECRET},signal:AbortSignal.timeout(240000)})
 .then(r=>{if(!r.ok)throw Error();console.log("Passage de contrôle SEPA terminé.")})
 .catch(()=>{console.error("Vérifiez les commissions en attente dans la finance.");process.exitCode=1;})'
