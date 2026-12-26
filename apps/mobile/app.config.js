// app.json reste la configuration de recette. Le profil EAS « production » (APP_VARIANT=production)
// exige l'identifiant définitif et les adresses de production : le build échoue s'il en manque une,
// plutôt que de publier une application reliée à la recette.
const recette = require('./eas.json').build.preview.env;
const origin = (value) => String(value ?? '').trim().toLowerCase().replace(/\/$/, '');
const IDENTIFIER = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){2,}$/;

// Notifications Android : fichier Firebase fourni par une variable de fichier EAS (GOOGLE_SERVICES_JSON),
// jamais déposé dans le dépôt. Sans elle, la configuration ne change pas.
function withFirebase(config) {
  const file = process.env.GOOGLE_SERVICES_JSON;
  return file ? { ...config, android: { ...config.android, googleServicesFile: file } } : config;
}

// Liens universels : seuls les dossiers (/dossier/…) s'ouvrent dans l'application, pour ne pas capter la
// confirmation d'e-mail, le mot de passe ni les invitations. Inactif tant qu'APP_LINKS_ENABLED n'est pas « true » :
// le site doit d'abord publier les deux fichiers /.well-known (voir README).
function withUniversalLinks(config) {
  if (process.env.APP_LINKS_ENABLED !== 'true') return config;
  const host = new URL(process.env.EXPO_PUBLIC_API_URL).host;
  return {
    ...config,
    ios: { ...config.ios, associatedDomains: [`applinks:${host}`] },
    android: { ...config.android, intentFilters: [{
      action: 'VIEW', autoVerify: true, category: ['BROWSABLE', 'DEFAULT'],
      data: [{ scheme: 'https', host, pathPrefix: '/dossier/' }],
    }] },
  };
}

module.exports = ({ config }) => {
  if (process.env.APP_VARIANT !== 'production') return withFirebase(config);
  const id = process.env.APP_STORE_IDENTIFIER ?? '';
  if (!IDENTIFIER.test(id) || id.endsWith('.preview'))
    throw new Error('APP_STORE_IDENTIFIER doit contenir l’identifiant définitif de l’application (sans « .preview »).');
  for (const name of ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_SUPABASE_URL']) {
    const value = process.env[name] ?? '';
    if (!/^https:\/\/[^/]+\/?$/.test(value) || /recette|preview|localhost/i.test(value) || origin(value) === origin(recette[name]))
      throw new Error(`${name} doit désigner l’environnement de production en HTTPS.`);
  }
  if (!process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'))
    throw new Error('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY de production est absente.');
  return withUniversalLinks(withFirebase({ ...config, ios: { ...config.ios, bundleIdentifier: id }, android: { ...config.android, package: id } }));
};
