import type { Plan } from '@/lib/api';

type Block = Plan['rings'][number]['blocks'][number];
/** Rang par rang, du premier au dernier, en progression régulière. */
export const pente = (rangs: number, premier: number, dernier: number) => Array.from({ length: rangs }, (_, i) => Math.round(premier + ((dernier - premier) * i) / Math.max(1, rangs - 1)));

const LETTRES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const NOMS = [...LETTRES, ...[...LETTRES].flatMap((a) => [...LETTRES].map((b) => a + b))];
const DEBOUT = ['Fosse', 'Pelouse', 'Balcon debout', 'Zone debout', ...[...LETTRES].map((l) => `Zone ${l}`)];
/** Premier nom libre pour un nouveau bloc. */
export function nomLibre(pris: string[], debout: boolean) {
  const used = new Set(pris.map((n) => n.toLowerCase()));
  return (debout ? DEBOUT : NOMS).find((n) => !used.has(n.toLowerCase()))!;
}

/** Donne une lettre à chaque bloc assis, dans l'ordre. */
function nommer(rings: Plan['rings']): Plan['rings'] {
  let i = 0;
  return rings.map((r) => ({ ...r, blocks: r.blocks.map((b) => (b.rows ? { ...b, id: NOMS[i++] } : b)) }));
}
const assis = (blocs: number, rangs: number, premier: number, dernier: number): { blocks: Block[] } => ({
  blocks: Array.from({ length: blocs }, () => ({ id: '', rows: pente(rangs, premier, dernier) })),
});
const debout = (id: string, capacity: number): { blocks: Block[] } => ({ blocks: [{ id, capacity }] });

export interface TypeSalle {
  id: string;
  nom: string;
  texte: string;
  plan: Plan;
}
/** Chaque type de salle, avec sa première disposition. Le super admin l'ajuste ensuite. */
export const TYPES: TypeSalle[] = [
  { id: 'theatre', nom: 'Théâtre', texte: 'Gradins en arc face à la scène', plan: { rings: nommer([assis(5, 6, 6, 9), assis(5, 6, 9, 12), assis(5, 6, 12, 15)]) } },
  {
    id: 'halle',
    nom: 'Grande salle',
    texte: 'Rangs droits, grande scène, sous une voûte',
    plan: { rangs: 'droits', scene: 'halle', rings: nommer([assis(3, 10, 14, 14), assis(5, 12, 14, 14), assis(5, 12, 16, 16)]) },
  },
  {
    id: 'arene',
    nom: 'Palais des sports',
    texte: 'Terrain au centre, public tout autour',
    plan: {
      scene: 'arene',
      rings: nommer([
        { cote: 'face', rangs: 'droits', ...assis(4, 8, 14, 14) },
        { cote: 'droite', rangs: 'droits', ...assis(3, 6, 8, 8) },
        { cote: 'fond', rangs: 'droits', ...assis(4, 8, 14, 14) },
        { cote: 'gauche', rangs: 'droits', ...assis(3, 6, 8, 8) },
        { cote: 'droite', span: 150, ...assis(8, 6, 16, 16) },
        { cote: 'gauche', span: 150, ...assis(8, 6, 16, 16) },
      ]),
    },
  },
  {
    id: 'concert',
    nom: 'Palais des sports, concert',
    texte: 'Scène à un bout du terrain, fosse debout',
    plan: {
      scene: 'concert',
      rings: nommer([
        { cote: 'sol', ...debout('Fosse', 800) },
        { cote: 'droite', rangs: 'droits', ...assis(4, 8, 11, 11) },
        { cote: 'gauche', rangs: 'droits', ...assis(4, 8, 11, 11) },
        { cote: 'face', rangs: 'droits', ...assis(4, 6, 8, 8) },
        { cote: 'face', span: 150, ...assis(8, 6, 16, 16) },
      ]),
    },
  },
  {
    id: 'ronde',
    nom: 'Scène ronde',
    texte: 'Gradins en demi-cercle',
    plan: { scene: 'ronde', span: 180, rings: nommer([assis(5, 8, 7, 12), assis(7, 8, 10, 14)]) },
  },
  {
    id: 'lagune',
    nom: 'Plein air',
    texte: 'Scène ronde sous une voile, devant la lagune',
    plan: { scene: 'lagune', span: 180, rings: nommer([assis(5, 8, 7, 12), assis(7, 8, 10, 14), debout('Promenoir', 600)]) },
  },
  {
    id: 'dome',
    nom: 'Palais des congrès',
    texte: 'Scène bombée, rideau doré, coupole ajourée',
    plan: { scene: 'dome', rings: nommer([assis(4, 7, 8, 12), assis(5, 7, 10, 14), assis(5, 5, 13, 16)]) },
  },
  { id: 'debout', nom: 'Salle debout', texte: 'Fosse debout et balcon assis', plan: { rings: nommer([debout('Fosse', 800), assis(5, 4, 14, 16)]) } },
];
/** Type le plus proche d'un plan déjà enregistré. */
export const typeDe = (plan: Plan) => plan.scene ?? (plan.rings[0].blocks[0].rows ? 'theatre' : 'debout');
