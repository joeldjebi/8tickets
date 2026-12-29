import Link from 'next/link';
import type { BuyerList, BuyerRow, Paged, SaleList, SaleRow } from '@/lib/api';
import { versApi, vers, type Valeurs } from './filtre';
import { francs, hour, METHODS, nombre, petiteDate, plural, PROVIDERS } from './format';
import { Icon } from './ico';

export const taux = (bp: number) => `${String(bp / 100).replace('.', ',')} %`;

/** Le tableau affiché, en entier et avec ses filtres, dans un fichier. */
export function Fichiers({ admin, genre, valeurs, fixes, vide }: { admin: boolean; genre: 'ventes' | 'acheteurs' | 'evenements' | 'organisateurs' | 'spectateurs'; valeurs: Valeurs; fixes?: Valeurs; vide?: boolean }) {
  if (vide) return null;
  const url = (format: string) => {
    const u = versApi(`/api/${admin ? 'admin' : 'organizer'}/reports/export/${genre}`, { ...valeurs, page: '' }, fixes);
    return `${u}${u.includes('?') ? '&' : '?'}format=${format}`;
  };
  return (
    <div className="fichiers" role="group" aria-label="Exporter le tableau">
      <a href={url('xlsx')} download>
        <Icon name="fichier" />
        Excel
      </a>
      <a href={url('csv')} download>
        <Icon name="fichier" />
        CSV
      </a>
    </div>
  );
}

export function Pages({ page, pages, total, chemin, valeurs, un, plusieurs }: Paged & { chemin: string; valeurs: Valeurs; un: string; plusieurs: string }) {
  const lien = (p: number, texte: string) => (
    <Link className="btn cl" href={vers(chemin, valeurs, { page: p > 1 ? String(p) : '' })}>
      {texte}
    </Link>
  );
  return (
    <div className="pages">
      <span>
        {plural(total, un, plusieurs)}
        {pages > 1 && `, page ${nombre(page)} sur ${nombre(pages)}`}
      </span>
      {pages > 1 && (
        <div className="gestes">
          {page > 1 && lien(page - 1, 'Page précédente')}
          {page < pages && lien(page + 1, 'Page suivante')}
        </div>
      )}
    </div>
  );
}

/** Une adresse longue se coupe avant « @ », pas au milieu du nom. */
export const Mail = ({ children }: { children: string }) => {
  const i = children.lastIndexOf('@');
  return (
    <small className="mail">
      {children.slice(0, i)}
      <wbr />
      {children.slice(i)}
    </small>
  );
};
const Moyen = ({ s, admin }: { s: SaleRow; admin: boolean }) => (
  <>
    <span className="moyen" data-moyen={s.method ?? ''}>
      {s.method ? (METHODS[s.method] ?? s.method) : 'Sans paiement'}
    </span>
    {admin && s.provider && <small>{PROVIDERS[s.provider] ?? s.provider}</small>}
  </>
);
const Places = ({ s }: { s: SaleRow }) => (
  <>
    {s.categories.map((c) => `${c.name} ×${nombre(c.count)}`).join(', ')}
    <small>{!s.seats?.length || s.seats[0].startsWith('Libre ') ? 'Placement libre' : s.seats.slice(0, 3).join(', ') + (s.count > 3 ? '…' : '')}</small>
  </>
);

/** Achats. `evenement` : montrer l'événement de chaque ligne. */
export function Ventes({ list, admin, evenement = true }: { list: SaleList['list']; admin: boolean; evenement?: boolean }) {
  const suivi = (id: string) => `/${admin ? 'admin' : 'organisateur'}/evenements/${id}/ventes`;
  return (
    <div className="tableau">
      <table>
        <thead>
          <tr>
            <th className="opt">Date</th>
            <th>Client</th>
            {evenement && <th className="opt">Événement</th>}
            <th className={evenement ? 'large' : 'opt'}>Billets</th>
            <th className="opt">Paiement</th>
            <th className="opt">Entrées</th>
            <th className="large n">Commission</th>
            <th className="n">Montant</th>
          </tr>
        </thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.id}>
              <td className="opt date">
                {petiteDate(s.paidAt)}
                <small>{hour(s.paidAt)}</small>
              </td>
              <td>
                <b>{s.phone ?? (s.email ? 'Sans numéro' : 'Sans coordonnées')}</b>
                {s.email && <Mail>{s.email}</Mail>}
                <small className="mob">
                  {evenement && `${s.event}, `}
                  {petiteDate(s.paidAt)}, {hour(s.paidAt)}
                </small>
              </td>
              {evenement && (
                <td className="opt titre-ev">
                  <Link href={suivi(s.eventId)}>{s.event}</Link>
                  {admin && (
                    <small>
                      <Link href={`/admin/organisateurs/${s.orgId}`}>{s.organization}</Link>
                    </small>
                  )}
                </td>
              )}
              <td className={evenement ? 'large' : 'opt'}>
                <Places s={s} />
              </td>
              <td className="opt">
                <Moyen s={s} admin={admin} />
                {s.reference && <small className="ref">{s.reference}</small>}
              </td>
              <td className="opt">
                {nombre(s.entered)} sur {nombre(s.count)}
              </td>
              <td className="large n">
                {francs(s.commissionXof)}
                <small>{taux(s.commissionBp)}</small>
              </td>
              <td className="n">
                <b>{francs(admin ? s.totalXof : s.ticketsXof)}</b>
                {admin && s.feeXof > 0 && <small>dont {francs(s.feeXof)} de frais</small>}
                <small className="mob">{plural(s.count, 'billet', 'billets')}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const nomDe = (b: BuyerRow) => b.phone ?? b.email ?? '?';
/** Clients. Un clic montre leurs achats, dans `chemin`. */
export function Acheteurs({ list, admin, chemin }: { list: BuyerList['list']; admin: boolean; chemin: string }) {
  return (
    <div className="tableau">
      <table>
        <thead>
          <tr>
            <th>Client</th>
            <th className="opt">Événements</th>
            <th className="opt n">Commandes</th>
            <th className="opt n">Billets</th>
            <th className="large">Premier achat</th>
            <th className="opt">Dernier achat</th>
            <th className="n">{admin ? 'Total payé' : 'Total'}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((b) => (
            <tr key={b.id} className="lien">
              <td>
                <span className="nom">
                  <i className="rond clair" aria-hidden="true">
                    <Icon name="acheteurs" />
                  </i>
                  <span>
                    <Link href={`${chemin}${chemin.includes('?') ? '&' : '?'}q=${encodeURIComponent(nomDe(b))}`}>{nomDe(b)}</Link>
                    {b.phone && b.email && <Mail>{b.email}</Mail>}
                    <small className="mob">
                      {plural(b.seats, 'billet', 'billets')}, {petiteDate(b.lastAt)}
                    </small>
                  </span>
                </span>
              </td>
              <td className="opt">
                {b.events[0]}
                {b.events.length > 1 && <small>et {plural(b.events.length - 1, 'autre', 'autres')}</small>}
              </td>
              <td className="opt n">{nombre(b.orders)}</td>
              <td className="opt n">{nombre(b.seats)}</td>
              <td className="large date">{petiteDate(b.firstAt)}</td>
              <td className="opt date">{petiteDate(b.lastAt)}</td>
              <td className="n">
                <b>{francs(admin ? b.totalXof : b.ticketsXof)}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
