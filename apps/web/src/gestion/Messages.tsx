'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { reason, send } from './client';
import { hour, plural, shortDay } from './format';
import { Icon } from './ico';
import type { Canal, Cible, Message, Personne } from './types-messages';

type Sortie = { id: string; title: string; startsAt: string };
type Brouillon = { cle: number; kind: 'info' | 'news'; title: string; body: string; open: string; to: Cible; event: string; people: Personne[]; quand: 'now' | 'date'; jour: string; heure: string };

/** Au-delà, le téléphone couperait le texte. Les mêmes limites que l'API. */
const LIMITES = { push: { titre: 65, texte: 240 }, mail: { titre: 120, texte: 5000 } };
const MAX = 20;
const vide = (cle: number): Brouillon => ({ cle, kind: 'info', title: '', body: '', open: '', to: 'all', event: '', people: [], quand: 'now', jour: '', heure: '' });
const depuis = (m: Message): Brouillon => ({ cle: 0, kind: m.kind, title: m.title, body: m.body, open: m.open?.id ?? '', to: m.to, event: m.event?.id ?? '', people: m.people, quand: 'date', jour: m.sendAt.slice(0, 10), heure: m.sendAt.slice(11, 16) });
// Abidjan vit à l'heure UTC.
const envoi = (b: Brouillon) => (b.quand === 'date' ? `${b.jour}T${b.heure}:00.000Z` : null);
const corps = (canal: Canal, b: Brouillon) => ({
  channel: canal,
  kind: canal === 'mail' ? 'info' : b.kind,
  title: b.title,
  body: b.body,
  to: b.to,
  sendAt: envoi(b),
  ...(b.open && canal === 'push' && { open: b.open }),
  ...(b.to === 'event' && { event: b.event }),
  ...(b.to === 'some' && { people: b.people.map((p) => p.key) }),
});
const gens = (canal: Canal, n: number) => (canal === 'push' ? plural(n, 'téléphone', 'téléphones') : plural(n, 'organisateur', 'organisateurs'));

