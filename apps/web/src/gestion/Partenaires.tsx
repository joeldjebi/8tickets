'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Partner, Partners } from '@/lib/api';
import { useAction } from './action';
import { send } from './client';
import { hour, nombre, petiteDate, plural } from './format';
import { Icon } from './ico';

type Reponse = Partners & { sent: boolean | null };
const quand = (iso: string) => `${petiteDate(iso)} à ${hour(iso)}`;

/** Structures qui scannent les billets avec leur propre app. */
export function Partenaires({ initial }: { initial: Partners }) {
  const [data, setData] = useState(initial);
  const [ajout, setAjout] = useState(!initial.list.length);
  return (
    <>
      <section className="carte bloc">
        <h2>Ajouter une structure</h2>
        {ajout ? (
          <Fiche choix={data.choices} texte="Créer et envoyer la clé" fini={(d) => (setData(d), setAjout(false))} annuler={data.list.length ? () => setAjout(false) : undefined} />
        ) : (
          <>
            <p className="aide">Elle reçoit par e-mail un lien vers sa clé, valable 48 heures.</p>
            <div className="gestes">
              <button type="button" className="btn or" onClick={() => setAjout(true)}>
                <Icon name="creer" />
                Ajouter une structure
              </button>
            </div>
          </>
        )}
      </section>
      {data.list.map((p) => (
        <Structure key={p.id} p={p} choix={data.choices} fini={setData} />
      ))}
      <section className="carte bloc">
        <h2>Comment ça marche</h2>
        <dl className="droits">
          <div>
            <dt>À transmettre</dt>
            <dd>
              Leur développeur suit la <Link href="/partenaires">documentation</Link>, avec des codes de test. Le lien est aussi dans l’e-mail.
            </dd>
          </div>
          <div>
            <dt>Le jour J</dt>
            <dd>Leurs entrées s’affichent dans le suivi en direct de l’événement, avec celles de vos agents.</dd>
          </div>
          <div>
            <dt>En secours</dt>
            <dd>Leur app a besoin d’Internet. Gardez un ou deux téléphones avec notre scan à l’entrée.</dd>
          </div>
        </dl>
      </section>
    </>
  );
}

function Fiche({ p, choix, texte, fini, annuler }: { p?: Partner; choix: Partners['choices']; texte: string; fini: (d: Reponse) => void; annuler?: () => void }) {
  const { busy, error, run } = useAction();
  const [tous, setTous] = useState(p?.allEvents ?? false);
  return (
    <form
      className="versement"
      onSubmit={(x) => {
        x.preventDefault();
        const f = new FormData(x.currentTarget);
        const passes = p?.events.filter((id) => !choix.some((c) => c.id === id)) ?? [];
        const body = { name: f.get('name'), contact: f.get('contact'), email: f.get('email'), allEvents: tous, events: tous ? [] : [...passes, ...f.getAll('events')] };
        void run(async () => fini(await send<Reponse>(`/admin/partners${p ? `/${p.id}` : ''}`, p ? 'PUT' : 'POST', body)));
      }}
    >
      <label>
        Nom de la structure
        <input name="name" required minLength={2} maxLength={60} defaultValue={p?.name} disabled={busy} />
      </label>
      <label>
        Personne à contacter
        <input name="contact" required minLength={2} maxLength={80} defaultValue={p?.contact} disabled={busy} />
      </label>
      <label className="tout">
        E-mail qui reçoit la clé
        <input name="email" type="email" required maxLength={200} defaultValue={p?.email} disabled={busy} />
      </label>
      <fieldset className="cases tout">
        <legend>Événements qu’elle peut scanner</legend>
        <label>
          <input type="radio" name="portee" checked={!tous} onChange={() => setTous(false)} />
          Ceux que je choisis
        </label>
        <label>
          <input type="radio" name="portee" checked={tous} onChange={() => setTous(true)} />
          Tous, même les prochains
        </label>
      </fieldset>
      {!tous && (
        <fieldset className="cases liste tout">
          <legend className="vh">Événements</legend>
          {choix.map((c) => (
            <label key={c.id}>
              <input type="checkbox" name="events" value={c.id} defaultChecked={p?.events.includes(c.id)} />
              <span>
                {c.title}
                <small>
                  {petiteDate(c.startsAt)}, {c.organization}
                </small>
              </span>
            </label>
          ))}
          {!choix.length && <p className="aide">Aucun événement en ligne pour le moment.</p>}
        </fieldset>
      )}
      <p className="erreur tout" role="alert">
        {error}
      </p>
      <div className="gestes tout">
        <button className="btn or" disabled={busy}>
          {texte}
        </button>
        {annuler && (
          <button type="button" className="btn cl" disabled={busy} onClick={annuler}>
            Annuler
          </button>
        )}
      </div>
    </form>
  );
}

