import { CONTACT } from '@/textes/societe';

/** Description de l'API des partenaires, au format OpenAPI 3.1. La page de documentation et l'export en sortent : on n'écrit les choses qu'ici. */
export interface Schema {
  type?: string | string[];
  description?: string;
  example?: unknown;
  enum?: string[];
  default?: unknown;
  format?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  $ref?: string;
}
export interface Parametre {
  name: string;
  in: 'query';
  description: string;
  schema: Schema;
  example?: string;
}
export interface Reponse {
  description: string;
  content: { 'application/json': { schema: Schema; examples: Record<string, { summary: string; value: unknown }> } };
}
export interface Operation {
  operationId: string;
  summary: string;
  description: string;
  parameters?: Parametre[];
  requestBody?: { required: true; content: { 'application/json': { schema: Schema; example: unknown } } };
  responses: Record<string, Reponse>;
}

/** Chaque raison, ce qu'elle veut dire, et le code qui la provoque en essai. */
export const RAISONS: [raison: string, sens: string, code: string][] = [
  ['valide', 'Le billet est bon. L’entrée est enregistrée.', 'TEST-VALIDE'],
  ['deja_utilise', 'Ce billet est déjà entré. Le message donne l’heure et la porte.', 'TEST-DEJA-UTILISE'],
  ['inconnu', 'Le billet n’existe pas ou n’est pas payé.', 'TEST-INCONNU'],
  ['autre_evenement', 'Le billet est pour un autre événement.', 'TEST-AUTRE-EVENEMENT'],
  ['code_perime', 'Le QR code est trop ancien, souvent une capture d’écran.', 'TEST-CODE-PERIME'],
  ['autre_telephone', 'Le billet a été déplacé sur un autre téléphone.', 'TEST-AUTRE-TELEPHONE'],
  ['copie', 'C’est un ancien QR code fixe. Demandez le billet ouvert sur le téléphone.', 'TEST-COPIE'],
  ['pas_ouvert', 'Le contrôle ouvre 6 h avant les portes et ferme 24 h après le début.', 'TEST-PAS-OUVERT'],
];
const raisons = RAISONS.map(([r]) => r);

const json = (schema: Schema, ...exemples: [string, unknown][]): Reponse['content'] => ({
  'application/json': { schema, examples: Object.fromEntries(exemples.map(([summary, value], i) => [`exemple${i + 1}`, { summary, value }])) },
});
const erreur = (description: string, statusCode: number, error: string, message: string, plus = {}): Reponse => ({
  description,
  content: json({ $ref: '#/components/schemas/Erreur' }, ['Exemple', { message, ...(error && { error }), statusCode, ...plus }]),
});
const REFUS_CLE: Record<string, Reponse> = {
  '401': erreur('Clé absente ou inconnue.', 401, 'Unauthorized', 'Clé absente ou inconnue. Envoyez l’en-tête « Authorization: Bearer 8t_… ».'),
  '403': erreur('Votre accès est coupé.', 403, 'Forbidden', 'Cet accès est coupé. Écrivez à 8Tickets.'),
};
const SCAN = '3f0b8c1e-5d3a-4d0c-9a53-0c6f1f6f2a11';

