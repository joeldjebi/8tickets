import type { Metadata } from 'next';
import { champ, NOM } from '@/textes/societe';
import { Info, Texte } from '@/textes/Texte';

export const metadata: Metadata = { title: 'Conditions de vente | 8Tickets', description: 'Les règles d’achat, de remboursement et d’utilisation des billets 8Tickets.' };

export default function Page() {
  const rccm = champ('rccm').valeur;
  return (
    <Texte titre="Conditions de vente">
      <h2>1. Qui vend les billets</h2>
      <p>
        {NOM === '8Tickets' ? 'Le site 8tickets.com est exploité par 8Tickets' : `8tickets.com est exploité par ${NOM} (« 8Tickets »)`}
        {rccm && `, RCCM ${rccm}`}, <Info c="adresse" />.
      </p>
      <p>
        8Tickets vend les billets au nom et pour le compte de l’organisateur de chaque événement, dont le nom figure sur la page de l’événement. L’organisateur est responsable de l’événement : programme, horaires, accueil, sécurité. 8Tickets est responsable de la réservation, de l’encaissement et de la remise des billets.
      </p>
      <p>Ces conditions s’appliquent à tout achat sur le site. Vous pouvez les enregistrer ou les imprimer depuis votre navigateur.</p>

      <h2>2. Prix</h2>
      <p>Les prix sont en francs CFA, toutes taxes comprises. Les frais de commande éventuels sont affichés à part, avec le total, avant le paiement. Votre opérateur Mobile Money ou votre banque peut appliquer ses propres frais.</p>

      <h2>3. Commande</h2>
      <ol>
        <li>Vous choisissez un événement, puis vos places sur le plan, huit au maximum par commande.</li>
        <li>Vos places sont gardées 10 minutes. Passé ce délai sans paiement, elles sont remises en vente.</li>
        <li>Vous vérifiez les places, les frais et le total. Vous pouvez revenir en arrière pour corriger.</li>
        <li>Vous payez. Le paiement vaut acceptation de la commande et de ces conditions.</li>
        <li>Une fois le paiement confirmé, votre page de commande s’affiche avec vos billets, aussi envoyés par e-mail si vous avez donné votre adresse. Elle vaut accusé de réception.</li>
      </ol>
      <p>Si votre paiement arrive alors que les places ne sont plus disponibles, aucun billet n’est émis et la somme reçue vous est remboursée en entier.</p>

      <h2>4. Paiement</h2>
      <p>Les moyens de paiement disponibles sont affichés au moment de payer. Le paiement se termine sur la page sécurisée de notre prestataire. 8Tickets ne voit et ne garde ni votre code secret Mobile Money, ni votre numéro de carte.</p>
      <p>
        <b>Paiement en plusieurs fois.</b> Il est proposé pour certains billets. Le premier versement, le nombre de versements, la date limite et ce qui vous est rendu si vous arrêtez sont affichés avant de payer : ces conditions sont celles de votre commande et ne changent plus. Le billet est remis quand tout est payé.
      </p>
      <p>Selon l’événement, votre place est gardée jusqu’à la date limite, ou elle ne l’est pas. Dans ce deuxième cas, les billets restent en vente : s’il n’y en a plus avant votre dernier versement, vous n’avez pas de billet et vous êtes remboursé. Vous êtes aussi remboursé si vous arrêtez, si la date limite passe, ou si l’événement est annulé ou reporté, dans les conditions affichées avant le premier versement.</p>

      <h2>5. Billets</h2>
      <p>Chaque billet porte un QR code unique. Selon l’événement, il en existe deux sortes ; la page de vos billets indique la vôtre.</p>
      <p><b>Billet renforcé.</b> Il se présente sur un seul téléphone, dans l’app 8Tickets ou sur la page de vos billets. Son QR code apparaît quelques heures avant l’ouverture des portes et change sans arrêt : une capture d’écran ou une impression n’ouvre pas l’entrée. Le PDF est alors un reçu. Vous pouvez changer de téléphone avec un code reçu par e-mail, ou envoyer un billet à un proche : il quitte votre téléphone et n’est valable que chez lui. Sans téléphone utilisable, présentez-vous au guichet de l’entrée avec l’e-mail ou le numéro de l’achat.</p>
      <p><b>Billet standard.</b> Vous pouvez le présenter sur votre téléphone, en PDF ou imprimé, ou l’ajouter à Apple Wallet ou Google Wallet quand le bouton est proposé.</p>
      <p>Un QR code n’ouvre l’entrée qu’une fois : la première personne qui le présente entre. Ne publiez pas votre billet et ne partagez pas le lien de votre commande, car il donne accès aux billets.</p>
      <p>Gardez ce lien ou téléchargez vos billets dès l’achat. En cas de perte, touchez « J’ai déjà un billet » : un code est envoyé à l’adresse e-mail donnée à l’achat. Si vous n’en avez pas donné, écrivez-nous avec le numéro de téléphone utilisé pour payer.</p>

      <h2>6. Échange, rétractation et revente</h2>
      <p>Un billet correspond à une place retenue à une date précise. En dehors des cas prévus à l’article 7, il n’est ni repris ni échangé, sauf par la revente décrite ci-dessous ou si la loi vous donne le droit de vous rétracter. Dans ce cas, ce droit s’applique, et vous l’exercez en nous écrivant à l’adresse de l’article 10.</p>

      <p>
        <b>Revendre son billet.</b> Pour certains événements, vous pouvez demander la revente d’un billet que vous avez payé et qui n’a pas servi. Vous voyez avant de demander la somme que vous récupérez : le prix payé pour la place, moins les frais de l’opérateur affichés. Les frais de commande de votre achat ne sont pas rendus. 8Tickets peut refuser une demande, en vous disant pourquoi.
      </p>
      <p>8Tickets sert d’intermédiaire : nous proposons la place, encaissons l’acheteur et vous reversons votre part. La revente n’est pas garantie. Tant que la place n’est pas achetée, votre billet reste valable et vous pouvez le retirer de la vente, sauf pendant qu’un acheteur paie. Si elle n’est pas achetée avant l’heure limite affichée, vous gardez votre billet. Si elle est achetée, votre billet est annulé pour de bon et nous vous remboursons dans les 30 jours.</p>
      <p>
        <b>Acheter un billet en revente.</b> Le prix comprend le prix de départ et des frais de revente gardés par 8Tickets. Les deux sont affichés à part, avec le total, avant de payer. Un nouveau billet est créé pour vous et l’ancien ne marche plus. Ce billet ne peut pas être revendu une deuxième fois. Si l’événement est annulé, vous êtes remboursé du prix et des frais de revente.
      </p>
      <p>Revendre un billet 8Tickets par un autre moyen n’offre aucune garantie à l’acheteur : nous ne pouvons pas vérifier un billet vendu ailleurs.</p>

      <p>
        <b>Assurer son billet.</b> Pour certains événements, une compagnie d’assurance, nommée sur la page de paiement, propose d’assurer votre billet. C’est votre choix : la case n’est jamais cochée d’avance. Son prix, les cas couverts, les justificatifs demandés et la date limite pour demander sont affichés avant de payer.
      </p>
      <p>Si vous avez un empêchement couvert, demandez le remboursement depuis la page de votre billet, avec un justificatif. La compagnie l’étudie et répond seule. Votre billet reste valable en attendant. Si elle accepte, vous récupérez tout le prix du billet, votre billet est annulé pour de bon et la compagnie peut le remettre en vente. Si elle refuse, elle vous dit pourquoi et vous gardez votre billet. Les frais de commande et le prix de l’assurance ne sont pas rendus. L’assurance ne suit pas un billet envoyé ou revendu. Si l’événement est annulé, c’est l’article 7 qui s’applique et l’assurance vous est rendue aussi.</p>

      <h2>7. Annulation, report ou changement</h2>
      <ul>
        <li>
          <b>Événement annulé :</b> vous êtes remboursé du prix des billets et des frais de commande.
        </li>
        <li>
          <b>Événement reporté :</b> votre billet reste valable pour la nouvelle date. Si elle ne vous convient pas, vous pouvez demander le remboursement dans les 14 jours suivant l’annonce.
        </li>
        <li>
          <b>Changement important</b> de lieu ou de programme : vous pouvez demander le remboursement dans les mêmes conditions.
        </li>
      </ul>
      <p>Le remboursement est fait dans les 30 jours suivant l’annonce de l’annulation ou votre demande, si possible par le moyen de paiement utilisé à l’achat.</p>

      <h2>8. Le jour de l’événement</h2>
      <p>Respectez les horaires, le règlement de la salle et les consignes de sécurité. L’entrée peut être refusée à une personne sans billet valable, dont le billet a déjà été utilisé, ou dont le comportement met les autres en danger. Les conditions d’âge éventuelles sont fixées par l’organisateur.</p>

      <h2>9. Responsabilité</h2>
      <p>8Tickets répond de la bonne exécution de ses services, y compris quand elle fait appel à un prestataire. Sa responsabilité est écartée si le problème vient de votre fait ou d’un cas de force majeure. Rien dans ces conditions ne limite les droits que la loi vous garantit.</p>

      <h2>10. Réclamations et litiges</h2>
      <p>
        Écrivez à <Info c="email" /> ou appelez le <Info c="telephone" />, en indiquant l’événement et votre numéro de téléphone. Nous répondons sous 7 jours ouvrés.
      </p>
      <p>Ces conditions suivent le droit ivoirien. Nous cherchons d’abord une solution à l’amiable. À défaut, le litige est porté devant les tribunaux ivoiriens compétents.</p>
    </Texte>
  );
}
