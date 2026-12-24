// app.json reste la configuration de recette. Le profil EAS « production » (APP_VARIANT=production)
// exige l'identifiant définitif et les adresses de production : le build échoue s'il en manque une,
// plutôt que de publier une application reliée à la recette.
const recette = require('./eas.json').build.preview.env;
const origin = (value) => String(value ?? '').trim().toLowerCase().replace(/\/$/, '');
const IDENTIFIER = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){2,}$/;

module.exports = ({ config }) => {
  if (process.env.APP_VARIANT !== 'production') return config;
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
  return { ...config, ios: { ...config.ios, bundleIdentifier: id }, android: { ...config.android, package: id } };
};