export const API = {
  openapi: '3.1.0',
  info: {
    title: 'API partenaires 8Tickets',
    version: '1.1.0',
    description: 'Scannez les billets 8Tickets avec votre propre application, et relisez l’historique de vos scans.',
    contact: { email: CONTACT },
  },
  servers: [{ url: 'https://8tickets.com/api' }],
  security: [{ cle: [] }],
  paths: {
    '/partenaires/scan': {
      post: {
        operationId: 'scanner',
        summary: 'Scanner un billet',
        description:
          'Envoyez le texte lu dans le QR code : la réponse dit si la personne peut entrer, et l’entrée est enregistrée dans le même appel.\n\nUn billet refusé n’est pas une erreur : la réponse arrive avec le statut 200 et « entrer » à false. Limite : 1 200 appels par minute.',
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Scan' }, example: { code: 'TEST-VALIDE', essai: true, id: 'porte2-000481', data: { porte: 'Nord', agent: 12 } } } } },
        responses: {
          '200': {
            description: 'La décision. Affichez vert ou rouge selon « entrer », puis montrez « message » à l’agent.',
            content: json(
              { $ref: '#/components/schemas/Decision' },
              ['La personne peut entrer', { entrer: true, raison: 'valide', message: 'Bienvenue', place: 'Bloc A, rang 3, siège 12', categorie: 'VIP', scan: SCAN }],
              ['Elle ne peut pas entrer', { entrer: false, raison: 'deja_utilise', message: 'Déjà entré à 19 h 42, Porte B', place: 'Bloc A, rang 3, siège 12', categorie: 'VIP', scan: SCAN }],
            ),
          },
          '400': erreur('Demande incomplète, ou événement non permis. Lisez « message ».', 400, 'Bad Request', 'Votre accès ne permet pas de scanner cet événement.'),
          ...REFUS_CLE,
          '409': erreur('Plusieurs de vos événements sont ouverts : ajoutez « evenement ».', 409, '', 'Plusieurs événements sont ouverts. Précisez « evenement » dans votre demande.', { evenements: [{ evenement: 'nuit-coupe-decale', titre: 'Nuit Coupé-Décalé' }, { evenement: 'lagune-jazz', titre: 'Lagune Jazz' }] }),
          '429': erreur('Trop d’appels : plus de 1 200 par minute.', 429, '', 'Trop d’essais. Patientez un moment avant de recommencer.'),
        },
      } as Operation,
    },
    '/partenaires/scans': {
      get: {
        operationId: 'historique',
        summary: 'Historique des scans',
        description:
          'Tous vos scans, acceptés et refusés, du plus récent au plus ancien. Vous ne voyez que les vôtres. Les filtres se combinent, et aucun n’est obligatoire.\n\nLes scans faits avec « essai » n’y sont pas. Limite : 120 appels par minute.',
        parameters: [
          { name: 'evenement', in: 'query', description: 'Fin de l’adresse de l’événement sur 8tickets.com.', schema: { type: 'string' }, example: 'nuit-coupe-decale' },
          { name: 'entrer', in: 'query', description: 'true : les personnes entrées. false : les billets refusés.', schema: { type: 'string', enum: ['true', 'false'] } },
          { name: 'raison', in: 'query', description: 'Une seule raison.', schema: { type: 'string', enum: raisons } },
          { name: 'categorie', in: 'query', description: 'Catégorie du billet, écrite comme dans la réponse.', schema: { type: 'string' }, example: 'VIP' },
          { name: 'id', in: 'query', description: 'Votre propre numéro de scan.', schema: { type: 'string', maxLength: 100 }, example: 'porte2-000481' },
          { name: 'du', in: 'query', description: 'À partir de ce jour, ou de cette heure (heure d’Abidjan).', schema: { type: 'string' }, example: '2026-12-31' },
          { name: 'au', in: 'query', description: 'Jusqu’à ce jour compris, ou avant cette heure.', schema: { type: 'string' }, example: '2026-12-31T23:00:00Z' },
          { name: 'data', in: 'query', description: 'Du JSON : garde les scans dont « data » contient ces valeurs.', schema: { type: 'string' }, example: '{"porte":"Nord"}' },
          { name: 'page', in: 'query', description: 'Numéro de la page.', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'parPage', in: 'query', description: 'Nombre de scans par page.', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
        ],
        responses: {
          '200': {
            description: 'Les totaux portent sur tous les scans trouvés, pas seulement sur cette page.',
            content: json({ $ref: '#/components/schemas/Historique' }, [
              'Exemple',
              {
                total: 2,
                entres: 1,
                refuses: 1,
                page: 1,
                parPage: 50,
                pages: 1,
                scans: [
                  { scan: 'b7e1f0a2-0c55-4c1b-8a0e-7d1f8a3f9c02', id: 'porte2-000482', date: '2026-12-31T19:43:10.120Z', evenement: 'nuit-coupe-decale', titre: 'Nuit Coupé-Décalé', entrer: false, raison: 'deja_utilise', message: 'Déjà entré à 19 h 42, Porte B', place: 'Bloc A, rang 3, siège 12', categorie: 'VIP', data: null },
                  { scan: SCAN, id: 'porte2-000481', date: '2026-12-31T19:42:07.512Z', evenement: 'nuit-coupe-decale', titre: 'Nuit Coupé-Décalé', entrer: true, raison: 'valide', message: 'Bienvenue', place: 'Bloc A, rang 3, siège 12', categorie: 'VIP', data: { porte: 'Nord', agent: 12 } },
                ],
              },
            ]),
          },
          '400': erreur('Un filtre est mal écrit. Lisez « message ».', 400, 'Bad Request', '« du » : écrivez 2026-12-31 ou 2026-12-31T18:00:00Z.'),
          ...REFUS_CLE,
          '429': erreur('Trop d’appels : plus de 120 par minute.', 429, '', 'Trop d’essais. Patientez un moment avant de recommencer.'),
        },
      } as Operation,
    },
  },
  components: {
    securitySchemes: { cle: { type: 'http', scheme: 'bearer', description: 'Votre clé, reçue par e-mail. Elle commence par 8t_.' } },
    schemas: {
      Scan: {
        type: 'object',
        description: 'Ce que vous envoyez pour scanner un billet.',
        required: ['code'],
        properties: {
          code: { type: 'string', minLength: 1, maxLength: 200, description: 'Le texte exact lu dans le QR code. Ne le coupez pas et ne le modifiez pas.', example: 'TEST-VALIDE' },
          evenement: { type: 'string', maxLength: 200, description: 'Seulement si plusieurs de vos événements sont ouverts en même temps : la fin de l’adresse de l’événement sur 8tickets.com.', example: 'nuit-coupe-decale' },
          id: { type: 'string', minLength: 1, maxLength: 100, description: 'Un numéro unique par scan, choisi par vous. Si la réponse n’arrive pas, renvoyez la même demande dans la minute : l’entrée ne compte pas deux fois.', example: 'porte2-000481' },
          data: { type: ['object', 'array', 'string', 'number', 'boolean', 'null'], description: 'Libre : tout ce que vous voulez garder avec ce scan, en JSON, 10 000 signes au plus. Nous le rendons tel quel dans l’historique. N’y mettez pas d’informations personnelles inutiles.', example: { porte: 'Nord', agent: 12 } },
          essai: { type: 'boolean', default: false, description: 'Pour vos tests : seuls les codes de test répondent, et rien n’est enregistré. Retirez-le avant le jour J.', example: true },
        },
      },
      Decision: {
        type: 'object',
        description: 'Notre réponse à un scan.',
        required: ['entrer', 'raison', 'message'],
        properties: {
          entrer: { type: 'boolean', description: 'N’ouvrez que si c’est true.', example: true },
          raison: { type: 'string', enum: raisons, description: 'La raison, pour votre application. En essai, un autre code répond « essai ».', example: 'valide' },
          message: { type: 'string', description: 'La phrase à montrer à l’agent.', example: 'Bienvenue' },
          place: { type: 'string', description: 'Absent si le billet n’est pas reconnu.', example: 'Bloc A, rang 3, siège 12' },
          categorie: { type: 'string', description: 'Absent si le billet n’est pas reconnu.', example: 'VIP' },
          scan: { type: 'string', format: 'uuid', description: 'Numéro du scan dans l’historique. Absent en essai.', example: SCAN },
          essai: { type: 'boolean', description: 'Présent seulement en essai.', example: true },
        },
      },
      Historique: {
        type: 'object',
        description: 'Une page de l’historique.',
        required: ['total', 'entres', 'refuses', 'page', 'parPage', 'pages', 'scans'],
        properties: {
          total: { type: 'integer', description: 'Nombre de scans trouvés.' },
          entres: { type: 'integer', description: 'Acceptés.' },
          refuses: { type: 'integer', description: 'Refusés.' },
          page: { type: 'integer' },
          parPage: { type: 'integer' },
          pages: { type: 'integer', description: 'Nombre de pages.' },
          scans: { type: 'array', items: { $ref: '#/components/schemas/ScanGarde' } },
        },
      },
      ScanGarde: {
        type: 'object',
        description: 'Un scan de l’historique. Le texte du QR code n’est jamais gardé.',
        required: ['scan', 'id', 'date', 'evenement', 'titre', 'entrer', 'raison', 'message', 'place', 'categorie', 'data'],
        properties: {
          scan: { type: 'string', format: 'uuid', description: 'Numéro du scan chez nous.' },
          id: { type: ['string', 'null'], description: 'Votre numéro, si vous l’avez envoyé.' },
          date: { type: 'string', format: 'date-time', description: 'Heure universelle, la même qu’à Abidjan.' },
          evenement: { type: ['string', 'null'], description: 'Null si aucun contrôle n’était ouvert.' },
          titre: { type: ['string', 'null'], description: 'Titre de l’événement.' },
          entrer: { type: 'boolean' },
          raison: { type: 'string', enum: raisons },
          message: { type: 'string' },
          place: { type: ['string', 'null'] },
          categorie: { type: ['string', 'null'] },
          data: { type: ['object', 'array', 'string', 'number', 'boolean', 'null'], description: 'Ce que vous aviez envoyé dans « data ».' },
        },
      },
      Erreur: {
        type: 'object',
        description: 'Toutes les erreurs ont cette forme.',
        required: ['statusCode', 'message'],
        properties: {
          statusCode: { type: 'integer', example: 400 },
          message: { type: ['string', 'array'], description: 'L’explication en français, ou une liste si plusieurs champs sont faux.' },
          error: { type: 'string' },
          evenements: { type: 'array', description: 'Seulement avec 409 : les événements ouverts en ce moment.', items: { type: 'object', properties: { evenement: { type: 'string' }, titre: { type: 'string' } } } },
        },
      },
    } as Record<string, Schema>,
  },
};
