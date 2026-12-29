'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ManagedEvent, Papier, Plan, PorteEvenement, Venue, Zones } from '@/lib/api';
import { Hall } from '@/site/hall.js';
import { reason, send } from './client';
import { francs, hour, nombre, shortDay } from './format';
import { compter } from './papier';
import { PlacesPapier } from './PlacesPapier';
import { PlanSalle, placesParRang } from './PlanSalle';
import { PortesEvenement } from './PortesEvenement';
import { RangsBloc } from './RangsBloc';

export const CATEGORIES = ['Concert', 'Festival', 'Humour', 'Théâtre', 'Danse', 'Football', 'Sport', 'Conférence', 'Autre'];
export const COLORS: string[] = Hall.CAT;
const COLOR_NAMES = ['rouge', 'rose', 'blanc', 'jaune', 'turquoise', 'bleu', 'violet', 'vert'];
/** `room` : nombre de places, saisi seulement quand elles ne sont pas numérotées. */
type Tier = { key: number; name: string; price: string; color: string; room: string };
const AUTRE = 'autre';

const blocksOf = (plan: Plan) => plan.rings.flatMap((r) => r.blocks);
/** Une attribution pour tout le plan, en gardant ce qui correspond encore à la salle. */
const fit = (plan: Plan, zones: Zones = {}): Zones =>
  Object.fromEntries(
    blocksOf(plan).map((b) => {
      const n = b.rows?.length ?? 1;
      return [b.id, zones[b.id]?.length === n ? zones[b.id] : Array<number>(n).fill(-1)];
    }),
  );
export const roomOf = (plan: Plan, zones: Zones, category: number) => blocksOf(plan).reduce((n, b) => n + placesParRang(b).reduce((m, x, row) => m + (zones[b.id]?.[row] === category ? x : 0), 0), 0);

const ETAPES = ['L’événement', 'Le lieu', 'Les prix', 'L’affiche', 'Vérifier'];
const VERIFIER = 5;

/**
 * Formulaire en cinq étapes. Tous les champs restent dans la page : une étape cachée garde ce qui est écrit.
 * Le brouillon s'enregistre à chaque « Continuer » dès que l'étape 3 est remplie, car le serveur demande un événement complet.
 * `direct` : l'événement passe en ligne sans validation (super admin).
 */
