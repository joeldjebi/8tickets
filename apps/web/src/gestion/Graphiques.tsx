import Link from 'next/link';
import type { Stats } from '@/lib/api';
import { Colonnes, HeuresGraphe } from './Colonnes';
import { francs, METHODS, nombre, plural, PROVIDERS, shortDay } from './format';
import { Chiffre } from './ui';

const Vide = ({ children = 'Rien sur cette période.' }: { children?: string }) => <p className="rien">{children}</p>;

/** Barres classées, la plus grande en haut : le nom, la barre, le chiffre. */
export function Classement({ lignes, vide }: { lignes: { cle: string; nom: string; valeur: number; texte: string; note?: string; href?: string }[]; vide?: string }) {
  if (!lignes.length) return <Vide>{vide}</Vide>;
  const max = Math.max(...lignes.map((l) => l.valeur)) || 1;
  return (
    <ul className="repartition">
      {lignes.slice(0, 8).map((l) => (
        <li key={l.cle}>
          {l.href ? <Link href={l.href}>{l.nom}</Link> : <span className="nom">{l.nom}</span>}
          <b>{l.texte}</b>
          <i className="barre-h" style={{ '--p': `${Math.max((l.valeur / max) * 100, l.valeur ? 2 : 0)}%` } as React.CSSProperties} />
          {l.note && <small>{l.note}</small>}
        </li>
      ))}
    </ul>
  );
}
export const parMoyen = (s: Stats) => {
  const total = s.methods.reduce((n, m) => n + m.amountXof, 0);
  return s.methods.map((m) => ({
    cle: `${m.provider}${m.method}`,
    nom: m.method ? (METHODS[m.method] ?? m.method) : 'Sans paiement en ligne',
    valeur: m.amountXof,
    texte: francs(m.amountXof),
    note: `${total ? Math.round((m.amountXof / total) * 100) : 0} % du total, ${plural(m.orders, 'commande', 'commandes')}${m.provider ? `, par ${PROVIDERS[m.provider] ?? m.provider}` : ''}`,
  }));
};
export const parNom = (list: { id?: string; name: string; seats: number; ticketsXof: number }[], href?: (id: string) => string) =>
  list.map((x) => ({ cle: x.id ?? x.name, nom: x.name, valeur: x.ticketsXof, texte: francs(x.ticketsXof), note: plural(x.seats, 'billet', 'billets'), href: href && x.id ? href(x.id) : undefined }));

/** À quelle heure les clients achètent. */
export function Heures({ heures }: { heures: Stats['hours'] }) {
  const max = Math.max(...heures.map((h) => h.orders));
  if (!max) return <Vide />;
  const pic = heures.find((h) => h.orders === max)!.hour;
  return (
    <>
      <p className="sous">
        Le plus d’achats entre {pic} h et {pic + 1} h ({plural(max, 'commande', 'commandes')}).
      </p>
      <HeuresGraphe heures={heures} />
    </>
  );
}

/** Commandes commencées : combien finissent par un paiement. */
export function Aboutis({ orders: o }: { orders: Stats['orders'] }) {
  const total = o.paid + o.abandoned + o.waiting;
  if (!total) return <Vide />;
  const R = 52;
  const C = 2 * Math.PI * R;
  const lignes = [
    ['payees', 'Payées', o.paid],
    ['abandonnees', 'Abandonnées', o.abandoned],
    ['attente', 'En cours', o.waiting],
  ] as const;
  let debut = 0;
  const part = o.paid + o.abandoned ? o.paid / (o.paid + o.abandoned) : 0;
  return (
    <div className="anneau">
      <svg viewBox="0 0 132 132" role="img" aria-label={`${Math.round(part * 100)} % des commandes commencées sont payées`}>
        <circle cx="66" cy="66" r={R} className="fond" />
        {lignes.map(([cle, , v]) => {
          if (!v) return null;
          const l = (v / total) * C;
          const gap = total > v ? Math.min(3, l / 3) : 0;
          const el = <circle key={cle} cx="66" cy="66" r={R} className={cle} strokeDasharray={`${Math.max(l - gap, 0.5)} ${C}`} strokeDashoffset={-debut} />;
          debut += l;
          return el;
        })}
        <text x="66" y="68" textAnchor="middle" className="grand-nombre">
          {Math.round(part * 100)} %
        </text>
        <text x="66" y="86" textAnchor="middle" className="petit-texte">
          payées
        </text>
      </svg>
      <div>
        <p className="sous">{Math.round(part * 100)} % des commandes commencées sont payées.</p>
        <dl className="legende">
          {lignes.map(([cle, nom, v]) => (
            <div key={cle}>
              <dt>
                <i className={`pastille ${cle}`} />
                {nom}
              </dt>
              <dd>{nombre(v)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/** Écart avec la période d'avant, en toutes lettres. */
const ecart = (now: number, before?: number) => {
  if (before === undefined) return undefined;
  if (!before) return now ? 'Rien la période d’avant' : 'Comme la période d’avant';
  const p = Math.round(((now - before) / before) * 100);
  return p === 0 ? 'Comme la période d’avant' : `${p > 0 ? '▲' : '▼'} ${nombre(Math.abs(p))} % sur la période d’avant`;
};
/** `enPlus` : d'autres cartes, propres à la vue d'ensemble. */
export const Cles = ({ stats: s, admin, enPlus }: { stats: Stats; admin: boolean; enPlus?: React.ReactNode }) => {
  const { totals: t, previous: p } = s;
  return (
    <div className={`chiffres${enPlus ? ' six' : ''}`}>
      <Chiffre icone="ventes" nom="Ventes de billets" valeur={francs(t.ticketsXof)} note={ecart(t.ticketsXof, p?.ticketsXof) ?? plural(t.orders, 'commande', 'commandes')} />
      <Chiffre icone="valide" nom="Billets vendus" valeur={nombre(t.seats)} note={ecart(t.seats, p?.seats) ?? plural(t.buyers, 'acheteur', 'acheteurs')} />
      {admin ? (
        <Chiffre icone="argent" nom="Revenus de 8Tickets" valeur={francs(t.commissionXof + t.feesXof)} note={`Commission ${francs(t.commissionXof)}, frais ${francs(t.feesXof)}`} />
      ) : (
        <Chiffre icone="argent" nom="Vous revient" valeur={francs(t.netXof)} note={`Commission retenue : ${francs(t.commissionXof)}`} />
      )}
      <Chiffre icone="acheteurs" nom="Panier moyen" valeur={francs(t.orders ? Math.round(t.ticketsXof / t.orders) : 0)} note={`${plural(t.buyers, 'acheteur', 'acheteurs')}, ${plural(t.orders, 'commande', 'commandes')}`} />
      {enPlus}
    </div>
  );
};

/** Courbe des ventes, dans sa carte. */
export const Courbe = ({ stats: s }: { stats: Stats }) => (
  <section className="carte bloc">
    <Colonnes serie={s.series} pas={s.step} periode={`du ${shortDay(s.from)} au ${shortDay(s.to)}`} />
  </section>
);
