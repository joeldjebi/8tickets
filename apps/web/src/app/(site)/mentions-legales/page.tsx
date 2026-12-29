import type { Metadata } from 'next';
import { Donnees } from '@/textes/Donnees';
import { champ, NOM } from '@/textes/societe';
import { Ligne, Texte } from '@/textes/Texte';

export const metadata: Metadata = { title: 'Mentions légales | 8Tickets', description: 'Éditeur, hébergeur et protection des données personnelles sur 8tickets.com.' };

export default function Page() {
  const artci = champ('artci').valeur;
  return (
    <Texte titre="Mentions légales">
      <h2>Éditeur du site</h2>
      <dl>
        <dt>Éditeur</dt>
        <dd>{NOM}</dd>
        <Ligne nom="Capital social" c="capital" />
        <Ligne nom="RCCM" c="rccm" />
        <Ligne nom="Compte contribuable" c="ncc" />
        <Ligne nom="Adresse" c="adresse" />
        <Ligne nom="Téléphone" c="telephone" />
        <Ligne nom="E-mail" c="email" />
        <Ligne nom="Directeur de la publication" c="responsable" />
      </dl>

      <h2>Hébergeur</h2>
      <p>Contabo GmbH, Welfenstraße 22, 81541 Munich, Allemagne.</p>

      <h2>Contenus</h2>
      <p>Le nom 8Tickets, le logo, les textes et les animations du site appartiennent à l’éditeur. Les affiches et descriptions des événements restent la propriété de leurs organisateurs. Leur reproduction demande l’accord de leur propriétaire.</p>

      <h2 id="donnees">Données personnelles</h2>
      <p>
        {NOM} est responsable du traitement de vos données.{artci && ` Référence ARTCI : ${artci}.`}
      </p>
      <Donnees />
    </Texte>
  );
}
