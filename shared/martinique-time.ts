// La Martinique est à UTC−4 toute l'année (jamais d'heure d'été) : une heure affichée ou saisie dans
// l'application est toujours celle de l'île, quel que soit le réglage du téléphone.
export const MARTINIQUE_TIME_ZONE = "America/Martinique";
const OFFSET = "-04:00";
const OFFSET_MS = 4 * 3_600_000;

/** Instant enregistré → valeur d'un champ `datetime-local`, en heure de Martinique (minute près). */
export function martiniqueInput(instant: string | number | Date): string {
  const ms = new Date(instant).getTime();
  return Number.isFinite(ms) ? new Date(ms - OFFSET_MS).toISOString().slice(0, 16) : "";
}

/** Valeur « AAAA-MM-JJTHH:MM » saisie en heure de Martinique → instant ; null si elle est incomplète ou impossible. */
export function fromMartiniqueInput(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const instant = new Date(`${value}:00${OFFSET}`);
  // Un 31 février ou une 25e heure ne doivent jamais glisser vers une autre date.
  return martiniqueInput(instant) === value ? instant : null;
}

/** Midi en Martinique d'une date sans heure : le jour affiché reste celui enregistré. */
export const martiniqueNoon = (day: string) => new Date(`${day}T12:00:00${OFFSET}`);

/** Année et mois (janvier = 0) de l’île, même dans les premières heures d’un mois UTC. */
export function martiniqueMonth(now: Date) {
  const local = new Date(now.getTime() - OFFSET_MS);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() };
}
export const martiniqueMonthStart = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 1) + OFFSET_MS).toISOString();
