import { notFound } from 'next/navigation';
import { ReglesAnnoncesAuto } from '@/gestion/AnnoncesAuto';
import { ReglesAssurance } from '@/gestion/Assurances';
import { Commission } from '@/gestion/Commission';
import { EmailObligatoire, PaymentSettings, type Settings } from '@/gestion/PaymentSettings';
import { Plafond } from '@/gestion/Plafond';
import { ReglageProtection } from '@/gestion/ProtectionBillets';
import { Reductions } from '@/gestion/Reductions';
import { ReglesRevente } from '@/gestion/ReglesRevente';
import { ReglesTranches } from '@/gestion/ReglesTranches';
import type { Annonces, Versions } from '@/gestion/types-app';
import type { Assurances } from '@/gestion/types-assurances';
import type { Reventes } from '@/gestion/types-reventes';
import type { TranchesGenerales } from '@/gestion/types-tranches';
import { Titre } from '@/gestion/ui';
import { DelaisVersions } from '@/gestion/VersionsApp';
import { asUser, requireRole, type Protection } from '@/lib/api';

/** Une rubrique : son titre, ce qu'elle règle, son contenu. */
const RUBRIQUES: Record<string, [titre: string, aide: string, contenu: () => Promise<React.ReactNode>]> = {
  paiements: ['Moyens de paiement', 'Un changement s’applique tout de suite aux prochains paiements.', async () => <PaymentSettings initial={(await asUser<Settings>('/admin/payments'))!} />],
  commission: ['Commission', 'Votre part sur le prix des billets.', async () => <Commission value={(await asUser<{ percent: number }>('/admin/commission'))!.percent} />],
  tranches: ['Paiement en plusieurs fois', 'Le client paie son billet petit à petit. Il le reçoit quand tout est payé.', async () => <ReglesTranches regles={(await asUser<TranchesGenerales>('/admin/instalments'))!.rules} />],
  revente: ['Revente de billets', 'Un client ne peut plus venir : il remet son billet en vente.', async () => <ReglesRevente regles={(await asUser<Reventes>('/admin/resales'))!.rules} />],
  assurance: [
    'Assurance des billets',
    'Un client a un empêchement : son assurance lui rend le prix du billet.',
    async () => {
      const { rules, list } = (await asUser<Assurances>('/admin/insurance'))!;
      return <ReglesAssurance regles={rules} compagnies={list.filter((c) => c.offerAt && !c.paused).length} />;
    },
  ],
  securite: ['Sécurité des billets', 'Ce qui empêche un billet d’être copié ou utilisé deux fois. Un changement s’applique tout de suite.', async () => <ReglageProtection initial={(await asUser<Protection>('/admin/protection'))!} />],
  client: ['Coordonnées du client', 'Ce qu’il doit donner pour acheter un billet.', async () => <EmailObligatoire initial={(await asUser<Settings>('/admin/payments'))!.emailRequired} />],
  reductions: ['Réductions', 'Les promotions faites par les organisateurs.', async () => <Reductions value={(await asUser<{ allowed: boolean }>('/admin/promos'))!.allowed} />],
  offerts: ['Billets sans commission', 'Les invitations gratuites et les billets papier.', async () => <Plafond value={(await asUser<{ max: number }>('/admin/free-tickets'))!.max} />],
  annonces: [
    'Annonce des nouveaux événements',
    'Une notification part toute seule quand vous validez un événement.',
    async () => {
      const { rules, waiting } = (await asUser<Annonces>('/admin/announcements'))!;
      return <ReglesAnnoncesAuto key={JSON.stringify(rules)} rules={rules} attente={waiting.length} />;
    },
  ],
  versions: [
    'Messages de mise à jour',
    'Quand une nouvelle version de l’app est annoncée, à quel rythme le rappeler.',
    async () => {
      const { rules } = (await asUser<Versions>('/admin/app/releases'))!;
      return <DelaisVersions key={`${rules.minorHours}-${rules.mediumHours}`} rules={rules} />;
    },
  ],
};

export default async function Page({ params }: { params: Promise<{ rubrique: string }> }) {
  await requireRole('super_admin');
  const { rubrique } = await params;
  if (!Object.hasOwn(RUBRIQUES, rubrique)) notFound();
  const [titre, aide, contenu] = RUBRIQUES[rubrique];
  return (
    <>
      <Titre titre={titre} retour={['/admin/parametres', 'Paramètres']}>
        {aide}
      </Titre>
      {await contenu()}
    </>
  );
}
