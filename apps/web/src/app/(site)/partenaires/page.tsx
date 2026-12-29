import type { Metadata } from 'next';
import Link from 'next/link';
import { CONTACT } from '@/textes/societe';

export const metadata: Metadata = { title: 'Scanner nos billets avec votre app | 8Tickets', robots: { index: false } };

const ADRESSE = `${process.env.SITE_URL ?? 'https://8tickets.com'}/api/partenaires/scan`;
const RAISONS = [
  ['valide', 'Le billet est bon. L’entrée est enregistrée.', 'TEST-VALIDE'],
  ['deja_utilise', 'Ce billet est déjà entré. Le message donne l’heure et la porte.', 'TEST-DEJA-UTILISE'],
  ['inconnu', 'Le billet n’existe pas ou n’est pas payé.', 'TEST-INCONNU'],
  ['autre_evenement', 'Le billet est pour un autre événement.', 'TEST-AUTRE-EVENEMENT'],
  ['code_perime', 'Le QR code est trop ancien, souvent une capture d’écran.', 'TEST-CODE-PERIME'],
  ['autre_telephone', 'Le billet a été déplacé sur un autre téléphone.', 'TEST-AUTRE-TELEPHONE'],
  ['copie', 'C’est un ancien QR code fixe. Demandez le billet ouvert sur le téléphone.', 'TEST-COPIE'],
  ['pas_ouvert', 'Le contrôle ouvre 6 h avant les portes et ferme 24 h après le début.', 'TEST-PAS-OUVERT'],
];
const ERREURS = [
  ['400', 'Demande incomplète, ou événement non permis. Lisez « message ».'],
  ['401', 'Clé absente ou inconnue.'],
  ['403', 'Votre accès est coupé.'],
  ['409', 'Plusieurs événements sont ouverts : ajoutez « evenement ». La liste est dans la réponse.'],
  ['429', 'Trop de demandes : plus de 1 200 par minute.'],
];

export default function Page() {
  return (
    <main className="texte doc">
      <Link className="logo" href="/" aria-label="8Tickets, accueil">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="" width={800} height={175} />
      </Link>
      <h1>Scanner nos billets avec votre app</h1>
      <p>Une seule adresse à appeler. Vous envoyez le texte lu dans le QR code, nous répondons si la personne peut entrer. Le même appel enregistre l’entrée.</p>

      <h2>L’appel</h2>
      <pre tabIndex={0}>{`curl -X POST ${ADRESSE} \\
  -H "Authorization: Bearer VOTRE_CLE" \\
  -H "Content-Type: application/json" \\
  -d '{ "code": "texte lu dans le QR code" }'`}</pre>
      <p>Vous recevez votre clé par e-mail. Appelez depuis votre serveur ou votre application mobile, pas depuis une page web.</p>

      <h2>La réponse</h2>
      <p>La personne peut entrer :</p>
      <pre tabIndex={0}>{`{
  "entrer": true,
  "raison": "valide",
  "message": "Bienvenue",
  "place": "Bloc A, rang 3, siège 12",
  "categorie": "VIP"
}`}</pre>
      <p>Elle ne peut pas entrer :</p>
      <pre tabIndex={0}>{`{
  "entrer": false,
  "raison": "deja_utilise",
  "message": "Déjà entré à 19 h 42, Porte B",
  "place": "Bloc A, rang 3, siège 12",
  "categorie": "VIP"
}`}</pre>
      <p>Affichez vert ou rouge selon « entrer », puis montrez « message » à l’agent. « place » et « categorie » peuvent manquer.</p>

      <h2>Quatre règles</h2>
      <ol>
        <li>
          <b>Envoyez le code tout de suite.</b> Certains QR codes changent toutes les 15 secondes.
        </li>
        <li>
          <b>Envoyez le texte exact.</b> Il peut faire jusqu’à 200 signes. Ne le coupez pas et ne le modifiez pas.
        </li>
        <li>
          <b>N’ouvrez que si « entrer » vaut true.</b> En cas d’erreur ou de coupure, la personne attend.
        </li>
        <li>
          <b>Ne gardez pas les réponses.</b> Un billet accepté une fois est refusé la fois suivante.
        </li>
      </ol>

      <h2>Essayer sans vrai billet</h2>
      <p>Ajoutez « essai » et utilisez un code de test. Rien n’est enregistré.</p>
      <pre tabIndex={0}>{`{ "code": "TEST-VALIDE", "essai": true }`}</pre>
      <p>Avec « essai », un vrai billet est toujours refusé. Retirez-le avant le jour J : sans lui, les codes de test sont refusés.</p>

      <h2>Les raisons</h2>
      <ul className="raisons">
        {RAISONS.map(([raison, sens, code]) => (
          <li key={raison}>
            <code>{raison}</code>
            <p>{sens}</p>
            <small>
              Code de test : <code>{code}</code>
            </small>
          </li>
        ))}
      </ul>

      <h2>Deux options</h2>
      <h3>evenement</h3>
      <p>Utile seulement si plusieurs de vos événements sont ouverts en même temps. C’est la fin de l’adresse de l’événement sur notre site.</p>
      <pre tabIndex={0}>{`{ "code": "…", "evenement": "nom-de-l-evenement" }`}</pre>
      <h3>id</h3>
      <p>Un numéro unique par scan, choisi par vous. Si la réponse n’arrive pas, renvoyez la même demande avec le même numéro dans la minute : l’entrée ne compte pas deux fois.</p>
      <pre tabIndex={0}>{`{ "code": "…", "id": "porte2-000481" }`}</pre>

      <h2>Les erreurs</h2>
      <p>Un billet refusé n’est pas une erreur : la réponse arrive avec le statut 200. Les autres statuts :</p>
      <dl>
        {ERREURS.map(([n, sens]) => (
          <div key={n}>
            <dt>{n}</dt>
            <dd>{sens}</dd>
          </div>
        ))}
      </dl>

      <h2>Votre clé</h2>
      <p>Elle remplace un mot de passe. Gardez-la dans les réglages secrets de votre serveur. Si elle a pu être vue, prévenez-nous : nous la changeons tout de suite.</p>
      <p>Une question ? Écrivez à {CONTACT}.</p>
      <p className="retour">
        <Link href="/">Retour à l’accueil</Link>
      </p>
    </main>
  );
}
