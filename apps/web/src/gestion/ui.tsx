import Link from 'next/link';
import type { EventRow, ManagedEvent } from '@/lib/api';
import { francs, nombre, petiteDate, plural, shortDay, STATUS } from './format';
import { Icon, type ICONS } from './ico';

export function Titre({ titre, etat, children, action, retour }: { titre: string; etat?: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; retour?: [string, string] }) {
  return (
    <div className="entete">
      <div>
        {retour && (
          <Link className="retour" href={retour[0]}>
            <Icon name="retour" />
            {retour[1]}
          </Link>
        )}
        <div className="titre">
          <h1>{titre}</h1>
          {etat}
        </div>
        {children && <p>{children}</p>}
      </div>
      {action}
    </div>
  );
}

export const Creer = ({ href, children = 'Créer un événement' }: { href: string; children?: string }) => (
  <Link className="btn or" href={href}>
    <Icon name="creer" />
    {children}
  </Link>
);

/** Une ligne de réglage : ce que c'est à gauche, le choix à droite. */
export const Rangee = ({ titre, aide, erreur, children }: { titre: string; aide?: React.ReactNode; erreur?: string; children: React.ReactNode }) => (
  <div className="rangee">
    <div>
      <h3>{titre}</h3>
      {aide && (
        <p className="aide" role="status">
          {aide}
        </p>
      )}
    </div>
    <div>
      {children}
      <p className="erreur" role="alert">
        {erreur}
      </p>
    </div>
  </div>
);
export const Groupe = ({ titre, note, children }: { titre: string; note: string; children: React.ReactNode }) => (
  <section className="reglages">
    <header>
      <h2>{titre}</h2>
      <p>{note}</p>
    </header>
    <div>{children}</div>
  </section>
);

const Jauge = ({ part }: { part: number }) => <i className="jauge" style={{ '--p': `${part * 100}%` } as React.CSSProperties} />;

/** `part` : de 0 à 1, dessine une jauge sous le chiffre. */
export const Chiffre = ({ nom, valeur, note, part, icone }: { icone?: keyof typeof ICONS; nom: string; valeur: string; note?: string; part?: number }) => (
  <div className="chiffre">
    <span>
      {icone && <Icon name={icone} />}
      {nom}
    </span>
    <b>{valeur}</b>
    {note && <small>{note}</small>}
    {part !== undefined && <Jauge part={part} />}
  </div>
);

/** Avec une date, un événement en ligne déjà passé s'affiche « Terminé ». */
export const Etat = ({ status, startsAt, salesOpen = true }: { status: ManagedEvent['status']; startsAt?: string; salesOpen?: boolean }) => {
  const fini = status === 'published' && !!startsAt && startsAt <= new Date().toISOString();
  if (status === 'published' && !fini && !salesOpen) return <span className="etat submitted">Vente fermée</span>;
  return <span className={`etat ${fini ? '' : status}`}>{fini ? 'Terminé' : STATUS[status]}</span>;
};

export const Remplissage = ({ sold = 0, room, nom }: { sold?: number; room: number; nom?: string }) => (
  <span className="remplissage">
    <b>{nombre(sold)}</b> {nom} sur {nombre(room)}
    <Jauge part={room ? sold / room : 0} />
  </span>
);

const Affiche = ({ event: e }: { event: EventRow }) =>
  // eslint-disable-next-line @next/next/no-img-element
  e.coverFile ? <img src={`/api/covers/${e.coverFile}`} alt="" width={e.coverWidth} height={e.coverHeight} /> : null;

export function Evenements({ events, base, owner = false }: { events: EventRow[]; base: string; owner?: boolean }) {
  const argent = events.some((e) => e.revenueXof !== undefined);
  return (
    <div className="tableau">
      <table>
        <thead>
          <tr>
            <th>Événement</th>
            <th className="opt">Date</th>
            {owner && <th className="opt">Organisateur</th>}
            <th className="opt">État</th>
            <th className="opt">Places vendues</th>
            {argent && <th className="opt n">Ventes</th>}
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id} className="lien">
              <td>
                <span className="nom">
                  {e.coverFile ? <Affiche event={e} /> : <i className="vide" />}
                  <span>
                    <Link href={`${base}/${e.id}`}>{e.title}</Link>
                    <small className="opt">
                      {e.venueName}, {e.commune}
                    </small>
                    <small className="mob">
                      {shortDay(e.startsAt)}, {nombre(e.sold)} sur {nombre(e.room)} places
                    </small>
                    <span className="mob">
                      <Etat status={e.status} startsAt={e.startsAt} salesOpen={e.salesOpen} />
                    </span>
                  </span>
                </span>
              </td>
              <td className="opt date">{petiteDate(e.startsAt)}</td>
              {owner && <td className="opt">{e.organization}</td>}
              <td className="opt">
                <Etat status={e.status} startsAt={e.startsAt} salesOpen={e.salesOpen} />
              </td>
              <td className="opt">
                <Remplissage sold={e.sold} room={e.room} />
              </td>
              {argent && (
                <td className="opt n">
                  <b>{francs(e.revenueXof)}</b>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Classement en lignes : le rang, le nom, la quantité, le montant. */
export const Palmares = ({ lignes, vide = 'Rien sur cette période.' }: { lignes: { id?: string; name: string; seats: number; ticketsXof: number; href?: string }[]; vide?: string }) =>
  lignes.length ? (
    <ul className="rangs-carte">
      {lignes.slice(0, 5).map((l, i) => (
        <li key={l.id ?? l.name}>
          <i>{i + 1}</i>
          <span>
            {l.href ? <Link href={l.href}>{l.name}</Link> : l.name}
            <small>{plural(l.seats, 'billet', 'billets')}</small>
          </span>
          <b>{francs(l.ticketsXof)}</b>
        </li>
      ))}
    </ul>
  ) : (
    <p className="rien">{vide}</p>
  );

/** Une ligne avec un lien ressort en rouge quand il y a quelque chose à faire. */
export type ATraiter = { icone: keyof typeof ICONS; nom: string; valeur: number; argent?: boolean; href?: string };
export const Traiter = ({ lignes }: { lignes: ATraiter[] }) => (
  <section className="carte bloc">
    <h2>À traiter</h2>
    <ul className="rangs-carte">
      {lignes.map((l) => (
        <li key={l.nom} className={l.href && l.valeur > 0 ? 'urgent' : undefined}>
          <Icon name={l.icone} />
          <span>{l.nom}</span>
          <b>{l.argent ? francs(l.valeur) : nombre(l.valeur)}</b>
          {l.href && (
            <Link className="plus" href={l.href} aria-label={`Voir : ${l.nom}`}>
              Voir
            </Link>
          )}
        </li>
      ))}
    </ul>
  </section>
);
