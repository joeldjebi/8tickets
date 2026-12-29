'use client';

import { useEffect, useState } from 'react';
import { reason, send } from './client';
import { plural } from './format';
import { Remplissage } from './ui';

interface Acces {
  total: number;
  entered: number;
  refused: number;
  gates: { id: string; name: string; url: string; qr: string; qrSize: number; lastSeenAt: string | null; entered: number; refused: number; lead: boolean; pin: string | null; taken: boolean; blocked: boolean; alert: number }[];
}
const vu = (iso: string | null) => {
  if (!iso) return 'Pas encore ouvert';
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  return min < 1 ? 'Connecté' : min < 60 ? `Vu il y a ${min} min` : `Vu le ${new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Africa/Abidjan' })}`;
};

/** Accès des agents et suivi des entrées, pour un événement en ligne. */
export function Controle({ eventId }: { eventId: string }) {
  const url = `/organizer/events/${eventId}/gates`;
  const [a, setA] = useState<Acces | null>(null);
  const [ouvert, setOuvert] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let fini = false;
    const lire = () =>
      !document.hidden &&
      send<Acces>(url, 'GET').then(
        (x) => !fini && setA(x),
        (e) => !fini && setError(reason(e)),
      );
    void lire();
    const t = setInterval(lire, 15_000);
    return () => {
      fini = true;
      clearInterval(t);
    };
  }, [url]);
  async function agir(work: () => Promise<Acces>, after?: (x: Acces) => void) {
    setBusy(true);
    setError('');
    try {
      const x = await work();
      setA(x);
      after?.(x);
    } catch (e) {
      setError(reason(e));
    }
    setBusy(false);
  }
  async function envoyer(g: Acces['gates'][number]) {
    const text = `Contrôle des billets, « ${g.name} ». Ouvrez ce lien sur votre téléphone :`;
    if (navigator.share) return navigator.share({ title: 'Contrôle des billets', text, url: g.url }).catch(() => {});
    await navigator.clipboard.writeText(g.url);
    setNote(g.id);
    setTimeout(() => setNote(''), 2500);
  }

  return (
    <section className="carte controle">
      <ol className="etapes">
        <li>
          <b>Ajoutez l’agent</b>
          <span>Écrivez son nom en bas de cette page. Un agent par personne qui contrôle les billets.</span>
        </li>
        <li>
          <b>Envoyez-lui son lien</b>
          <span>Il l’ouvre sur son téléphone, celui qu’il aura le jour J.</span>
        </li>
        <li>
          <b>Dites-lui son code</b>
          <span>Quatre chiffres, à donner de vive voix. Il peut alors scanner les billets.</span>
        </li>
      </ol>
      <div className="tete">
        <h2>Vos agents</h2>
        {!!a?.refused && <span>{plural(a.refused, 'billet refusé', 'billets refusés')}</span>}
      </div>
      {!!a?.total && <Remplissage sold={a.entered} room={a.total} nom={a.entered > 1 ? 'personnes entrées' : 'personne entrée'} />}
      {a?.gates
        .filter((g) => g.alert)
        .map((g) => (
          <p className="motif" role="alert" key={g.id}>
            <b>« {g.name} » refuse beaucoup :</b> {g.alert} billets refusés en 30 minutes. Allez voir sur place : faux billets, ou agent en difficulté.
          </p>
        ))}
      {!!a?.gates.length && (
        <ul>
          {a.gates.map((g) => (
            <li key={g.id}>
              <div>
                <b>
                  {g.name}
                  {g.lead && ', responsable'}
                </b>
                <small>
                  {vu(g.lastSeenAt)}, {plural(g.entered, 'entrée', 'entrées')}
                  {!!g.refused && `, ${plural(g.refused, 'refus', 'refus')}`}
                </small>
                <small>
                  {!g.pin ? (
                    'Ancien accès, sans code : touchez « Changer de téléphone » pour en recevoir un.'
                  ) : g.taken ? (
                    'Prêt : son téléphone est relié.'
                  ) : g.blocked ? (
                    'Bloqué, trop de mauvais codes : touchez « Changer de téléphone ».'
                  ) : (
                    <>
                      Code de l’agent : <strong>{g.pin}</strong>
                    </>
                  )}
                </small>
              </div>
              <div className="gestes">
                <button className="btn cl" aria-expanded={ouvert === g.id} onClick={() => setOuvert(ouvert === g.id ? '' : g.id)}>
                  {ouvert === g.id ? 'Cacher le QR code' : 'Montrer le QR code'}
                </button>
                <button className="btn cl" onClick={() => envoyer(g)}>
                  {note === g.id ? 'Lien copié' : 'Envoyer le lien'}
                </button>
                {(g.taken || g.blocked || !g.pin) && (
                  <button
                    className="btn cl"
                    disabled={busy}
                    onClick={() => confirm(`Donner un nouveau code à « ${g.name} » ? Le téléphone actuel ne pourra plus scanner, et un nouveau code sera donné.`) && agir(() => send(`${url}/${g.id}/release`))}
                  >
                    Changer de téléphone
                  </button>
                )}
                <button
                  className="btn cl"
                  disabled={busy}
                  onClick={() =>
                    confirm(`Retirer « ${g.name} » ? Son téléphone ne pourra plus scanner. Les entrées déjà faites restent comptées.`) && agir(() => send(`${url}/${g.id}`, 'DELETE'))
                  }
                >
                  Retirer
                </button>
              </div>
              {ouvert === g.id && (
                <figure>
                  <svg viewBox={`-2 -2 ${g.qrSize + 4} ${g.qrSize + 4}`} shapeRendering="crispEdges" role="img" aria-label={`QR code de l’accès ${g.name}`}>
                    <path d={g.qr} />
                  </svg>
                  <figcaption>L’agent le scanne avec l’appareil photo de son téléphone.</figcaption>
                </figure>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          void agir(
            () => send(url, 'POST', { name: new FormData(form).get('name'), lead: new FormData(form).has('lead') }),
            (x) => {
              form.reset();
              setOuvert(x.gates.at(-1)!.id);
            },
          );
        }}
      >
        <label>
          Nom de l’agent, ou de la porte
          <input name="name" required minLength={2} maxLength={40} placeholder="Awa, porte A" />
        </label>
        <label className="case">
          <input type="checkbox" name="lead" />
          <span>C’est un responsable : il peut annuler une entrée et aider les personnes sans smartphone</span>
        </label>
        <button className="btn or" disabled={busy}>
          Ajouter
        </button>
      </form>
      <p className="erreur" role="alert">
        {error}
      </p>
    </section>
  );
}
