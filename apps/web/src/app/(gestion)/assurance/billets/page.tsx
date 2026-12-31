import { lire, type Recherche } from '@/gestion/filtre';
import { francs, petiteDate } from '@/gestion/format';
import { Pages } from '@/gestion/Tableaux';
import type { BilletsAssures } from '@/gestion/types-assurances';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('insurer', 'assistant');
  const { page = '1' } = await lire(searchParams);
  const r = (await asUser<BilletsAssures>(`/insurer/tickets?page=${encodeURIComponent(page)}`)) ?? { list: [], page: 1, pages: 1, total: 0 };
  return (
    <>
      <Titre titre="Billets assurés">Les noms et numéros complets restent chez 8Tickets.</Titre>
      <section className="carte bloc">
        {r.list.length ? (
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Billet</th>
                  <th className="opt">Client</th>
                  <th className="opt">Acheté le</th>
                  <th className="n">Prix du billet</th>
                  <th className="opt n">Assurance</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {r.list.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <b>{t.event}</b>
                      <small>
                        {t.category}, {t.place}
                      </small>
                    </td>
                    <td className="opt">{t.email ?? 'Sans e-mail'}</td>
                    <td className="opt date">{petiteDate(t.paidAt)}</td>
                    <td className="n">{francs(t.priceXof)}</td>
                    <td className="opt n">
                      {francs(t.premiumXof)}
                      <small>dont {francs(t.commissionXof)} pour 8Tickets</small>
                    </td>
                    <td>
                      {t.cancelled ? (
                        <span className="etat">Événement annulé</span>
                      ) : t.claim === 'accepted' ? (
                        <span className="etat">Remboursé</span>
                      ) : t.claim === 'sent' ? (
                        <span className="etat submitted">Demande en cours</span>
                      ) : (
                        <span className="etat published">Assuré</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rien">{r.total ? 'Cette page est vide.' : 'Aucun billet assuré pour le moment.'}</p>
        )}
        {r.total > 0 && <Pages page={r.page} pages={r.pages} total={r.total} chemin="/assurance/billets" valeurs={{}} un="billet" plusieurs="billets" />}
      </section>
    </>
  );
}
