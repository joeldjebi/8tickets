import Link from 'next/link';
import { francs, nombre, petiteDate } from '@/gestion/format';
import type { AccueilAssurance } from '@/gestion/types-assurances';
import { Chiffre, Titre } from '@/gestion/ui';
import { asUser, requireRole } from '@/lib/api';

export default async function Page() {
  const me = await requireRole('insurer', 'assistant');
  const d = (await asUser<AccueilAssurance>('/insurer/overview'))!;
  const { accounts: c, totals: t } = d;
  const manque = Math.max(0, c.dueXof - c.keptXof);
  const [ton, titre, texte, href, bouton]: [string, string, string, string?, string?] = !d.ready
    ? ['attend', 'Faites votre offre', 'Votre taux, vos cas remboursés : sans offre, aucun billet n’est assuré.', '/assurance/offre', 'Faire mon offre']
    : d.paused
      ? ['attend', 'La vente de vos assurances est arrêtée', '8Tickets l’a suspendue. Les billets déjà assurés le restent.']
      : t.open
        ? [
            t.late ? 'alerte' : 'attend',
            t.open > 1 ? `${nombre(t.open)} clients attendent votre réponse` : 'Un client attend votre réponse',
            t.late ? `${nombre(t.late)} en retard : répondez en premier.` : 'Regardez son justificatif, puis remboursez ou refusez.',
            '/assurance/demandes',
            'Voir les demandes',
          ]
        : manque
          ? ['alerte', `Il manque ${francs(manque)} pour rembourser vos clients`, 'Envoyez cette somme à 8Tickets.', '/assurance/comptes', 'Voir mes comptes']
          : d.open
            ? ['ok', 'Tout va bien', 'Votre offre est proposée au moment de payer. Aucune demande n’attend.']
            : ['attend', 'Votre offre est prête', '8Tickets n’a pas encore ouvert l’assurance aux clients.'];
  // Les comptes sont au responsable.
  const voit = href !== '/assurance/offre' && href !== '/assurance/comptes' ? true : me.access === 'owner';
  return (
    <>
      <Titre titre="Vue d’ensemble" />
      <section className={`situation ${ton}`} aria-label="Où vous en êtes">
        <div>
          <h2>{titre}</h2>
          <p>{texte}</p>
        </div>
        {href && voit && (
          <Link className="btn or" href={href}>
            {bouton}
          </Link>
        )}
      </section>
      <div className="chiffres">
        <Chiffre nom="Billets assurés" valeur={nombre(c.policies)} />
        <Chiffre nom="Assurances vendues" valeur={francs(c.premiumsXof)} note={`${francs(c.commissionXof)} pour 8Tickets`} />
        <Chiffre nom="Remboursements acceptés" valeur={francs(c.claimsXof)} note={t.accepted > 1 ? `${nombre(t.accepted)} billets` : `${nombre(t.accepted)} billet`} />
        <Chiffre nom="Récupéré en revente" valeur={francs(c.resoldXof)} />
      </div>
      <section className="carte bloc">
        <h2>Par événement</h2>
        {d.events.length ? (
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Événement</th>
                  <th className="n">Billets</th>
                  <th className="opt n">Assurances</th>
                  <th className="opt n">Prix des billets</th>
                  <th className="opt n">Remboursés</th>
                </tr>
              </thead>
              <tbody>
                {d.events.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <b>{e.title}</b>
                      <small>{petiteDate(e.startsAt)}</small>
                    </td>
                    <td className="n">{nombre(e.policies)}</td>
                    <td className="opt n">{francs(e.premiumsXof)}</td>
                    <td className="opt n">{francs(e.coverXof)}</td>
                    <td className="opt n">{nombre(e.claims)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rien">Aucun billet assuré pour le moment.</p>
        )}
      </section>
    </>
  );
}