/** Écrit un ou plusieurs messages, les montre, puis les envoie ou les programme. */
export function Redaction({ canal, sorties, modifie, pret, enCours }: { canal: Canal; sorties: Sortie[]; modifie?: Message; pret: boolean; enCours: boolean }) {
  const router = useRouter();
  const [liste, setListe] = useState<Brouillon[]>([modifie ? depuis(modifie) : vide(0)]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fait, setFait] = useState('');
  const [comptes, setComptes] = useState<number[] | null>(null);
  const suivant = useRef(1);
  const dialogue = useRef<HTMLDialogElement>(null);

  // Pendant un envoi, le tableau suit.
  useEffect(() => {
    if (!enCours) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [enCours, router]);

  const changer = (cle: number, b: Partial<Brouillon>) => {
    setFait('');
    setError('');
    setListe((l) => l.map((x) => (x.cle === cle ? { ...x, ...b } : x)));
  };

  async function verifier() {
    const seul = liste.findIndex((b) => b.to === 'some' && !b.people.length);
    if (seul >= 0) return setError(`${liste.length > 1 ? `Message ${seul + 1} : c` : 'C'}hoisissez au moins une personne.`);
    setBusy(true);
    setError('');
    try {
      const r = await send<{ counts: number[] }>('/admin/messages/preview', 'POST', { messages: liste.map((b) => corps(canal, b)) });
      setComptes(r.counts);
      dialogue.current?.showModal();
    } catch (e) {
      setError(reason(e));
    }
    setBusy(false);
  }
  async function confirmer() {
    setBusy(true);
    setError('');
    try {
      if (modifie) await send(`/admin/messages/${modifie.id}`, 'PUT', corps(canal, liste[0]));
      else await send('/admin/messages', 'POST', { messages: liste.map((b) => corps(canal, b)) });
      dialogue.current?.close();
      const partis = liste.filter((b) => b.quand === 'now').length;
      setFait([partis && `${plural(partis, 'message part', 'messages partent')} maintenant`, liste.length - partis && plural(liste.length - partis, 'message programmé', 'messages programmés')].filter(Boolean).join(', ') + '.');
      setListe([vide(suivant.current++)]);
      if (modifie) router.replace(`/admin/messages?onglet=${canal}`, { scroll: false });
      router.refresh();
    } catch (e) {
      dialogue.current?.close();
      setError(reason(e));
    }
    setBusy(false);
  }
  const personne = comptes?.some((n, i) => !n && liste[i]?.quand === 'now');

  return (
    <section className="carte bloc" id="ecrire">
      <h2>{modifie ? 'Modifier le message' : 'Nouveau message'}</h2>
      {!pret && (
        <p className="avis">
          Les notifications ne sont pas activées sur ce serveur : rien ne peut partir pour le moment.
        </p>
      )}
      <form
        className="messages"
        onSubmit={(e) => {
          e.preventDefault();
          void verifier();
        }}
      >
        {liste.map((b, i) => (
          <Un key={b.cle} canal={canal} b={b} sorties={sorties} busy={busy} numero={liste.length > 1 ? i + 1 : 0} change={(x) => changer(b.cle, x)} retirer={() => setListe((l) => l.filter((x) => x.cle !== b.cle))} />
        ))}
        <div className="gestes">
          <button className="btn or" disabled={busy}>
            Vérifier avant l’envoi
          </button>
          {modifie ? (
            <button type="button" className="btn cl" disabled={busy} onClick={() => router.replace(`/admin/messages?onglet=${canal}`, { scroll: false })}>
              Ne rien changer
            </button>
          ) : (
            liste.length < MAX && (
              <button type="button" className="btn cl" disabled={busy} onClick={() => setListe((l) => [...l, vide(suivant.current++)])}>
                <Icon name="creer" />
                Ajouter un autre message
              </button>
            )
          )}
        </div>
        <p className={error ? 'erreur' : 'aide'} role={error ? 'alert' : 'status'}>
          {error || fait}
        </p>
      </form>
      <dialog ref={dialogue} className="editeur" aria-labelledby="titre-envoi">
        <div>
          <h2 id="titre-envoi">{plural(liste.length, 'message à confirmer', 'messages à confirmer')}</h2>
          <ul className="suite">
            {liste.map((b, i) => (
              <li key={b.cle}>
                <span>
                  <b>{b.title}</b>
                  <small>{b.body}</small>
                  <small>
                    {b.quand === 'now' ? 'Part tout de suite' : `Le ${shortDay(envoi(b)!)} à ${hour(envoi(b)!)}`}
                    {b.quand === 'date' && ', nombre recalculé à ce moment-là'}
                  </small>
                </span>
                <b>{gens(canal, comptes?.[i] ?? 0)}</b>
              </li>
            ))}
          </ul>
          {personne && <p className="avis">Un message qui part tout de suite n’a aucun destinataire. Revenez le changer.</p>}
          <p className="aide">Un message parti ne peut pas être repris.</p>
          <div className="gestes">
            <button type="button" className="btn or" disabled={busy || personne || (!pret && liste.some((b) => b.quand === 'now'))} onClick={() => void confirmer()}>
              {liste.every((b) => b.quand === 'now') ? 'Envoyer' : liste.every((b) => b.quand === 'date') ? 'Programmer' : 'Envoyer et programmer'}
            </button>
            <button type="button" className="btn cl" disabled={busy} onClick={() => dialogue.current?.close()}>
              Revenir au texte
            </button>
          </div>
        </div>
      </dialog>
    </section>
  );
}

function Un({ canal, b, sorties, busy, numero, change, retirer }: { canal: Canal; b: Brouillon; sorties: Sortie[]; busy: boolean; numero: number; change: (b: Partial<Brouillon>) => void; retirer: () => void }) {
  const push = canal === 'push';
  const { titre, texte } = LIMITES[canal];
  const [maintenant] = useState(() => new Date().toISOString());
  const choix = (nom: string, valeur: string, v: string, note: string) => (
    <button type="button" aria-pressed={valeur === v} onClick={() => change({ kind: v as Brouillon['kind'] })}>
      <b>{nom}</b>
      <span>{note}</span>
    </button>
  );
  return (
    <fieldset className="message" disabled={busy}>
      {numero > 0 && (
        <legend>
          Message {numero}
          <button type="button" className="plus" onClick={retirer}>
            Retirer
          </button>
        </legend>
      )}
      <div>
        {push && (
          <div className="modes">
            {choix('Information', b.kind, 'info', 'Aux porteurs de billets : pratique, jamais de publicité.')}
            {choix('Nouveautés', b.kind, 'news', 'Aux personnes qui ont activé « Recevoir les nouveautés ».')}
          </div>
        )}
        <div className="lot">
          <label className="tout">
            <Mot nom={push ? 'Titre' : 'Objet'} n={b.title.length} max={titre} />
            <input value={b.title} required maxLength={titre} onChange={(e) => change({ title: e.target.value })} />
          </label>
          <label className="tout">
            <Mot nom="Texte" n={b.body.length} max={texte} />
            <textarea value={b.body} required maxLength={texte} rows={push ? 3 : 8} onChange={(e) => change({ body: e.target.value })} />
          </label>
          <label>
            Destinataires
            <select value={b.to} onChange={(e) => change({ to: e.target.value as Cible })}>
              <option value="all">{!push ? 'Tous les organisateurs' : b.kind === 'info' ? 'Tous les porteurs d’un billet à venir' : 'Tous ceux qui l’ont demandé'}</option>
              {push && <option value="event">Les acheteurs d’un événement</option>}
              <option value="some">{push ? 'Une ou plusieurs personnes' : 'Un ou plusieurs organisateurs'}</option>
            </select>
          </label>
          {push && (
            <label>
              Ouvrir en touchant
              <select value={b.open} onChange={(e) => change({ open: e.target.value })}>
                <option value="">L’app</option>
                {sorties
                  .filter((s) => s.startsAt > maintenant || s.id === b.open)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {b.to === 'event' && (
            <label className="tout">
              Événement acheté
              <select value={b.event} required onChange={(e) => change({ event: e.target.value })}>
                <option value="">Choisir…</option>
                {sorties.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}, {shortDay(s.startsAt)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {b.to === 'some' && <Choisir canal={canal} people={b.people} change={(people) => change({ people })} />}
          <label>
            Envoi
            <select value={b.quand} onChange={(e) => change({ quand: e.target.value as Brouillon['quand'] })}>
              <option value="now">Maintenant</option>
              <option value="date">À une date et une heure</option>
            </select>
          </label>
          {b.quand === 'date' && (
            <span className="moment">
              <label>
                Date
                <input type="date" value={b.jour} min={maintenant.slice(0, 10)} required onChange={(e) => change({ jour: e.target.value })} />
              </label>
              <label>
                Heure d’Abidjan
                <input type="time" value={b.heure} required onChange={(e) => change({ heure: e.target.value })} />
              </label>
            </span>
          )}
        </div>
      </div>
      <div className={`rendu ${canal}`} aria-label="Aperçu" role="group">
        <span className="entete-rendu">
          {push ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="" width={800} height={175} />
              maintenant
            </>
          ) : (
            '8Tickets'
          )}
        </span>
        <b>{b.title || (push ? 'Votre titre' : 'Objet de l’e-mail')}</b>
        <p>{b.body || 'Votre texte s’affichera ici.'}</p>
      </div>
    </fieldset>
  );
}

const Mot = ({ nom, n, max }: { nom: string; n: number; max: number }) => (
  <span className="mot">
    {nom}
    <small>
      {n} sur {max}
    </small>
  </span>
);

/** Cherche dans la base et ajoute les personnes une par une. */
function Choisir({ canal, people, change }: { canal: Canal; people: Personne[]; change: (p: Personne[]) => void }) {
  const [q, setQ] = useState('');
  const [trouves, setTrouves] = useState<Personne[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const mot = q.trim();
    if (mot.length < 2) return;
    let actuel = true;
    const t = setTimeout(() => {
      send<Personne[]>(`/admin/messages/people?channel=${canal}&q=${encodeURIComponent(mot)}`, 'GET').then(
        (l) => {
          if (!actuel) return;
          setError('');
          setTrouves(l);
        },
        (e) => actuel && setError(reason(e)),
      );
    }, 300);
    return () => {
      actuel = false;
      clearTimeout(t);
    };
  }, [q, canal]);
  const restent = q.trim().length < 2 ? null : trouves?.filter((p) => !people.some((x) => x.key === p.key));

  return (
    <div className="tout choisir">
      {people.length > 0 && (
        <div className="offres" role="group" aria-label="Personnes choisies">
          {people.map((p) => (
            <button key={p.key} type="button" aria-pressed="true" aria-label={`Retirer ${p.label}`} onClick={() => change(people.filter((x) => x.key !== p.key))}>
              {p.label}
              <Icon name="fermer" />
            </button>
          ))}
        </div>
      )}
      <label>
        {canal === 'push' ? 'Chercher un acheteur qui a l’app' : 'Chercher un organisateur'}
        <input
          type="search"
          value={q}
          maxLength={80}
          placeholder={canal === 'push' ? 'Numéro ou e-mail de l’achat' : 'Nom, structure ou e-mail'}
          onChange={(e) => {
            setQ(e.target.value);
            setTrouves(null);
          }}
          // Entrée cherche, elle n'envoie pas le formulaire.
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
      </label>
      {error && <p className="erreur">{error}</p>}
      {restent && (
        <ul>
          {restent.map((p) => (
            <li key={p.key}>
              <button
                type="button"
                onClick={() => {
                  change([...people, { key: p.key, label: p.label }]);
                  setQ('');
                  setTrouves(null);
                }}
              >
                <b>{p.label}</b>
                <small>{p.note}</small>
              </button>
            </li>
          ))}
          {!restent.length && <li className="aide">{canal === 'push' ? 'Personne d’autre avec ce numéro ou cet e-mail n’a l’app.' : 'Aucun autre organisateur trouvé.'}</li>}
        </ul>
      )}
    </div>
  );
}

export function Annuler({ id, titre }: { id: string; titre: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <button
        type="button"
        className="plus"
        disabled={busy}
        onClick={async () => {
          if (!confirm(`Annuler l’envoi de « ${titre} » ?`)) return;
          setBusy(true);
          setError('');
          try {
            await send(`/admin/messages/${id}`, 'DELETE');
          } catch (e) {
            setError(reason(e));
          }
          setBusy(false);
          router.refresh();
        }}
      >
        Annuler
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