export function EventForm({ event, halls, base, direct = false }: { event?: ManagedEvent; halls: Venue[]; base: string; direct?: boolean }) {
  const router = useRouter();
  const id = useRef(event?.id);
  const nextKey = useRef(10);
  const [tiers, setTiers] = useState<Tier[]>(
    event?.ticketTypes.map((t, key) => ({ key, name: t.name, price: String(t.priceXof), color: t.color, room: String(t.capacity || '') })) ?? [
      { key: 0, name: 'VIP', price: '', color: COLORS[0], room: '' },
      { key: 1, name: 'Grand public', price: '', color: COLORS[1], room: '' },
    ],
  );
  const [libre, setLibre] = useState(event?.plan.placement === 'libre');
  const [lieu, setLieu] = useState({ name: event?.venueName ?? '', commune: event?.commune ?? '' });
  const [hallId, setHallId] = useState(event ? (event.venueId ?? AUTRE) : '');
  const hall = halls.find((h) => h.id === hallId);
  const [prevenir, setPrevenir] = useState(true);
  const [zones, setZones] = useState<Zones>(() => (hall ? fit(hall.plan, event?.zones) : {}));
  const [brush, setBrush] = useState(0);
  const [byRow, setByRow] = useState(false);
  /** Bloc dont on règle les rangs un par un. */
  const [bloc, setBloc] = useState('');
  const [papier, setPapier] = useState<Papier>(event?.paper ?? {});
  const [avecPapier, setAvecPapier] = useState(Object.keys(papier).length > 0);
  /** `null` : les portes de la salle. */
  const [portes, setPortes] = useState<PorteEvenement[] | null>(event?.portes ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const titre = useRef<HTMLHeadingElement>(null);
  /** Un brouillon rouvert montre tout de suite ce qui est déjà rempli. */
  const debut = event ? (event.coverFile ? VERIFIER : 4) : 1;
  const [etape, setEtape] = useState(debut);
  const [atteinte, setAtteinte] = useState(debut);
  const [garde, setGarde] = useState(!!event);
  // Le billet et la vérification se dessinent pendant la saisie.
  const [shown, setShown] = useState({
    title: event?.title ?? '',
    date: event?.startsAt.slice(0, 10) ?? '',
    start: event?.startsAt.slice(11, 16) ?? '',
    doors: event?.doorsAt.slice(11, 16) ?? '',
    category: event?.category ?? 'Concert',
    description: event?.description ?? '',
  });
  const prices = tiers.filter((t) => t.price !== '').map((t) => Number(t.price));
  const picture = preview || (event?.coverFile ? `/api/covers/${event.coverFile}` : '');
  const ailleurs = libre && hallId === AUTRE;
  const total = hall ? hall.seated + hall.standing : 0;
  const rooms = tiers.map((_, i) => (hall ? roomOf(hall.plan, zones, i) : 0));
  const surPapier = hall && avecPapier ? compter(hall.plan, papier) : 0;
  const leBloc = hall ? (zones[bloc] ? bloc : blocksOf(hall.plan)[0].id) : '';
  const left = total - rooms.reduce((n, x) => n + x, 0);

  useEffect(() => () => URL.revokeObjectURL(preview), [preview]);
  useEffect(() => {
    // Rien n'est encore enregistré : le navigateur demande avant de quitter.
    if (garde || !shown.title) return;
    const avertir = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', avertir);
    return () => window.removeEventListener('beforeunload', avertir);
  }, [garde, shown.title]);
  function choose(f?: File) {
    if (!f || busy) return;
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }
  const edit = (key: number, patch: Partial<Tier>) => setTiers((list) => list.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  function chooseHall(next: string) {
    const h = halls.find((x) => x.id === next);
    setHallId(next);
    // Les places et les portes réglées étaient celles de l'autre salle.
    const meme = next === event?.venueId;
    setPapier(meme ? event.paper : {});
    setAvecPapier(meme && Object.keys(event.paper).length > 0);
    setPortes(meme ? event.portes : null);
    setBloc('');
    setZones(h ? fit(h.plan, next === event?.venueId ? event.zones : {}) : {});
  }
  function chooseMode(next: boolean) {
    setLibre(next);
    // Sans plan, une porte n'a pas de position : on repart de celles du lieu.
    setPortes(null);
    if (!next && hallId === AUTRE) chooseHall('');
  }
  /** Pose la catégorie choisie ; un second appui retire les places de la vente. */
  const paint = (block: string, row: number | null) =>
    setZones((z) => {
      const list = z[block];
      const on = row === null ? list.every((c) => c === brush) : list[row] === brush;
      return { ...z, [block]: list.map((c, i) => (row === null || i === row ? (on ? -1 : brush) : c)) };
    });
  const setRangs = (block: string, de: number, a: number, category: number) => setZones((z) => ({ ...z, [block]: z[block].map((c, i) => (i >= de && i <= a ? category : c)) }));
  const fill = (category: number) => setZones((z) => Object.fromEntries(Object.entries(z).map(([k, l]) => [k, l.map((c) => (c < 0 || category < 0 ? category : c))])));
  function removeTier(i: number) {
    setTiers((l) => l.filter((_, k) => k !== i));
    setZones((z) => Object.fromEntries(Object.entries(z).map(([k, l]) => [k, l.map((c) => (c === i ? -1 : c > i ? c - 1 : c))])));
    setPortes(
      (l) =>
        l?.map((p) => {
          const pour = p.pour?.filter((c) => c !== i).map((c) => (c > i ? c - 1 : c));
          return { ...p, pour: pour?.length && pour.length < tiers.length - 1 ? pour : undefined };
        }) ?? null,
    );
    setBrush((b) => (b > i || b === tiers.length - 1 ? Math.max(0, b - 1) : b));
  }
  function addTier() {
    const color = COLORS.find((c) => !tiers.some((t) => t.color === c)) ?? COLORS[0];
    setTiers([...tiers, { key: nextKey.current++, name: '', price: '', color, room: '' }]);
    setBrush(tiers.length);
  }

  async function enregistrer() {
    const f = Object.fromEntries(new FormData(form.current!)) as Record<string, string>;
    const body = {
      title: f.title,
      category: f.category,
      description: f.description,
      freeSeating: libre,
      ...(ailleurs ? { place: lieu } : { venueId: hallId }),
      // Abidjan est à l'heure UTC toute l'année.
      startsAt: `${f.date}T${f.start}:00Z`,
      doorsAt: `${f.date}T${f.doors}:00Z`,
      ticketTypes: tiers.map((t) => ({ name: t.name, priceXof: Number(t.price), color: t.color, ...(libre && { capacity: Number(t.room) }) })),
      ...(!libre && { zones, paper: avecPapier ? papier : {} }),
      portes,
    };
    if (id.current) await send(`/organizer/events/${id.current}`, 'PUT', body);
    else {
      id.current = (await send<ManagedEvent>('/organizer/events', 'POST', body)).id;
      // Recharger la page rouvre ce brouillon, au lieu d'un formulaire vide.
      window.history.replaceState(null, '', `${base}/${id.current}`);
    }
    if (file) {
      const data = new FormData();
      data.set('cover', file);
      await send(`/organizer/events/${id.current}/cover`, 'POST', data);
      setFile(null);
    }
    setGarde(true);
  }
  /** Ce qui manque à une étape : un champ mal rempli, ou une phrase à afficher. */
  function manque(n: number): Element | string | null {
    const champs = form.current!.querySelectorAll<HTMLInputElement>(`[data-etape="${n}"] :is(input, select, textarea)`);
    const faux = [...champs].find((c) => !c.checkValidity());
    if (faux) return faux;
    if (n === 1) {
      if (`${shown.date}T${shown.start}` <= new Date().toISOString().slice(0, 16)) return 'Cette date est déjà passée. Choisissez une date à venir.';
      if (shown.doors > shown.start) return 'Les portes doivent ouvrir avant le début.';
    }
    if (n === 3 && !libre) {
      const vide = rooms.findIndex((places) => !places);
      if (vide >= 0) {
        // Prête à être posée : il ne reste qu'à toucher le plan.
        setBrush(vide);
        setTimeout(() => form.current?.querySelector('.attribue')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
        return `« ${tiers[vide].name} » n’a pas encore de places : touchez ses blocs sur le plan. Pas besoin de cette catégorie ? Retirez-la avec la croix.`;
      }
    }
    return null;
  }
  /** Faux si une étape avant `vers` est mal remplie : elle s'affiche, avec ce qui manque. */
  function pret(vers: number) {
    setError('');
    for (let n = 1; n < Math.min(vers, 4); n++) {
      const x = manque(n);
      if (!x) continue;
      setEtape(n);
      if (typeof x === 'string') setError(x);
      else {
        x.closest('details')?.setAttribute('open', '');
        // Une fois l'étape affichée : le navigateur ne peut pas montrer un champ caché.
        setTimeout(() => (x as HTMLInputElement).reportValidity(), 60);
      }
      return false;
    }
    return true;
  }
  async function aller(vers: number) {
    if (!pret(vers)) return;
    if (vers > etape && vers > 3) {
      setBusy(true);
      try {
        await enregistrer();
      } catch (err) {
        setError(reason(err));
        return;
      } finally {
        setBusy(false);
      }
    }
    setEtape(vers);
    setAtteinte((a) => Math.max(a, vers));
    setTimeout(() => titre.current?.focus(), 60);
    window.scrollTo({ top: 0 });
  }
  async function finir(submit: boolean) {
    if (!pret(VERIFIER)) return;
    setBusy(true);
    try {
      await enregistrer();
      if (submit) await send(`/organizer/events/${id.current}/submit`, 'POST', direct ? { notify: prevenir } : undefined);
      router.push(submit ? `${base}/${id.current}` : base);
      router.refresh();
    } catch (err) {
      setError(reason(err));
    }
    setBusy(false);
  }
  const provisoire = !libre && !!hall && !hall.confirmed;
  const billet = (
    <div className="ticket">
      <label
        className={`zone${picture ? ' pleine' : ''}${over ? ' sur' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          choose(e.dataTransfer.files[0]);
        }}
      >
        {picture ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={picture} alt="Affiche choisie. Touchez pour la changer." />
        ) : (
          <span>
            <span>
              Choisissez l’affiche
              <br />
              ou glissez-la ici
            </span>
          </span>
        )}
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => choose(e.target.files?.[0])} />
      </label>
      <div className="tk-b">
        <strong>{shown.title || 'Nom de l’événement'}</strong>
        <span>
          {shown.date ? shortDay(shown.date) : 'Date'}
          {shown.start && `, ${hour(`${shown.date || '2000-01-01'}T${shown.start}`)}`}
          <br />
          {ailleurs ? [lieu.name, lieu.commune].filter(Boolean).join(', ') || 'Lieu' : hall ? `${hall.name}, ${hall.commune}` : 'Lieu'}
        </span>
      </div>
      <div className="tk-p">
        <span>À partir de</span>
        <b>{prices.length ? francs(Math.min(...prices)) : 'Votre prix'}</b>
      </div>
    </div>
  );
  const ligne = (n: number, nom: string, contenu: React.ReactNode) => (
    <li>
      <div>
        <b>{nom}</b>
        {contenu}
      </div>
      <button type="button" className="btn cl" onClick={() => void aller(n)}>
        Modifier<span className="vh"> : {nom}</span>
      </button>
    </li>
  );

  return (
    <form
      ref={form}
      className="assistant"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void (etape < VERIFIER ? aller(etape + 1) : finir(true));
      }}
      onChange={(e) => {
        const { name, value } = e.target as unknown as HTMLInputElement;
        if (name in shown) setShown((s) => ({ ...s, [name]: value }));
      }}
    >
      <nav aria-label="Étapes">
        <ol className="fil-etapes">
          {ETAPES.map((nom, i) => (
            <li key={nom} className={i + 1 < atteinte && i + 1 !== etape ? 'fait' : ''}>
              <button type="button" aria-current={i + 1 === etape ? 'step' : undefined} disabled={busy || i + 1 > atteinte} onClick={() => void aller(i + 1)}>
                <i>{i + 1}</i>
                <span>{nom}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="intro">
        <p>
          Étape {etape} sur {VERIFIER}
        </p>
        <h2 ref={titre} tabIndex={-1}>
          {['Quel est votre événement ?', 'Où se passe-t-il ?', 'Quelles places vendez-vous, et à quel prix ?', 'Ajoutez votre affiche', 'Tout est bon ?'][etape - 1]}
        </h2>
        {etape === VERIFIER && !direct && <p className="suite">Nous vérifions l’événement, puis nous le mettons en ligne. Vous pouvez encore le modifier en attendant.</p>}
      </div>
      <fieldset className="champs" disabled={busy}>
        <div className="carte" data-etape={1} hidden={etape !== 1}>
          <div className="lot">
            <label className="tout">
              Nom
              <input name="title" defaultValue={event?.title} required minLength={2} maxLength={48} placeholder="Festival des Lagunes" />
            </label>
            <label>
              Type
              <select name="category" defaultValue={event?.category ?? 'Concert'}>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Date
              <input name="date" type="date" defaultValue={event?.startsAt.slice(0, 10)} required />
            </label>
            <label>
              Ouverture des portes
              <input name="doors" type="time" defaultValue={event?.doorsAt.slice(11, 16)} required />
            </label>
            <label>
              Début
              <input name="start" type="time" defaultValue={event?.startsAt.slice(11, 16)} required />
            </label>
            <label className="tout">
              Description
              <textarea name="description" defaultValue={event?.description} required minLength={10} maxLength={600} />
            </label>
          </div>
        </div>
        <div className="carte" data-etape={2} hidden={etape !== 2}>
          <div className="modes" role="group" aria-label="Type de places">
            <button type="button" aria-pressed={!libre} onClick={() => chooseMode(false)}>
              <b>Places numérotées</b>
              <span>Le client choisit son siège sur le plan de la salle.</span>
            </button>
            <button type="button" aria-pressed={libre} onClick={() => chooseMode(true)}>
              <b>Places non numérotées</b>
              <span>Le client s’installe où il veut, debout ou assis.</span>
            </button>
          </div>
          <label>
            Où se passe l’événement ?
            <select value={hallId} onChange={(e) => chooseHall(e.target.value)} required>
              <option value="">Choisissez une salle</option>
              {halls.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}, {h.commune} ({nombre(h.seated + h.standing)} places)
                </option>
              ))}
              {libre && <option value={AUTRE}>Autre lieu</option>}
            </select>
          </label>
          {ailleurs && (
            <div className="lot lieu">
              <label>
                Nom du lieu
                <input value={lieu.name} onChange={(e) => setLieu({ ...lieu, name: e.target.value })} required minLength={2} maxLength={80} />
              </label>
              <label>
                Commune ou ville
                <input value={lieu.commune} onChange={(e) => setLieu({ ...lieu, commune: e.target.value })} required minLength={2} maxLength={60} />
              </label>
            </div>
          )}
          {!libre && hall && !hall.confirmed && <p className="avis">Le plan de cette salle est provisoire. Vous pouvez préparer l’événement, mais il ne sera publié qu’une fois le plan vérifié.</p>}
          {!direct && !libre && <Demande />}
        </div>
        <div className="carte" data-etape={3} hidden={etape !== 3}>
          <p className="chapeau">{libre ? 'Une ligne par sorte de place : son nom, son prix, combien vous en vendez.' : 'Donnez un nom et un prix à chaque sorte de place, puis touchez ses blocs sur le plan.'}</p>
          <ul className="categories">
            {tiers.map((t, i) => (
              <li key={t.key} className={i === brush ? 'choisie' : ''}>
                <button
                  type="button"
                  className="pinceau"
                  aria-pressed={i === brush}
                  aria-label={libre ? `Couleur de ${t.name || 'cette catégorie'}` : `Placer ${t.name || 'cette catégorie'} sur le plan`}
                  onClick={() => setBrush(i)}
                >
                  <i style={{ background: t.color }} />
                </button>
                <label>
                  Catégorie
                  <input value={t.name} onFocus={() => setBrush(i)} onChange={(e) => edit(t.key, { name: e.target.value })} required maxLength={40} />
                </label>
                <label>
                  Prix (F CFA)
                  <input type="number" inputMode="numeric" min={0} max={5000000} step={1} value={t.price} onFocus={() => setBrush(i)} onChange={(e) => edit(t.key, { price: e.target.value })} required />
                </label>
                {libre ? (
                  <label>
                    Places
                    <input type="number" inputMode="numeric" min={1} max={50000} step={1} value={t.room} onFocus={() => setBrush(i)} onChange={(e) => edit(t.key, { room: e.target.value })} required />
                  </label>
                ) : (
                  <span className="nb">
                    <b>{nombre(rooms[i])}</b> places
                  </span>
                )}
                <button type="button" className="oter" disabled={tiers.length === 1} aria-label={`Retirer ${t.name || 'cette catégorie'}`} onClick={() => removeTier(i)}>
                  ×
                </button>
                {i === brush && (
                  <div className="couleurs" role="radiogroup" aria-label="Couleur sur le plan">
                    {COLORS.map((c, k) => (
                      <button type="button" key={c} role="radio" aria-checked={t.color === c} aria-label={COLOR_NAMES[k]} style={{ background: c }} onClick={() => edit(t.key, { color: c })} />
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {tiers.length < COLORS.length && (
            <button type="button" className="plus" onClick={addTier}>
              Ajouter une catégorie
            </button>
          )}
          {libre ? (
            <p className="totalplaces">
              En tout, <b>{nombre(tiers.reduce((n, t) => n + (Number(t.room) || 0), 0))}</b> places à vendre.
            </p>
          ) : hall ? (
            <div className="attribue">
              <div className="consigne">
                <p>
                  {byRow ? (
                    <>Dans un même bloc, chaque rang peut avoir sa catégorie. Touchez un rang sur le plan, ou réglez-les ci-dessous.</>
                  ) : (
                    <>
                      Touchez les blocs à mettre en <b>{tiers[brush]?.name || 'cette catégorie'}</b>. Touchez à nouveau pour les retirer de la vente.
                    </>
                  )}
                </p>
                <div className="choix" role="group" aria-label="Attribuer">
                  <button type="button" aria-pressed={!byRow} onClick={() => setByRow(false)}>
                    Par bloc
                  </button>
                  <button type="button" aria-pressed={byRow} onClick={() => setByRow(true)}>
                    Rang par rang
                  </button>
                </div>
              </div>
              <PlanSalle
                plan={hall.plan}
                zones={zones}
                colors={tiers.map((t) => t.color)}
                parRang={byRow}
                papier={avecPapier ? papier : undefined}
                choisi={byRow ? leBloc : undefined}
                onPick={
                  busy
                    ? undefined
                    : (b, row) => {
                        setBloc(b);
                        paint(b, row);
                      }
                }
              />
              {byRow && <RangsBloc blocs={blocksOf(hall.plan)} id={leBloc} cats={zones[leBloc]} tiers={tiers} onBloc={setBloc} onRangs={(de, a, c) => setRangs(leBloc, de, a, c)} />}
              <div className="reste">
                <span>
                  {left ? `${nombre(left)} places ne sont pas en vente.` : 'Toutes les places sont en vente.'}
                  {avecPapier && surPapier > 0 && ` ${nombre(surPapier)} sont gardées pour des billets papier.`}
                </span>
                {left > 0 && (
                  <button type="button" onClick={() => fill(brush)}>
                    Mettre le reste en {tiers[brush]?.name || 'cette catégorie'}
                  </button>
                )}
                {left < total && (
                  <button type="button" onClick={() => fill(-1)}>
                    Tout effacer
                  </button>
                )}
              </div>
            </div>
          ) : (
            <p>Choisissez une salle : son plan s’affichera ici pour y placer vos catégories.</p>
          )}
          {(hall || ailleurs) && (
            <details className="option">
              <summary>
                Portes d’entrée et de sortie <small>facultatif</small>
              </summary>
              <p className="chapeau">Dites par où passe chaque catégorie : c’est écrit sur le billet du client.</p>
              <PortesEvenement
                key={`${hallId}${libre}`}
                plan={libre ? undefined : hall?.plan}
                zones={zones}
                salle={libre ? [] : (hall?.plan.portes ?? [])}
                value={portes}
                onChange={setPortes}
                tiers={tiers}
                disabled={busy}
              />
            </details>
          )}
          {!libre && hall && (
            <details className="option" open={avecPapier || undefined}>
              <summary>
                Billets papier <small>facultatif</small>
              </summary>
              <label className="bascule">
                <input type="checkbox" role="switch" checked={avecPapier} onChange={(e) => setAvecPapier(e.target.checked)} />
                <span>Garder des places pour des billets papier</span>
              </label>
              <p className="aide">Vous les vendez vous-même, hors de 8Tickets. Vous pourrez encore changer après la mise en ligne.</p>
              {avecPapier && <PlacesPapier key={hallId} plan={hall.plan} zones={zones} colors={tiers.map((t) => t.color)} value={papier} onChange={setPapier} disabled={busy} />}
            </details>
          )}
        </div>
        <div className="carte affiche-etape" hidden={etape !== 4}>
          <div>
            <p>C’est la première chose que vos clients voient. Choisissez une image depuis votre téléphone ou votre ordinateur.</p>
            <p className="aide">Format JPG ou PNG. Une image en hauteur, comme une affiche de rue, est idéale.</p>
            <p className="aide">Pas encore d’affiche ? Continuez, votre brouillon est gardé. Il en faudra une pour {direct ? 'publier' : 'envoyer l’événement'}.</p>
          </div>
          {etape === 4 && billet}
        </div>
        {etape === VERIFIER && (
          <div className="carte affiche-etape">
            <ul className="recap">
              {ligne(
                1,
                ETAPES[0],
                <span>
                  {shown.title}, {shown.category.toLowerCase()}
                  <br />
                  {shown.date && shortDay(shown.date)}, début à {shown.start.replace(':', ' h ')}, portes à {shown.doors.replace(':', ' h ')}
                </span>,
              )}
              {ligne(2, ETAPES[1], <span>{ailleurs ? `${lieu.name}, ${lieu.commune}` : hall ? `${hall.name}, ${hall.commune}` : 'À choisir'}</span>)}
              {ligne(
                3,
                ETAPES[2],
                tiers.map((t, i) => (
                  <span key={t.key}>
                    <i className="couleur" style={{ background: t.color }} />
                    {t.name} : {Number(t.price) ? francs(Number(t.price)) : 'gratuit'}, {nombre(libre ? Number(t.room) || 0 : rooms[i])} places
                  </span>
                )),
              )}
              {ligne(4, ETAPES[3], picture ? <span>Ajoutée</span> : <span className="erreur">Il manque l’affiche</span>)}
            </ul>
            {billet}
          </div>
        )}
      </fieldset>
      <div className="suite-etape">
        <p className="erreur" role="alert">
          {error}
        </p>
        {etape === VERIFIER && direct && provisoire && <p className="avis">Le plan de cette salle n’est pas encore vérifié : l’événement ne peut pas être publié.</p>}
        {etape === VERIFIER && direct && !event?.announcedAt && (
          <label className="bascule">
            <input type="checkbox" role="switch" checked={prevenir} disabled={busy} onChange={(e) => setPrevenir(e.target.checked)} />
            <span>Annoncer dans l’app</span>
          </label>
        )}
        <div className="gestes">
          {etape > 1 && (
            <button type="button" className="btn cl" disabled={busy} onClick={() => void aller(etape - 1)}>
              Retour
            </button>
          )}
          {etape < VERIFIER ? (
            <button className="btn or" disabled={busy}>
              {busy ? 'Un instant…' : 'Continuer'}
            </button>
          ) : !picture ? (
            <button key="affiche" type="button" className="btn or" disabled={busy} onClick={() => void aller(4)}>
              Ajouter l’affiche
            </button>
          ) : (
            <button key="envoi" className="btn or" disabled={busy || (direct && provisoire)}>
              {busy ? 'Un instant…' : direct ? 'Publier' : 'Envoyer à 8Tickets'}
            </button>
          )}
          {etape > 3 && (
            <button type="button" className="lien-simple" disabled={busy} onClick={() => void finir(false)}>
              Finir plus tard
            </button>
          )}
          {etape > 3 && garde && (
            <span className="aide" role="status">
              Brouillon enregistré
            </span>
          )}
        </div>
      </div>
    </form>
  );
}

/** Salle absente du catalogue : l'organisateur la demande au super admin. */
export function Demande() {
  const [state, setState] = useState<'ferme' | 'ouvert' | 'envoye'>('ferme');
  const [form, setForm] = useState({ name: '', commune: '', note: '' });
  const [error, setError] = useState('');
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value }) });
  if (state === 'envoye') return <p className="avis">Demande envoyée. Nous ajoutons la salle, puis vous pourrez la choisir ici.</p>;
  if (state === 'ferme')
    return (
      <button type="button" className="plus" onClick={() => setState('ouvert')}>
        Votre salle n’est pas dans la liste ?
      </button>
    );
  return (
    <div className="demande">
      <div className="lot">
        <label>
          Nom de la salle
          <input maxLength={80} {...field('name')} />
        </label>
        <label>
          Commune ou ville
          <input maxLength={60} {...field('commune')} />
        </label>
        <label className="tout">
          Précisions <small>(facultatif)</small>
          <input maxLength={500} placeholder="Nombre de places, contact sur place" {...field('note')} />
        </label>
      </div>
      <p className="erreur" role="alert">
        {error}
      </p>
      <div className="gestes">
        <button
          type="button"
          className="btn"
          onClick={() =>
            send('/halls/requests', 'POST', form).then(
              () => setState('envoye'),
              (e) => setError(reason(e)),
            )
          }
        >
          Demander cette salle
        </button>
        <button type="button" className="btn cl" onClick={() => setState('ferme')}>
          Annuler
        </button>
      </div>
    </div>
  );
}
