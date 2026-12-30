/** Adresse publique pour écrire à 8Tickets. */
export const CONTACT = 'contact@8tickets.com';

/**
 * Identité affichée dans les textes légaux. Une ligne de `FACULTATIF` laissée vide ne s'affiche pas.
 * Tant qu'une autre est vide, les pages ne s'ouvrent que sur l'ordinateur de travail.
 */
const connu = {
  /** Raison sociale et forme : « Exemple SARL ». Vide : les textes disent « 8Tickets ». */
  nom: '',
  capital: '',
  rccm: '',
  /** Numéro de compte contribuable. */
  ncc: '',
  adresse: 'Cocody, Abidjan, Côte d’Ivoire',
  telephone: '+225 07 07 08 08 39',
  email: CONTACT,
  /** Directeur de la publication : nom et fonction. */
  responsable: 'CEO de 8Tickets',
  /** Numéro et date du récépissé ou de l'autorisation de l'ARTCI. */
  artci: '',
};
/** Choix du propriétaire du site, le 29/12/2026. */
const FACULTATIF: Champ[] = ['nom', 'capital', 'rccm', 'ncc', 'artci'];
/** Date affichée en tête des textes. */
export const MISE_A_JOUR = '30 décembre 2026';

export const COMPLET = (Object.keys(connu) as Champ[]).every((c) => connu[c] || FACULTATIF.includes(c));
/** Les textes sont-ils visibles ici ? En production, seulement sans ligne obligatoire vide. */
export const TEXTES_VISIBLES = COMPLET || process.env.NODE_ENV !== 'production';

const LIBELLES: Record<keyof typeof connu, string> = {
  nom: 'raison sociale et forme',
  capital: 'capital social',
  rccm: 'numéro RCCM',
  ncc: 'numéro de compte contribuable',
  adresse: 'adresse du siège',
  telephone: 'téléphone',
  email: 'e-mail de contact',
  responsable: 'nom et fonction du responsable',
  artci: 'numéro ARTCI',
};
export const champ = (c: keyof typeof connu) => ({ valeur: connu[c], manque: LIBELLES[c], facultatif: FACULTATIF.includes(c) });
/** Le nom à écrire dans une phrase. */
export const NOM = connu.nom || '8Tickets';
export type Champ = keyof typeof connu;