type Volet = '' | 'modifier' | 'voir' | 'changer' | 'couper';

function Structure({ p, choix, fini }: { p: Partner; choix: Partners['choices']; fini: (d: Partners) => void }) {
  const { busy, error, run } = useAction();
  const [volet, setVolet] = useState<Volet>('');
  const [cle, setCle] = useState('');
  const [fait, setFait] = useState('');
  const recu = (d: Reponse, dit = '') => {
    fini(d);
    setVolet('');
    setCle('');
    setFait(d.sent === null ? dit : d.sent ? `Lien envoyé à ${p.email}. Il est valable 48 heures.` : 'L’e-mail n’est pas parti. Réessayez avec « Renvoyer l’e-mail ».');
  };
  const agir = (path: string, dit?: string, body?: unknown) => {
    setFait('');
    return run(async () => recu(await send<Reponse>(`/admin/partners/${p.id}${path}`, 'POST', body), dit));
  };
  const ouvrir = (v: Volet) => {
    setFait('');
    setVolet(volet === v ? '' : v);
  };
  const enLigne = choix.filter((c) => p.events.includes(c.id));
  const finis = p.events.length - enLigne.length;
  const lien = p.linkOpenedAt
    ? `Clé ouverte depuis l’e-mail le ${quand(p.linkOpenedAt)}.`
    : p.linkUntil
      ? new Date(p.linkUntil) > new Date()
        ? `Lien envoyé, pas encore ouvert. Valable jusqu’au ${quand(p.linkUntil)}.`
        : 'Le lien a expiré sans être ouvert. Renvoyez l’e-mail.'
      : p.blockedAt
        ? null
        : 'Aucun lien valable. Renvoyez l’e-mail.';
  return (
    <section className="carte bloc partenaire" aria-label={p.name}>
      <header>
        <h2>{p.name}</h2>
        <span className={`etat ${p.blockedAt ? 'rejected' : 'published'}`}>{p.blockedAt ? 'Accès coupé' : 'En service'}</span>
      </header>
      <p className="aide">
        {p.contact}, {p.email}
      </p>
      <dl className="droits">
        <div>
          <dt>Événements</dt>
          <dd>
            {p.allEvents ? 'Tous les événements en ligne' : enLigne.map((c) => c.title).join(', ')}
            {finis > 0 && `${enLigne.length ? ', et ' : ''}${plural(finis, 'événement passé ou retiré', 'événements passés ou retirés')}`}
          </dd>
        </div>
        <div>
          <dt>Scans</dt>
          <dd>
            {plural(p.entered, 'entrée', 'entrées')}, {nombre(p.refused)} refus. {p.lastUsedAt ? `Dernier scan le ${quand(p.lastUsedAt)}.` : 'Aucun scan pour le moment.'}
          </dd>
        </div>
        <div>
          <dt>Clé</dt>
          <dd>
            <code className="cle">{cle || `8t_••••••••${p.hint}`}</code>
            {lien && <small>{lien}</small>}
          </dd>
        </div>
      </dl>
      <div className="gestes">
        {cle ? (
          <>
            <Copier texte={cle} />
            <button type="button" className="btn cl" onClick={() => setCle('')}>
              Masquer la clé
            </button>
          </>
        ) : (
          <button type="button" className="btn cl" aria-expanded={volet === 'voir'} disabled={busy} onClick={() => ouvrir('voir')}>
            Voir la clé
          </button>
        )}
        {!p.blockedAt && (
          <>
            <button type="button" className="btn cl" disabled={busy} onClick={() => agir('/send')}>
              Renvoyer l’e-mail
            </button>
            <button type="button" className="btn cl" aria-expanded={volet === 'changer'} disabled={busy} onClick={() => ouvrir('changer')}>
              Changer la clé
            </button>
          </>
        )}
        <button type="button" className="btn cl" aria-expanded={volet === 'modifier'} disabled={busy} onClick={() => ouvrir('modifier')}>
          Modifier
        </button>
        {p.blockedAt ? (
          <button type="button" className="btn or" disabled={busy} onClick={() => agir('/block', 'Accès remis en service, avec la même clé.', { blocked: false })}>
            Remettre en service
          </button>
        ) : (
          <button type="button" className="btn cl" aria-expanded={volet === 'couper'} disabled={busy} onClick={() => ouvrir('couper')}>
            Couper l’accès
          </button>
        )}
      </div>
      {volet === 'voir' && (
        <form
          className="versement"
          onSubmit={(x) => {
            x.preventDefault();
            const password = new FormData(x.currentTarget).get('password');
            void run(async () => {
              setCle((await send<{ key: string }>(`/admin/partners/${p.id}/key`, 'POST', { password })).key);
              setVolet('');
            });
          }}
        >
          <label>
            Votre mot de passe
            <input name="password" type="password" autoComplete="current-password" required maxLength={200} autoFocus disabled={busy} />
          </label>
          <p className="aide tout">Chaque affichage est noté dans l’historique.</p>
          <div className="gestes tout">
            <button className="btn or" disabled={busy}>
              Afficher la clé
            </button>
          </div>
        </form>
      )}
      {volet === 'changer' && (
        <Sur texte="La clé actuelle s’arrête tout de suite : leur app ne scannera plus tant qu’elle n’a pas la nouvelle, envoyée par e-mail." oui="Changer la clé maintenant" busy={busy} faire={() => agir('/rotate')} non={() => setVolet('')} />
      )}
      {volet === 'couper' && <Sur texte="Leur app ne pourra plus scanner aucun billet, dès maintenant. Vous pourrez remettre l’accès en service." oui="Couper maintenant" busy={busy} faire={() => agir('/block', 'Accès coupé.', { blocked: true })} non={() => setVolet('')} />}
      {volet === 'modifier' && <Fiche p={p} choix={choix} texte="Enregistrer" fini={(d) => recu(d, 'Modifications enregistrées.')} annuler={() => setVolet('')} />}
      <p className="aide" role="status">
        {fait}
      </p>
      <p className="erreur" role="alert">
        {error}
      </p>
    </section>
  );
}

const Sur = ({ texte, oui, busy, faire, non }: { texte: string; oui: string; busy: boolean; faire: () => void; non: () => void }) => (
  <div className="sur">
    <p>{texte}</p>
    <div className="gestes">
      <button type="button" className="btn or" disabled={busy} onClick={faire}>
        {oui}
      </button>
      <button type="button" className="btn cl" disabled={busy} onClick={non}>
        Annuler
      </button>
    </div>
  </div>
);

export function Copier({ texte }: { texte: string }) {
  const [dit, setDit] = useState('');
  return (
    <button
      type="button"
      className="btn or"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texte);
          setDit('Clé copiée');
        } catch {
          setDit('Copie impossible : sélectionnez la clé');
        }
      }}
    >
      <span role="status">{dit || 'Copier la clé'}</span>
    </button>
  );
}
