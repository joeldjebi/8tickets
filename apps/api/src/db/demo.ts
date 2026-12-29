import { readFile } from 'node:fs/promises';
import { onSale, type Plan, type Zones } from '../halls/plan.js';

export const HALLS = [
  'anoumabo',
  'parc-expositions',
  'palais-des-sports',
  'palais-des-sports-concert',
  'palais-des-congres',
] as const;
export type Hall = (typeof HALLS)[number];
/** Catégorie de chaque rangée de blocs, dans l'ordre du plan. */
const LEVELS: Record<Hall, number[]> = {
  anoumabo: [0, 1, 2, 2],
  'parc-expositions': [0, 1, 1, 2, 2],
  'palais-des-sports': [0, 1, 0, 1, 2, 2],
  'palais-des-sports-concert': [0, 1, 1, 1, 2],
  'palais-des-congres': [0, 0, 1, 2],
};
export const hallFile = async (hall: Hall) =>
  JSON.parse(await readFile(`seed/${hall}.json`, 'utf8')) as {
    name: string;
    commune: string;
    plan: Plan;
  };
export const demoZones = (hall: Hall, plan: Plan, categories = 3): Zones =>
  Object.fromEntries(
    plan.rings.flatMap((ring, k) =>
      ring.blocks.map((b) => [
        b.id,
        Array<number>(b.rows?.length ?? 1).fill(
          Math.min(LEVELS[hall][k] ?? 2, categories - 1),
        ),
      ]),
    ),
  );
/** Places déjà vendues, toujours les mêmes, pour que la salle soit vivante. */
export function demoSold(slug: string, plan: Plan, zones: Zones) {
  let x = 7;
  for (let i = 0; i < slug.length; i++)
    x = (x * 31 + slug.charCodeAt(i)) % 2147483647;
  const next = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const share = new Map<string, number>();
  return [...onSale(plan, zones)].filter(([id]) => {
    const block = id.split(/[/\d]/)[0];
    if (!share.has(block)) share.set(block, 0.2 + next() * 0.45);
    return next() < share.get(block)!;
  });
}

// Les cinq événements fictifs de la maquette validée.
export const NAMES = ['Carré or', 'Catégorie 1', 'Catégorie 2'];
export const DEMO = [
  {
    slug: 'nuit-coupe-decale',
    title: 'Nuit Coupé-Décalé',
    category: 'Concert',
    starts: '2027-02-13T20:00Z',
    doors: '2027-02-13T18:30Z',
    hall: 'palais-des-sports-concert' as Hall,
    prices: [30000, 15000, 8000],
    size: [1200, 800],
    description:
      'Deux heures de show, un orchestre complet et cinq DJ qui se relaient jusqu’au bout de la nuit.',
  },
  {
    slug: 'lagune-jazz',
    title: 'Lagune Jazz',
    category: 'Concert',
    starts: '2027-02-27T19:30Z',
    doors: '2027-02-27T18:30Z',
    hall: 'anoumabo' as Hall,
    prices: [25000, 12000, 6000],
    size: [900, 1200],
    description:
      'Cuivres, balafon et contrebasse face à l’eau. Un concert assis, au coucher du soleil.',
  },
  {
    slug: 'rire-a-babi',
    title: 'Rire à Babi',
    category: 'Humour',
    starts: '2027-03-06T20:00Z',
    doors: '2027-03-06T19:00Z',
    hall: 'parc-expositions' as Hall,
    prices: [20000, 10000, 5000],
    size: [1000, 1000],
    description:
      'Six humoristes, une scène, aucun répit. Le plateau change à chaque date.',
  },
  {
    slug: 'derby-des-rives',
    title: 'Derby des Rives',
    category: 'Football',
    starts: '2027-03-14T16:00Z',
    doors: '2027-03-14T13:30Z',
    hall: 'palais-des-sports' as Hall,
    prices: [15000, 7000, 3000],
    size: [1200, 675],
    description:
      'Le match que tout le quartier attend. Venez tôt, l’ambiance commence avant le coup d’envoi.',
  },
  {
    slug: 'bal-des-masques',
    title: 'Le Bal des Masques',
    category: 'Danse',
    starts: '2027-03-27T19:00Z',
    doors: '2027-03-27T18:00Z',
    hall: 'anoumabo' as Hall,
    prices: [28000, 14000, 7000],
    size: [900, 1125],
    description:
      'Vingt-quatre danseurs et percussionnistes réinventent les grandes danses de masques.',
  },
];
