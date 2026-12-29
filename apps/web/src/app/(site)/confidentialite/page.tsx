import type { Metadata } from 'next';
import { Donnees } from '@/textes/Donnees';
import { CONTACT } from '@/textes/societe';
import { Texte } from '@/textes/Texte';

export const metadata: Metadata = { title: 'Confidentialité | 8Tickets', description: 'Les données que le site et l’app 8Tickets enregistrent, pourquoi, et vos droits.' };

export default function Page() {
  return (
    <Texte titre="Confidentialité" toujours>
      <p>Cette page explique ce que le site 8tickets.com et l’app 8Tickets enregistrent quand vous achetez un billet, et comment demander l’effacement de vos données. Une question ? Écrivez à {CONTACT}.</p>
      <Donnees />
    </Texte>
  );
}
