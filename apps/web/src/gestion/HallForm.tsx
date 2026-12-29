'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Plan, Venue } from '@/lib/api';
import { reason, send } from './client';
import { Icon } from './ico';
import { EditeurPlan } from './EditeurPlan';
import { PhotoSalle } from './PhotoSalle';
import { conflits } from './plan-libre';
import { PlanSalle } from './PlanSalle';
import { typeDe, TYPES } from './types-salles';

/** Le plan et ses versions précédentes, pour annuler et rétablir. */
function useHistorique(premier: Plan) {
  const [h, setH] = useState({ avant: [] as Plan[], plan: premier, apres: [] as Plan[] });
  const changer = useCallback((plan: Plan) => setH((x) => ({ avant: [...x.avant, x.plan].slice(-100), plan, apres: [] })), []);
  const annuler = useCallback(() => setH((x) => (x.avant.length ? { avant: x.avant.slice(0, -1), plan: x.avant.at(-1)!, apres: [x.plan, ...x.apres] } : x)), []);
  const retablir = useCallback(() => setH((x) => (x.apres.length ? { avant: [...x.avant, x.plan], plan: x.apres[0], apres: x.apres.slice(1) } : x)), []);
  return { plan: h.plan, changer, annuler: h.avant.length ? annuler : undefined, retablir: h.apres.length ? retablir : undefined };
}

export function HallForm({ hall, halls, initial }: { hall?: Venue; halls: Venue[]; initial?: { name: string; commune: string; request?: string } }) {
  const router = useRouter();
  const { plan, changer, annuler, retablir } = useHistorique(hall?.plan ?? TYPES[0].plan);
  const [type, setType] = useState<string>(hall ? typeDe(hall.plan) : TYPES[0].id);
  const [confirmed, setConfirmed] = useState(hall?.confirmed ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Photo choisie, ou `null` pour retirer celle de la fiche ; absente : rien ne change.
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>();
  const id = useRef(hall?.id);
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);
  const image = photo ? photo.url : photo === undefined && hall?.photo ? `/api/admin/halls/${hall.id}/photo?v=${hall.photo}` : '';
  const autres = halls.filter((h) => h.id !== hall?.id && !h.hidden);

  function choisir(t: (typeof TYPES)[number]) {
    if (TYPES.every((x) => x.plan !== plan) && !confirm('Remplacer la disposition actuelle par celle de ce type de salle ? Vous pourrez annuler.')) return;
    setType(t.id);
    changer(t.plan);
  }
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(reason(err));
      setBusy(false);
    }
  }
  const leave = () => {
    router.push('/admin/salles');
    router.refresh();
  };
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (confirmed && conflits(plan).size) return setError('Des blocs se touchent. Écartez-les avant de marquer le plan comme vérifié.');
    void run(async () => {
      const body = { name: f.get('name'), commune: f.get('commune'), plan, confirmed, sameAs: f.get('sameAs') || null };
      // Si la photo échoue, un second essai ne crée pas une deuxième salle.
      const saved = await send<Venue>(id.current ? `/admin/halls/${id.current}` : '/admin/halls', id.current ? 'PUT' : 'POST', body);
      id.current = saved.id;
      if (photo) {
        const data = new FormData();
        data.set('photo', photo.file);
        await send(`/admin/halls/${saved.id}/photo`, 'POST', data);
      } else if (photo === null && hall?.photo) await send(`/admin/halls/${saved.id}/photo`, 'DELETE');
      if (initial?.request) await send(`/admin/halls/requests/${initial.request}/done`);
      leave();
    });
  }
  const types = (
    <div className="types">
      {TYPES.map((t) => (
        <button type="button" key={t.id} aria-pressed={type === t.id} onClick={() => choisir(t)}>
          <PlanSalle plan={t.plan} />
          <b>{t.nom}</b>
          <span>{t.texte}</span>
        </button>
      ))}
    </div>
  );

  return (
    <form className="champs" onSubmit={save}>
      <section className="carte">
        <h2>La salle</h2>
        <div className="lot trois">
          <label>
            Nom
            <input name="name" defaultValue={hall?.name ?? initial?.name} required minLength={2} maxLength={80} />
          </label>
          <label>
            Commune ou ville
            <input name="commune" defaultValue={hall?.commune ?? initial?.commune} required minLength={2} maxLength={60} />
          </label>
          <label>
            Même bâtiment qu’une autre fiche
            <select name="sameAs" defaultValue={autres.find((h) => h.building === hall?.building)?.id ?? ''}>
              <option value="">Non</option>
              {autres.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}, {h.commune}
                </option>
              ))}
            </select>
            <small>Vous serez prévenu si deux événements y sont prévus le même jour.</small>
          </label>
        </div>
      </section>
      {hall ? (
        <details className="carte">
          <summary>
            <Icon name="suite" />
            Changer de type de salle
          </summary>
          {types}
        </details>
      ) : (
        <section className="carte">
          <h2>Type de salle</h2>
          {types}
        </section>
      )}
      <EditeurPlan
        plan={plan}
        onChange={changer}
        onUndo={annuler}
        onRedo={retablir}
        photo={<PhotoSalle src={image} busy={busy} onChoose={(file) => setPhoto({ file, url: URL.createObjectURL(file) })} onRemove={() => setPhoto(null)} />}
      />
      <section className="carte fin">
        <div>
          <label className="bascule">
            <input type="checkbox" role="switch" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>Plan vérifié avec la salle</span>
          </label>
          <p className="aide">Tant que ce n’est pas coché, aucun événement ne peut être publié dans cette salle.</p>
          <p className="erreur" role="alert">
            {error}
          </p>
        </div>
        <div className="gestes">
          {hall && (
            <button
              type="button"
              className="btn cl"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await send(`/admin/halls/${hall.id}/${hall.hidden ? 'show' : 'hide'}`);
                  leave();
                })
              }
            >
              {hall.hidden ? 'Remettre dans la liste' : 'Masquer la salle'}
            </button>
          )}
          {hall && !hall.events && (
            <button
              type="button"
              className="btn cl"
              disabled={busy}
              onClick={() => {
                if (confirm(`Supprimer « ${hall.name} » ? Elle ne pourra pas être retrouvée.`))
                  void run(async () => {
                    await send(`/admin/halls/${hall.id}`, 'DELETE');
                    leave();
                  });
              }}
            >
              Supprimer la salle
            </button>
          )}
          <button className="btn or" disabled={busy}>
            Enregistrer la salle
          </button>
        </div>
      </section>
    </form>
  );
}
