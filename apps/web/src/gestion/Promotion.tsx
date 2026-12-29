'use client';

import { useState } from 'react';
import type { ManagedEvent } from '@/lib/api';
import type { Promotion as Donnees } from '@/lib/vendre';
import { francs, nombre, petiteDate, plural } from './format';
import { Groupe } from './ui';
import { useVendre } from './useVendre';

const invitation = (e: ManagedEvent, url: string) => `${e.title}, le ${petiteDate(e.startsAt)}. Prenez vos places ici : ${url}`;

/** Copie une adresse, ou l'envoie avec les applications du téléphone. */
function Partage({ event, url, nom }: { event: ManagedEvent; url: string; nom?: string }) {
  const [copie, setCopie] = useState(false);
  async function copier() {
    try {
      await navigator.clipboard.writeText(url);
      setCopie(true);
      setTimeout(() => setCopie(false), 2500);
    } catch {
      prompt('Copiez cette adresse :', url);
    }
  }
  const de = nom ? ` : ${nom}` : '';
  return (
    <div className="gestes">
      <a className={`btn ${nom ? 'cl' : 'or'}`} href={`https://wa.me/?text=${encodeURIComponent(invitation(event, url))}`} target="_blank" rel="noreferrer" aria-label={`Envoyer sur WhatsApp${de}`}>
        {nom ? 'WhatsApp' : 'Envoyer sur WhatsApp'}
      </a>
      {!nom && (
        <a className="btn cl" href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer">
          Facebook
        </a>
      )}
      <button type="button" className="btn cl" onClick={() => void copier()} aria-label={`Copier le lien${de}`}>
        {copie ? 'Lien copié' : 'Copier le lien'}
      </button>
    </div>
  );
}

type Genre = 'percent' | 'amountXof' | 'oneFree';
const GENRES: [Genre, string, string][] = [
  ['percent', 'Un pourcentage', 'Par exemple 20 % de moins'],
  ['amountXof', 'Un montant', 'Par exemple 1 000 F de moins par place'],
  ['oneFree', '1 acheté, 1 offert', 'Pour 2 places prises, le client en paie une'],
];

