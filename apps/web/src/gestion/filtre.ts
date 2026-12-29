/** Filtres lus dans l'adresse de la page, et leur traduction pour l'API. */
export type Recherche = Promise<Record<string, string | string[] | undefined>>;
export type Valeurs = Record<string, string>;

const API: Record<string, string> = { q: 'q', organisateur: 'org', evenement: 'event', client: 'buyer', moyen: 'method', type: 'category', vue: 'view', jours: 'days', du: 'from', au: 'to', tri: 'sort', page: 'page', sujet: 'topic' };
export const PERIODES: [string, string][] = [
  ['7', '7 derniers jours'],
  ['30', '30 derniers jours'],
  ['90', '3 derniers mois'],
  ['365', '12 derniers mois'],
  ['tout', 'Depuis le début'],
];

/** `defaut` : valeurs prises quand l'adresse ne dit rien. */
export async function lire(params: Recherche, defaut: Valeurs = {}): Promise<Valeurs> {
  const lues = Object.entries(await params).flatMap(([k, v]) => (typeof v === 'string' && v && (k in API || k === 'onglet') ? [[k, v.slice(0, 80)]] : []));
  const v: Valeurs = { ...defaut, ...Object.fromEntries(lues) };
  if (v.du || v.au) delete v.jours;
  return v;
}
/** Adresse d'API avec ces filtres ; `fixes` s'impose. */
export function versApi(chemin: string, v: Valeurs, fixes: Valeurs = {}) {
  const p = new URLSearchParams();
  for (const [k, valeur] of Object.entries({ ...v, ...fixes })) if (API[k] && valeur && !(k === 'jours' && valeur === 'tout')) p.set(API[k], valeur);
  return `${chemin}${p.size ? `?${p}` : ''}`;
}
/** Adresse de page : les mêmes filtres, avec ces changements. */
export function vers(chemin: string, v: Valeurs, change: Valeurs = {}) {
  const p = new URLSearchParams(Object.entries({ ...v, ...change }).filter(([, x]) => x));
  return `${chemin}${p.size ? `?${p}` : ''}`;
}
