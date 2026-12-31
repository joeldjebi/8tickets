import '@/gestion/confort.css';
import Link from 'next/link';
import { Icon, type ICONS } from '@/gestion/ico';
import { nombre, plural } from '@/gestion/format';
import type { Settings } from '@/gestion/PaymentSettings';
import type { Annonces, Versions } from '@/gestion/types-app';
import type { Assurances } from '@/gestion/types-assurances';
import type { Reventes } from '@/gestion/types-reventes';
import type { TranchesGenerales } from '@/gestion/types-tranches';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Protection } from '@/lib/api';

type Ligne = { cle: string; icone: keyof typeof ICONS; nom: string; aide: string; valeur: string; alerte?: boolean };
const pourcent = (n: number) => `${String(n).replace('.', ',')} %`;

/** Tous les réglages généraux, avec leur valeur du moment. */
export default async function Page() {
  await requireRole('super_admin');
  const [paiements, commission, offerts, reductions, tranches, reventes, protection, annonces, app, assurances] = await Promise.all([
    asUser<Settings>('/admin/payments'),
    asUser<{ percent: number }>('/admin/commission'),
    asUser<{ max: number }>('/admin/free-tickets'),
    asUser<{ allowed: boolean }>('/admin/promos'),
    asUser<TranchesGenerales>('/admin/instalments'),
    asUser<Reventes>('/admin/resales'),
    asUser<Protection>('/admin/protection'),
    asUser<Annonces>('/admin/announcements'),
    asUser<Versions>('/admin/app/releases'),
    asUser<Assurances>('/admin/insurance'),
  ]);
  const moyens = paiements!.methods.filter((m) => m.active).length;
  const groupes: [string, Ligne[]][] = [
    [
      'Argent',
      [
        { cle: 'paiements', icone: 'paiements', nom: 'Moyens de paiement', aide: 'Opérateurs, logos, noms et ordre', valeur: moyens ? plural(moyens, 'moyen proposé', 'moyens proposés') : 'Aucun moyen proposé', alerte: !moyens },
        { cle: 'commission', icone: 'argent', nom: 'Commission', aide: 'Votre part sur chaque vente', valeur: pourcent(commission!.percent) },
        {
          cle: 'tranches',
          icone: 'historique',
          nom: 'Paiement en plusieurs fois',
          aide: 'Versements, délais et remboursements',
          valeur: tranches!.rules.allowed ? `Autorisé, ${nombre(tranches!.rules.maxPayments)} fois au plus` : 'Interdit',
        },
        { cle: 'revente', icone: 'partage', nom: 'Revente de billets', aide: 'Accord, frais et fin des reventes', valeur: reventes!.rules.on ? `Activée, frais de ${pourcent(reventes!.rules.markupPercent)}` : 'Désactivée' },
        { cle: 'assurance', icone: 'securite', nom: 'Assurance des billets', aide: 'Activer, et délai de réponse', valeur: assurances!.rules.on ? 'Activée' : 'Désactivée' },
      ],
    ],
    [
      'Billets',
      [
        { cle: 'securite', icone: 'securite', nom: 'Sécurité des billets', aide: 'QR code fixe ou qui change', valeur: protection!.secured ? 'Renforcés' : 'Standard' },
        { cle: 'client', icone: 'acheteurs', nom: 'Coordonnées du client', aide: 'Ce qu’il donne pour acheter', valeur: paiements!.emailRequired ? 'E-mail obligatoire' : 'E-mail facultatif' },
        { cle: 'reductions', icone: 'reduction', nom: 'Réductions', aide: 'Codes créés par les organisateurs', valeur: reductions!.allowed ? 'Autorisées' : 'Interdites' },
        { cle: 'offerts', icone: 'cadeau', nom: 'Billets sans commission', aide: 'Invitations et billets papier', valeur: `${nombre(offerts!.max)} par événement` },
      ],
    ],
    [
      'App mobile',
      [
        { cle: 'annonces', icone: 'messages', nom: 'Annonce des nouveaux événements', aide: 'Notification automatique', valeur: annonces!.rules.enabled ? `De ${annonces!.rules.fromHour} h à ${annonces!.rules.toHour} h` : 'Coupée' },
        { cle: 'versions', icone: 'mobile', nom: 'Messages de mise à jour', aide: 'Fréquence des rappels', valeur: `Toutes les ${app!.rules.minorHours} h ou ${app!.rules.mediumHours} h` },
      ],
    ],
  ];
  return (
    <>
      <Titre titre="Paramètres">Les réglages généraux de 8Tickets. Pour une exception, ouvrez la page de l’événement.</Titre>
      {groupes.map(([titre, lignes]) => (
        <section className="carte bloc" key={titre}>
          <h2>{titre}</h2>
          <ul className="parametres">
            {lignes.map((l) => (
              <li key={l.cle}>
                <Link href={`/admin/parametres/${l.cle}`}>
                  <Icon name={l.icone} />
                  <span>
                    <b>{l.nom}</b>
                    <small>{l.aide}</small>
                  </span>
                  <em className={l.alerte ? 'manque' : undefined}>{l.valeur}</em>
                  <Icon name="suite" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