/** `vue` : « promo » pour les réductions, « partage » pour les liens et la liste d'attente. `argent` : faux pour un assistant. `createur` : faux pour le super admin, qui voit les codes d'un autre et peut les arrêter. */
export function Promotion({ event: e, argent, vue, createur = true }: { event: ManagedEvent; argent: boolean; vue: 'promo' | 'partage'; createur?: boolean }) {
  const url = `/organizer/events/${e.id}`;
  const { data: d, busy, error, agir } = useVendre<Donnees>(`${url}/promotion`);
  const [genre, setGenre] = useState<Genre>('percent');
  const [ou, setOu] = useState('');
  const nomme = e.ticketTypes.map((t) => t.name);

  async function creerCode(form: HTMLFormElement) {
    const f = new FormData(form);
    const n = (k: string) => (f.get(k) ? Number(f.get(k)) : undefined);
    setOu('code');
    const choisies = f.getAll('categories') as string[];
    const ok = await agir(`${url}/promos`, 'POST', {
      code: f.get('code'),
      [genre]: genre === 'oneFree' ? true : n('remise'),
      maxSeats: n('maxSeats'),
      endsAt: f.get('fin') ? `${String(f.get('fin'))}T23:59:59Z` : undefined,
      // Toutes cochées : le code vaut partout.
      categories: choisies.length === nomme.length ? undefined : choisies,
    });
    if (ok) form.reset();
  }
  async function creerLien(form: HTMLFormElement) {
    setOu('lien');
    if (await agir(`${url}/links`, 'POST', { name: new FormData(form).get('name') })) form.reset();
  }

  return (
    <>
      {vue === 'partage' && (
        <Groupe titre="Partager" note="L’adresse de votre événement, à envoyer partout.">
          <div className="volet">
            <p className="adresse">{d?.url ?? ' '}</p>
            {d && <Partage event={e} url={d.url} />}
            <p className="aide">Sur un téléphone où l’application 8Tickets est installée, ce lien peut l’ouvrir directement.</p>
          </div>
        </Groupe>
      )}

      {vue === 'promo' && argent && (
        <Groupe titre="Codes promo" note={createur ? 'Le client écrit ce code au moment de payer. La remise est retirée de vos ventes, et la commission se calcule sur le prix payé.' : 'Seul l’organisateur en crée, car la remise est retirée de ses ventes. Vous pouvez en arrêter un.'}>
          {d && !d.allowed && (
            <p className="avis">
              {createur ? '8Tickets ne permet pas de réduction sur cet événement. ' : 'Vous ne permettez pas de réduction sur cet événement. '}
              {!!d.promos.length && 'Les codes ci-dessous ne marchent plus. '}
              {createur ? 'Une question ? Écrivez à 8Tickets.' : 'Cela se change dans « Commission et plafond ».'}
            </p>
          )}
          {d && !createur && !d.promos.length && <p>L’organisateur n’a pas encore créé de code.</p>}
          {!!d?.promos.length && (
            <div className="volet">
              <div className="tableau">
                <table>
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th className="opt">Limites</th>
                      <th className="n">Places</th>
                      <th className="opt n">Remises</th>
                      <th className="n">Ventes</th>
                      <th>
                        <span className="vh">Geste</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.promos.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <b>{p.code}</b>
                          <br />
                          <small className="doux">
                            {p.oneFree ? '1 acheté, 1 offert' : `−${p.percent ? `${p.percent} %` : francs(p.amountXof!)}`}
                            {!p.active && ', arrêté'}
                            {p.active && p.endsAt && p.endsAt <= new Date().toISOString() && ', terminé'}
                          </small>
                        </td>
                        <td className="opt">
                          <small>
                            {p.categories ? p.categories.join(', ') : 'Toutes les places'}
                            {p.endsAt && (
                              <>
                                <br />
                                jusqu’au {petiteDate(p.endsAt)}
                              </>
                            )}
                          </small>
                        </td>
                        <td className="n">
                          {nombre(p.seats)}
                          {p.maxSeats !== null && ` sur ${nombre(p.maxSeats)}`}
                        </td>
                        <td className="opt n">{francs(p.discountXof)}</td>
                        <td className="n">
                          <b>{francs(p.ticketsXof)}</b>
                        </td>
                        <td className="n">
                          <button
                            type="button"
                            className="plus"
                            disabled={busy}
                            onClick={() => {
                              setOu('code');
                              void agir(`${url}/promos/${p.id}`, 'POST', { active: !p.active });
                            }}
                          >
                            {p.active ? 'Arrêter' : 'Rouvrir'}
                            <span className="vh"> le code {p.code}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {createur && d?.allowed && <form
            className="volet"
            onSubmit={(ev) => {
              ev.preventDefault();
              void creerCode(ev.currentTarget);
            }}
          >
            <h3>Nouveau code</h3>
            <div className="modes trois" role="group" aria-label="Type de réduction">
              {GENRES.map(([cle, nom, aide]) => (
                <button key={cle} type="button" aria-pressed={genre === cle} onClick={() => setGenre(cle)}>
                  <b>{nom}</b>
                  <span>{aide}</span>
                </button>
              ))}
            </div>
            {genre === 'oneFree' && <p className="aide">Il faut prendre 2 places de la même catégorie. Avec 3 places, une seule est offerte ; avec 4, deux.</p>}
            <div className="lot">
              <label>
                Code à donner aux clients
                <input name="code" required maxLength={24} autoCapitalize="characters" autoComplete="off" placeholder="AMIS20" />
              </label>
              {genre !== 'oneFree' && (
                <label>
                  {genre === 'percent' ? 'Remise (%)' : 'Remise par place (F)'}
                  <input key={genre} name="remise" type="number" inputMode="numeric" min={1} max={genre === 'percent' ? 100 : undefined} required />
                </label>
              )}
              <label>
                {genre === 'oneFree' ? 'Places offertes, au plus (facultatif)' : 'Places à ce tarif, au plus (facultatif)'}
                <input name="maxSeats" type="number" inputMode="numeric" min={1} placeholder="Sans limite" />
              </label>
              <label>
                Dernier jour (facultatif)
                <input name="fin" type="date" />
              </label>
            </div>
            {nomme.length > 1 && (
              <fieldset className="cases">
                <legend>Places concernées</legend>
                {nomme.map((n) => (
                  <label key={n}>
                    <input type="checkbox" name="categories" value={n} defaultChecked />
                    {n}
                  </label>
                ))}
              </fieldset>
            )}
            <p className="erreur" role="alert">
              {ou === 'code' && error}
            </p>
            <div className="gestes">
              <button className="btn" disabled={busy}>
                Créer le code
              </button>
            </div>
          </form>}
          {ou === 'code' && error && !(createur && d?.allowed) && (
            <p className="erreur" role="alert">
              {error}
            </p>
          )}
        </Groupe>
      )}

      {vue === 'partage' && (
        <>
          <Groupe titre="Savoir d’où viennent vos clients" note="Facultatif. Créez un lien pour Facebook, un autre pour WhatsApp : vous verrez lequel vend le plus.">
            {!!d?.links.length && (
              <div className="volet">
                <ul className="lienssuivis">
                  {d.links.map((l) => (
                    <li key={l.id}>
                      <div>
                        <b>{l.name}</b>
                        <small>
                          {plural(l.clicks, 'visite', 'visites')}, {plural(l.seats, 'place vendue', 'places vendues')}
                          {argent && `, ${francs(l.ticketsXof)}`}
                        </small>
                      </div>
                      <Partage event={e} url={l.url} nom={l.name} />
                      <button
                        type="button"
                        className="oter"
                        disabled={busy}
                        aria-label={`Retirer le lien ${l.name}`}
                        onClick={() => {
                          if (!confirm(`Retirer « ${l.name} » de la liste ? L’adresse déjà partagée continue d’ouvrir votre événement.`)) return;
                          setOu('lien');
                          void agir(`${url}/links/${l.id}`, 'DELETE');
                        }}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <form
              className="volet"
              onSubmit={(ev) => {
                ev.preventDefault();
                void creerLien(ev.currentTarget);
              }}
            >
              <h3>Nouveau lien</h3>
              <div className="lignepapier">
                <label className="longue">
                  Où allez-vous le partager ?
                  <input name="name" required minLength={2} maxLength={60} placeholder="Page Facebook, groupe WhatsApp, nom d’un influenceur" />
                </label>
                <button className="btn" disabled={busy}>
                  Créer le lien
                </button>
              </div>
              <p className="erreur" role="alert">
                {ou === 'lien' && error}
              </p>
              <p className="aide">Un achat est compté pour le dernier lien ouvert, pendant 7 jours.</p>
            </form>
          </Groupe>

          <Groupe titre="Liste d’attente" note="Les clients qui ont demandé à être prévenus.">
            <div className="volet">
              <p>
                {d ? (
                  d.waiting.total ? (
                    <>
                      <b>{plural(d.waiting.total, 'personne inscrite', 'personnes inscrites')}</b>, dont {plural(d.waiting.told, 'déjà prévenue', 'déjà prévenues')}.
                    </>
                  ) : (
                    'Personne pour le moment.'
                  )
                ) : (
                  ' '
                )}
              </p>
              <p className="aide">Quand l’événement est complet ou que la vente est fermée, la page propose « Prévenez-moi ». Dès que des places sont en vente, les premiers inscrits reçoivent un message. Rien ne leur est réservé.</p>
            </div>
          </Groupe>
        </>
      )}
      {!ou && error && (
        <p className="erreur" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
