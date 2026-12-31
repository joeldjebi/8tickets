import { CONTACT } from './societe';

/** Ce que 8Tickets enregistre et pourquoi : commun aux mentions légales et à la page de confidentialité. */
export function Donnees() {
  return (
    <>
      <h3>Ce que nous enregistrons, et pourquoi</h3>
      <ul>
        <li>
          <b>Acheteurs :</b> numéro de téléphone, adresse e-mail, places, montant et références du paiement. Ces données servent à encaisser, à remettre et retrouver les billets, à rembourser et à répondre aux réclamations.
        </li>
        <li>
          <b>Billets renforcés :</b> une clé qui reconnaît le téléphone portant les billets, et l’adresse e-mail de la personne à qui un billet est envoyé. Elle sert seulement à lui remettre ce billet.
        </li>
        <li>
          <b>Assurance d’un billet :</b> seulement si vous la choisissez. Si vous demandez un remboursement, nous gardons votre nom, votre raison et votre justificatif, qui peut concerner votre santé. Il est rangé sous une forme illisible, ouvert par la compagnie d’assurance seule, et sert seulement à répondre à votre demande.
        </li>
        <li>
          <b>Notifications de l’app :</b> l’adresse technique de votre téléphone, liée à vos commandes. Elle sert à vous prévenir quand vos billets sont prêts, quand le QR code apparaît, si la date ou le lieu change, ou pour une information pratique sur vos sorties.
        </li>
        <li>
          <b>Nouveautés de l’app :</b> seulement si vous répondez oui quand l’app vous le propose, ou si vous activez « Recevoir les nouveautés » dans « Mes billets ». Nous gardons alors l’adresse technique de votre téléphone, même sans achat, pour vous annoncer des sorties. Si ce téléphone a servi à acheter, nous pouvons choisir ces annonces d’après vos achats. Ce réglage est coupé au départ, et vous pouvez le couper à tout moment dans « Mes billets » ; le couper efface cette adresse de la liste.
        </li>
        <li>
          <b>Protection des billets dans l’app :</b> si vous l’activez, c’est votre téléphone qui vérifie votre visage, votre empreinte ou votre code. L’app reçoit seulement oui ou non : rien n’est enregistré ni envoyé.
        </li>
        <li>
          <b>Installations de l’app :</b> le nombre de premières ouvertures par jour, sur iPhone et sur Android. C’est un simple compte : rien n’y permet de vous reconnaître.
        </li>
        <li>
          <b>Entrées :</b> heure et résultat du scan de chaque billet, pour éviter les doubles entrées.
        </li>
        <li>
          <b>Organisateurs :</b> nom, structure, adresse e-mail et mot de passe, conservé sous une forme illisible. Ces données servent à ouvrir et protéger leur espace, et à leur écrire au sujet de la plateforme.
        </li>
        <li>
          <b>Visites :</b> adresse IP et pages demandées, dans les journaux techniques du serveur, pour la sécurité et le dépannage.
        </li>
      </ul>
      <p>Nous ne vendons pas vos données. Nous ne vous envoyons pas de publicité, sauf si vous avez vous-même accepté les nouveautés dans l’app.</p>
      <h3>Qui y a accès</h3>
      <ul>
        <li>L’équipe 8Tickets, pour les besoins ci-dessus.</li>
        <li>L’organisateur, pour les ventes et les entrées de ses propres événements. Il ne voit votre nom, votre numéro et votre e-mail qu’en partie, sauf s’il vous a invité lui-même : il a alors saisi votre nom et votre e-mail.</li>
        <li>La compagnie d’assurance nommée à l’achat, pour les billets qu’elle assure. Elle voit votre numéro et votre e-mail en partie, et votre demande de remboursement si vous en faites une.</li>
        <li>FineoPay, notre prestataire de paiement, et votre opérateur Mobile Money ou votre banque.</li>
        <li>Notre hébergeur, Contabo. Les données sont stockées sur un serveur situé hors de la CEDEAO.</li>
        <li>Google, qui fournit les polices de caractères du site et reçoit à ce titre votre adresse IP. Si vous ajoutez un billet à Google Wallet, Google en reçoit aussi le contenu.</li>
        <li>Google (Firebase) et Apple, qui transmettent les notifications de l’app : ils reçoivent l’adresse technique du téléphone et le texte du message. Vous pouvez les couper dans les réglages du téléphone.</li>
      </ul>
      <h3>Combien de temps</h3>
      <ul>
        <li>Commandes et paiements : 10 ans, pour la comptabilité.</li>
        <li>Compte organisateur : jusqu’à sa suppression, puis le temps exigé par la loi.</li>
        <li>Inscription non terminée : valable 15 minutes, puis effacée à l’inscription suivante passé une heure.</li>
        <li>Recherche de billets perdus : code valable 15 minutes, effacé à la recherche suivante passé une heure.</li>
        <li>Adresse du téléphone pour les nouveautés : jusqu’à ce que vous coupiez le réglage, ou que l’app soit retirée du téléphone.</li>
        <li>Justificatif donné à l’assurance : effacé tout seul, en principe 30 jours après la réponse, ou tout de suite si vous annulez votre demande.</li>
        <li>Copies de sauvegarde : 14 jours.</li>
      </ul>
      <h3>Vos droits</h3>
      <p>
        Vous pouvez demander à voir vos données, à les corriger, à les faire effacer, ou vous opposer à leur utilisation pour un motif légitime. Écrivez à {CONTACT} en justifiant de votre identité. Certaines données d’achat doivent être gardées le temps prévu par la loi. Vous pouvez aussi saisir l’ARTCI, l’autorité ivoirienne de protection des données.
      </p>
      <h3>Cookies</h3>
      <p>Le site n’utilise ni cookie publicitaire ni mesure d’audience. Un cookie garde les organisateurs connectés pendant 30 jours. Votre navigateur garde aussi le lien de votre dernière commande, pour rouvrir vos billets ; vous pouvez l’effacer dans ses réglages.</p>
    </>
  );
}
