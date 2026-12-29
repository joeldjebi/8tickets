'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ManagedEvent, Venue, Zones } from '@/lib/api';
import { dessiner, type Style } from './affiche';
import { reason, send } from './client';
import { CATEGORIES, COLORS, Demande, roomOf } from './EventForm';
import { francs, hour, nombre, shortDay, weekday } from './format';
import { Icon, type ICONS } from './ico';
import { PlanSalle } from './PlanSalle';
import { deplacer, repartir, type Partage, zonesDe } from './repartir';

const AUTRE = 'autre';
const IMAGES: Record<string, keyof typeof ICONS> = { Concert: 'concert', Festival: 'festival', Humour: 'humour', Théâtre: 'theatre', Danse: 'danse', Football: 'football', Sport: 'sport', Conférence: 'conference', Autre: 'autre' };
const HEURES = ['15:00', '18:00', '19:00', '20:00', '21:00'];
/** Noms proposés, de la meilleure place à la plus simple. L'organisateur les change s'il veut. */
const NOMS: Record<number, string[]> = { 1: ['Entrée'], 2: ['VIP', 'Grand public'], 3: ['VIP', 'Premium', 'Grand public'], 4: ['VIP', 'Premium', 'Standard', 'Grand public'] };

type Question = 'type' | 'nom' | 'date' | 'lieu' | 'places' | 'sortes' | 'prix' | 'plan' | 'affiche' | 'fin';
const TITRES: Record<Question, string> = {
  type: 'Quel type d’événement organisez-vous ?',
  nom: 'Comment s’appelle-t-il ?',
  date: 'C’est quel jour, et à quelle heure ?',
  lieu: 'Où se passe-t-il ?',
  places: 'Vos clients choisissent-ils leur place ?',
  sortes: 'Combien de prix différents ?',
  prix: 'Combien coûtent les billets ?',
  plan: 'Voici vos places. Ça vous convient ?',
  affiche: 'Avez-vous une affiche ?',
  fin: 'Voici votre événement',
};
interface Sorte {
  name: string;
  price: string;
  /** Nombre de places, demandé seulement quand elles ne sont pas numérotées. */
  room: string;
}
/** Toutes les réponses. Les `null` et les vides sont des questions encore sans réponse. */
interface Reponses {
  category: string;
  title: string;
  date: string;
  start: string;
  /** Vide : une heure avant le début. */
  doors: string;
  venueId: string;
  name: string;
  commune: string;
  libre: boolean | null;
  sortes: Sorte[];
  /** Vide : le texte proposé. */
  description: string;
}
const VIDE: Reponses = { category: '', title: '', date: '', start: '', doors: '', venueId: '', name: '', commune: '', libre: null, sortes: [], description: '' };

/** Un brouillon vient du serveur, parfois d'une ancienne version : on ne garde que ce qu'on reconnaît. */
function relire(x: Record<string, unknown> | null, halls: Venue[]): Reponses {
  const r = { ...VIDE };
  if (!x) return r;
  for (const k of ['category', 'title', 'date', 'start', 'doors', 'venueId', 'name', 'commune', 'description'] as const) if (typeof x[k] === 'string') r[k] = x[k];
  if (typeof x.libre === 'boolean') r.libre = x.libre;
  if (r.category && !CATEGORIES.includes(r.category)) r.category = '';
  if (r.venueId && r.venueId !== AUTRE && !halls.some((h) => h.id === r.venueId)) r.venueId = '';
  if (Array.isArray(x.sortes) && x.sortes.length <= 4) r.sortes = x.sortes.map((s: Partial<Sorte> | null) => ({ name: String(s?.name ?? ''), price: String(s?.price ?? ''), room: String(s?.room ?? '') }));
  return r;
}
const portes = (r: Reponses) => {
  if (r.doors || !r.start) return r.doors;
  const [h, m] = r.start.split(':').map(Number);
  return h ? `${String(h - 1).padStart(2, '0')}:${String(m).padStart(2, '0')}` : '00:00';
};
const GENRES: Record<string, string> = {
  Concert: 'un concert à vivre en direct',
  Festival: 'un festival à vivre ensemble',
  Humour: 'un spectacle d’humour en direct',
  Théâtre: 'une pièce à voir sur scène',
  Danse: 'un spectacle de danse à voir sur scène',
  Football: 'un match à vivre dans les tribunes',
  Sport: 'une rencontre à vivre dans les tribunes',
  Conférence: 'une conférence à suivre sur place',
  Autre: 'un événement à vivre sur place',
};
/** Ni date ni lieu : le texte reste juste si l'événement est reporté. */
const texte = (r: Reponses) => r.description.trim() || `${r.title.trim()} : ${GENRES[r.category] ?? GENRES.Autre}. ${r.libre ? 'Prenez' : 'Choisissez'} vos places et recevez vos billets sur votre téléphone.`;
const questions = (r: Reponses): Question[] => ['type', 'nom', 'date', 'lieu', ...(r.venueId === AUTRE ? [] : (['places'] as const)), 'sortes', 'prix', ...(r.libre ? [] : (['plan'] as const)), 'affiche', 'fin'];
/** Ce qui est écrit sur l'affiche automatique. */
const signer = (r: Reponses) => JSON.stringify([r.title, r.category, r.date, r.start, r.venueId, r.name, r.commune]);
const entier = (s: string, min: number, max: number) => /^\d+$/.test(s) && Number(s) >= min && Number(s) <= max;
/** Les sortes de billets, de la plus chère à la moins chère. */
const parPrix = (l: Sorte[]) => l.map((_, i) => i).sort((a, b) => Number(l[b].price) - Number(l[a].price) || a - b);

/** Ce qui manque à une réponse, en une phrase ; rien si elle est bonne. */
function manque(q: Question, r: Reponses, zones: Zones, hall?: Venue): string {
  switch (q) {
    case 'type':
      return r.category ? '' : 'Choisissez un type.';
    case 'nom':
      return r.title.trim().length >= 2 ? '' : 'Écrivez le nom de votre événement.';
    case 'date':
      if (!r.date) return 'Choisissez le jour.';
      if (!r.start) return 'Choisissez l’heure du début.';
      if (`${r.date}T${r.start}` <= new Date().toISOString().slice(0, 16)) return 'Cette date est déjà passée. Choisissez une date à venir.';
      return portes(r) > r.start ? 'Les portes doivent ouvrir avant le début.' : '';
    case 'lieu':
      if (!r.venueId) return 'Choisissez une salle ou un autre lieu.';
      if (r.venueId !== AUTRE) return '';
      return r.name.trim().length < 2 ? 'Écrivez le nom du lieu.' : r.commune.trim().length < 2 ? 'Écrivez la commune ou la ville.' : '';
    case 'places':
      return r.libre === null ? 'Choisissez une réponse.' : '';
    case 'sortes':
      return r.sortes.length ? '' : 'Choisissez une réponse.';
    case 'prix':
      for (const [i, s] of r.sortes.entries()) {
        const nom = s.name.trim() || `billet ${i + 1}`;
        if (!s.name.trim()) return 'Donnez un nom à chaque sorte de billet.';
        if (r.sortes.some((x, k) => k < i && x.name.trim().toLowerCase() === s.name.trim().toLowerCase())) return `Deux billets s’appellent « ${nom} ». Changez un des noms.`;
        if (!entier(s.price, 0, 5_000_000)) return `Écrivez le prix de « ${nom} », en chiffres. Écrivez 0 s’il est gratuit.`;
        if (r.libre && !entier(s.room, 1, 50_000)) return `Combien de places « ${nom} » vendez-vous ?`;
      }
      return '';
    case 'plan': {
      const vide = r.sortes.findIndex((_, i) => !hall || !roomOf(hall.plan, zones, i));
      return vide < 0 ? '' : `« ${r.sortes[vide].name} » n’a pas encore de places. Touchez son nom, puis ses blocs sur le plan.`;
    }
    default:
      return '';
  }
}

/**
 * Création d'un événement, une question par écran. Les réponses se gardent sur le serveur à chaque pas ;
 * dès que les prix et les places sont connus, l'événement existe pour de bon, en brouillon.
 * `direct` : il passe en ligne sans validation (super admin).
 */
export function Questions({ halls, base, brouillon, direct = false }: { halls: Venue[]; base: string; brouillon: Record<string, unknown> | null; direct?: boolean }) {
  const router = useRouter();
  const [r, setR] = useState(() => relire(brouillon, halls));
  const hall = halls.find((h) => h.id === r.venueId);
  const plan = r.libre ? undefined : hall?.plan;
  /** Le partage proposé, tant que le plan n'a pas été touché à la main. */
  const [partage, setPartage] = useState<Partage | null>(null);
  const [main, setMain] = useState<Zones | null>(null);
  const [vu, setVu] = useState(false);
  const [pinceau, setPinceau] = useState(0);
  const base0 = plan && r.sortes.length ? repartir(plan, r.sortes.length) : null;
  const actuel = partage ?? base0;
  const zonesPour = (x: Reponses): Zones => main ?? (plan && actuel ? zonesDe(plan, actuel, parPrix(x.sortes)) : {});
  const zones = zonesPour(r);

  const premiere = (x: Reponses, z: Zones, planVu: boolean) =>
    questions(x).find(
      (k) =>
        (k === 'plan' && !planVu) ||
        manque(
          k,
          x,
          z,
          halls.find((h) => h.id === x.venueId),
        ),
    ) ?? 'fin';
  const [q, setQ] = useState<Question>(() => (brouillon ? premiere(r, {}, false) : 'type'));
  const [repris, setRepris] = useState(!!brouillon && q !== 'type');
  const [fini, setFini] = useState(false);
  const [affiche, setAffiche] = useState<{ file: File; url: string; auto: Style | null; signe?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [prevenir, setPrevenir] = useState(true);
  const [garde, setGarde] = useState(false);
  const id = useRef('');
  const envoyee = useRef<File | null>(null);
  const file = useRef(Promise.resolve());
  /** Heure du dernier changement d'écran. */
  const change = useRef(0);
  const cadre = useRef<HTMLDivElement>(null);
  const liste = questions(r);
  const n = liste.indexOf(q);
  const lieu = r.venueId === AUTRE ? `${r.name.trim()}, ${r.commune.trim()}` : hall ? `${hall.name}, ${hall.commune}` : '';
  const provisoire = !r.libre && !!hall && !hall.confirmed;

  useEffect(() => () => void (affiche && URL.revokeObjectURL(affiche.url)), [affiche]);

  useEffect(() => {
    change.current = Date.now();
  }, [q]);

  /** L'une après l'autre : une réponse ancienne n'écrase jamais la suivante. */
  const garder = (x: Reponses | null) => {
    file.current = file.current.then(async () => {
      try {
        await send('/organizer/draft', x ? 'PUT' : 'DELETE', x ? { answers: x } : undefined);
        if (x) setGarde(true);
      } catch {
        // Repris à la réponse suivante.
        setGarde(false);
      }
    });
  };
  const poser = (patch: Partial<Reponses>) => {
    setError('');
    setR((x) => ({ ...x, ...patch }));
  };

  async function creer(x: Reponses, z: Zones) {
    const corps = {
      title: x.title,
      category: x.category,
      description: texte(x),
      freeSeating: !!x.libre,
      ...(x.venueId === AUTRE ? { place: { name: x.name, commune: x.commune } } : { venueId: x.venueId }),
      // Abidjan est à l'heure UTC toute l'année.
      startsAt: `${x.date}T${x.start}:00Z`,
      doorsAt: `${x.date}T${portes(x)}:00Z`,
      ticketTypes: x.sortes.map((s, i) => ({ name: s.name, priceXof: Number(s.price), color: COLORS[i], ...(x.libre && { capacity: Number(s.room) }) })),
      ...(!x.libre && { zones: z, paper: {} }),
      portes: null,
    };
    if (id.current) await send(`/organizer/events/${id.current}`, 'PUT', corps);
    else {
      id.current = (await send<ManagedEvent>('/organizer/events', 'POST', corps)).id;
      // Recharger la page rouvre ce brouillon ; les réponses gardées ne servent plus.
      window.history.replaceState(null, '', `${base}/${id.current}`);
      garder(null);
    }
    setGarde(true);
  }
  async function creerAffiche(x: Reponses, auto: Style) {
    const h = halls.find((v) => v.id === x.venueId);
    const file = await dessiner({ title: x.title.trim(), category: x.category, date: x.date, start: x.start, lieu: h ? `${h.name}, ${h.commune}` : `${x.name.trim()}, ${x.commune.trim()}` }, auto);
    setAffiche({ file, url: URL.createObjectURL(file), auto, signe: signer(x) });
    return file;
  }
  /** L'affiche faite par 8Tickets suit les réponses changées après coup. */
  async function envoyerAffiche(x: Reponses) {
    if (!affiche) return;
    const f = affiche.auto && affiche.signe !== signer(x) ? await creerAffiche(x, affiche.auto) : affiche.file;
    if (envoyee.current === f) return;
    const data = new FormData();
    data.set('cover', f);
    await send(`/organizer/events/${id.current}/cover`, 'POST', data);
    envoyee.current = f;
  }
  const montrer = (k: Question) => {
    setQ(k);
    setError('');
    if (k === 'fin') setFini(true);
    window.scrollTo({ top: 0 });
    setTimeout(() => (cadre.current?.querySelector<HTMLElement>('[data-ici]') ?? cadre.current?.querySelector('h2'))?.focus({ preventScroll: true }), 60);
  };
  /** Travail qui passe par le site ; un refus s'affiche sous la question. */
  async function faire(quoi: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await quoi();
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  }
  /** `neuf` : la réponse remet le plan à zéro, il faudra le revoir. */
  async function continuer(x = r, neuf = false) {
    if (busy) return;
    const z = zonesPour(x);
    const faute = manque(q, x, z, hall);
    if (faute) {
      setError(faute);
      if (q === 'plan')
        setPinceau(
          Math.max(
            0,
            x.sortes.findIndex((_, i) => !hall || !roomOf(hall.plan, z, i)),
          ),
        );
      return;
    }
    const planVu = !neuf && (vu || q === 'plan');
    if (q === 'plan') setVu(true);
    setRepris(false);
    const l = questions(x);
    // Déjà arrivé au bout une fois : on ne repasse que par ce qui manque.
    const vers = fini ? premiere(x, z, planVu) : l[l.indexOf(q) + 1];
    const complet = !l.slice(0, l.indexOf('affiche')).some(
      (k) =>
        (k === 'plan' && !planVu) ||
        manque(
          k,
          x,
          z,
          halls.find((h) => h.id === x.venueId),
        ),
    );
    if (!complet) {
      if (!id.current) garder(x);
      return montrer(vers);
    }
    await faire(async () => {
      if (vers === 'affiche' || vers === 'fin') {
        await creer(x, z);
        await envoyerAffiche(x);
      }
      montrer(vers);
    });
  }
  /** Une réponse d'un seul geste : on passe tout de suite à la suite. */
  function choisir(patch: Partial<Reponses>, neuf = false) {
    const x = { ...r, ...patch };
    setR(x);
    void continuer(x, neuf);
  }
  /** Autre salle ou autre nombre de prix : le partage du plan repart de zéro. */
  const refaire = () => {
    setPartage(null);
    setMain(null);
    setVu(false);
    setPinceau(0);
  };
  function choisirLieu(venueId: string) {
    if (venueId === r.venueId) return void (venueId !== AUTRE && continuer());
    refaire();
    if (venueId === AUTRE) poser({ venueId, libre: true });
    else choisir({ venueId, libre: r.venueId === AUTRE ? null : r.libre }, true);
  }
  function choisirNombre(nb: number) {
    if (nb === r.sortes.length) return void continuer();
    refaire();
    choisir({ sortes: NOMS[nb].map((name) => ({ name, price: '', room: '', ...r.sortes.find((s) => s.name === name) })) }, true);
  }
  const sorte = (i: number, patch: Partial<Sorte>) => {
    // L'ordre des prix décide des places : un prix changé redonne un plan à regarder.
    if (patch.price !== undefined) setVu(false);
    poser({ sortes: r.sortes.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  };
  const ordre = parPrix(r.sortes);
  const bouger = (c: number, sens: 1 | -1) => (plan && actuel && !main ? deplacer(plan, actuel, ordre.indexOf(c), sens) : null);
  const peindre = (bloc: string) => {
    setError('');
    setMain({ ...zones, [bloc]: zones[bloc].map(() => pinceau) });
  };
  /** Tout est relu avant d'enregistrer : « Retour » a pu laisser une réponse incomplète. */
  function terminer(envoyer: boolean) {
    const k = premiere(r, zones, vu);
    if (k !== 'fin') {
      montrer(k);
      setError(manque(k, r, zones, hall));
      return;
    }
    void faire(async () => {
      await creer(r, zones);
      await envoyerAffiche(r);
      if (envoyer) await send(`/organizer/events/${id.current}/submit`, 'POST', direct ? { notify: prevenir } : undefined);
      router.push(`${base}/${id.current}`);
      router.refresh();
    });
  }
  function recommencer() {
    garder(null);
    setGarde(false);
    setR(VIDE);
    refaire();
    setRepris(false);
    montrer('type');
  }

  const prix = r.sortes.filter((s) => s.price !== '').map((s) => Number(s.price));
  const total = r.libre ? r.sortes.reduce((m, s) => m + (Number(s.room) || 0), 0) : 0;
  const billet = (
    <div className="ticket">
      <div className="zone pleine">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {affiche && <img src={affiche.url} alt="Votre affiche" />}
      </div>
      <div className="tk-b">
        <strong>{r.title}</strong>
        <span>
          {r.date && shortDay(r.date)}
          {r.start && `, ${hour(`2000-01-01T${r.start}`)}`}
          <br />
          {lieu}
        </span>
      </div>
      <div className="tk-p">
        <span>{prix.length > 1 ? 'À partir de' : 'Prix'}</span>
        <b>{prix.length ? (Math.min(...prix) ? francs(Math.min(...prix)) : 'Gratuit') : ''}</b>
      </div>
    </div>
  );
  const ecran =
    q === 'type' ? (
      <div className="tuiles">
        {CATEGORIES.map((c) => (
          <Tuile key={c} on={r.category === c} onClick={() => choisir({ category: c })}>
            <Icon name={IMAGES[c]} />
            <b>{c}</b>
          </Tuile>
        ))}
      </div>
    ) : q === 'nom' ? (
      <label>
        Nom de l’événement
        <input data-ici className="grand" value={r.title} maxLength={48} placeholder="Festival des Lagunes" autoComplete="off" onChange={(e) => poser({ title: e.target.value })} />
      </label>
    ) : q === 'date' ? (
      <>
        <label className="court">
          Jour
          <input data-ici type="date" value={r.date} min={new Date().toISOString().slice(0, 10)} onChange={(e) => poser({ date: e.target.value })} />
        </label>
        <fieldset>
          <legend>Heure du début</legend>
          <div className="heures">
            {HEURES.map((h) => (
              <button key={h} type="button" aria-pressed={r.start === h} onClick={() => poser({ start: h })}>
                {hour(`2000-01-01T${h}`)}
              </button>
            ))}
            <input type="time" aria-label="Une autre heure" value={r.start} onChange={(e) => poser({ start: e.target.value })} />
          </div>
        </fieldset>
        {r.start && (
          <details className="option">
            <summary>
              Les portes ouvrent à {hour(`2000-01-01T${portes(r)}`)} <small>changer</small>
            </summary>
            <label className="court">
              Ouverture des portes
              <input type="time" value={portes(r)} onChange={(e) => poser({ doors: e.target.value })} />
            </label>
          </details>
        )}
      </>
    ) : q === 'lieu' ? (
      <>
        <div className="types salles-choix">
          {halls.map((h) => (
            <Tuile key={h.id} on={r.venueId === h.id} onClick={() => choisirLieu(h.id)}>
              <span aria-hidden="true" inert>
                <PlanSalle plan={h.plan} />
              </span>
              <b>{h.name}</b>
              <span>
                {h.commune}, {nombre(h.seated + h.standing)} places
              </span>
            </Tuile>
          ))}
          <Tuile key={AUTRE} on={r.venueId === AUTRE} onClick={() => choisirLieu(AUTRE)}>
            <i>
              <Icon name="creer" />
            </i>
            <b>Un autre lieu</b>
            <span>Hôtel, plage, restaurant, terrain…</span>
          </Tuile>
        </div>
        {r.venueId === AUTRE && (
          <div className="lot lieu">
            <label>
              Nom du lieu
              <input value={r.name} maxLength={80} autoFocus onChange={(e) => poser({ name: e.target.value })} />
            </label>
            <label>
              Commune ou ville
              <input value={r.commune} maxLength={60} onChange={(e) => poser({ commune: e.target.value })} />
            </label>
            <p className="aide tout">Dans un autre lieu, les places ne sont pas numérotées.</p>
          </div>
        )}
        {!direct && <Demande />}
      </>
    ) : q === 'places' ? (
      <>
        <div className="tuiles deux">
          <Tuile
            key={'oui'}
            on={r.libre === false}
            onClick={() => {
              if (r.libre !== false) refaire();
              choisir({ libre: false }, r.libre !== false);
            }}
          >
            <Icon name="salles" />
            <b>Oui, places numérotées</b>
            <span>Le client choisit son siège sur le plan de la salle.</span>
          </Tuile>
          <Tuile key={'non'} on={r.libre === true} onClick={() => choisir({ libre: true })}>
            <Icon name="spectateurs" />
            <b>Non, placement libre</b>
            <span>Chacun s’installe où il veut, assis ou debout.</span>
          </Tuile>
        </div>
        {hall && !hall.confirmed && <p className="avis">Le plan de cette salle est encore en vérification. Avec des places numérotées, l’événement sera mis en ligne une fois le plan vérifié.</p>}
      </>
    ) : q === 'sortes' ? (
      <div className="tuiles nombres">
        {[1, 2, 3, 4].map((nb) => (
          <Tuile key={String(nb)} on={r.sortes.length === nb} onClick={() => choisirNombre(nb)}>
            <strong>{nb}</strong>
            <b>{nb === 1 ? 'Un seul prix' : `${nb} prix`}</b>
            <span>{nb === 1 ? 'Le même pour tous' : NOMS[nb].join(', ')}</span>
          </Tuile>
        ))}
      </div>
    ) : q === 'prix' ? (
      <>
        <ul className="tarifs">
          {r.sortes.map((s, i) => (
            <li key={i} className={r.libre ? 'libre' : ''}>
              <i className="couleur" style={{ background: COLORS[i] }} />
              <label>
                Nom du billet
                <input value={s.name} maxLength={40} onChange={(e) => sorte(i, { name: e.target.value })} />
              </label>
              <label>
                Prix (F CFA)
                <input {...(i === 0 && { 'data-ici': true })} inputMode="numeric" value={s.price} maxLength={7} placeholder="0" onChange={(e) => sorte(i, { price: e.target.value.replace(/\D/g, '') })} />
              </label>
              {r.libre && (
                <label>
                  Nombre de places
                  <input inputMode="numeric" value={s.room} maxLength={5} onChange={(e) => sorte(i, { room: e.target.value.replace(/\D/g, '') })} />
                </label>
              )}
            </li>
          ))}
        </ul>
        <p className="aide">{r.libre && total ? `En tout, ${nombre(total)} places à vendre. ` : ''}Écrivez 0 pour un billet gratuit. Vous pouvez changer les noms.</p>
      </>
    ) : q === 'plan' && plan ? (
      <>
        {!actuel && !main && <p className="avis">Cette salle a trop peu de rangs pour {r.sortes.length} prix. Revenez en arrière et choisissez-en moins.</p>}
        <p className="chapeau">
          {r.sortes.length > 1
            ? 'Les billets les plus chers sont devant. Pour changer, touchez un billet, puis des blocs sur le plan.'
            : 'Toutes les places sont en vente au même prix. Pour en retirer, touchez « Pas en vente », puis des blocs sur le plan.'}
        </p>
        <ul className="legende-places">
          {r.sortes.map((s, i) => (
            <li key={i}>
              <button type="button" aria-pressed={pinceau === i} onClick={() => setPinceau(i)}>
                <i className="couleur" style={{ background: COLORS[i] }} />
                <span>
                  <b>{s.name}</b>
                  {nombre(roomOf(plan, zones, i))} places
                </span>
              </button>
              {!main && r.sortes.length > 1 && ordre.at(-1) !== i && (
                <span className="plus-moins">
                  <button type="button" disabled={!bouger(i, -1)} aria-label={`Moins de places ${s.name}`} onClick={() => setPartage(bouger(i, -1))}>
                    −
                  </button>
                  <button type="button" disabled={!bouger(i, 1)} aria-label={`Plus de places ${s.name}`} onClick={() => setPartage(bouger(i, 1))}>
                    +
                  </button>
                </span>
              )}
            </li>
          ))}
          <li>
            <button type="button" aria-pressed={pinceau === -1} onClick={() => setPinceau(-1)}>
              <i className="couleur" style={{ background: '#5A3038' }} />
              <span>
                <b>Pas en vente</b>
                {nombre(roomOf(plan, zones, -1))} places
              </span>
            </button>
          </li>
        </ul>
        {(actuel || main) && <PlanSalle plan={plan} zones={zones} colors={r.sortes.map((_, i) => COLORS[i])} onPick={busy ? undefined : peindre} />}
        {(main || partage) && (
          <button
            type="button"
            className="plus"
            onClick={() => {
              setMain(null);
              setPartage(null);
            }}
          >
            Revenir à la répartition proposée
          </button>
        )}
      </>
    ) : q === 'affiche' ? (
      <div className="affiche-etape">
        <div>
          <div className="tuiles une">
            <label className="tuile">
              <Icon name="creer" />
              <b>{affiche && !affiche.auto ? 'Choisir une autre image' : 'Oui, je l’ajoute'}</b>
              <span>Une image JPG ou PNG de votre téléphone ou de votre ordinateur.</span>
              <input
                className="vh"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setError('');
                  setAffiche({ file: f, url: URL.createObjectURL(f), auto: null });
                }}
              />
            </label>
            <Tuile key={'auto'} on={!!affiche?.auto} onClick={() => void faire(async () => void (await creerAffiche(r, affiche?.auto === 'rouge' ? 'nuit' : 'rouge')))}>
              <Icon name="crayon" />
              <b>{affiche?.auto ? 'Changer de couleur' : 'Non, faites-en une pour moi'}</b>
              <span>{affiche?.auto ? 'Une version rouge et une version sombre.' : 'Avec le nom, la date et le lieu. Vous pourrez la remplacer.'}</span>
            </Tuile>
          </div>
        </div>
        {affiche && billet}
      </div>
    ) : q === 'fin' ? (
      <div className="affiche-etape">
        <div>
          <ul className="recap">
            <Ligne nom={r.title.trim()} onClick={() => montrer('nom')}>
              <span>{r.category}</span>
            </Ligne>
            <Ligne nom="Quand" onClick={() => montrer('date')}>
              <span>
                {r.date && `${weekday(r.date)} ${shortDay(r.date)}`} à {hour(`2000-01-01T${r.start}`)}, portes à {hour(`2000-01-01T${portes(r)}`)}
              </span>
            </Ligne>
            <Ligne nom="Où" onClick={() => montrer('lieu')}>
              <span>{lieu}</span>
            </Ligne>
            <Ligne nom="Billets" onClick={() => montrer('prix')}>
              {r.sortes.map((s, i) => (
                <span key={i}>
                  <i className="couleur" style={{ background: COLORS[i] }} />
                  {s.name} : {Number(s.price) ? francs(Number(s.price)) : 'gratuit'}, {nombre(r.libre ? Number(s.room) : plan ? roomOf(plan, zones, i) : 0)} places
                </span>
              ))}
            </Ligne>
            {!r.libre && (
              <Ligne nom="Plan de la salle" onClick={() => montrer('plan')}>
                <span>Places numérotées</span>
              </Ligne>
            )}
            <Ligne nom="Affiche" onClick={() => montrer('affiche')}>
              {affiche ? <span>Ajoutée</span> : <span className="erreur">Il manque l’affiche</span>}
            </Ligne>
          </ul>
          <label>
            Description
            <textarea key={texte({ ...r, description: '' })} defaultValue={texte(r)} minLength={10} maxLength={600} onChange={(e) => poser({ description: e.target.value })} />
          </label>
        </div>
        {billet}
      </div>
    ) : null;

  return (
    <form
      className="assistant questions"
      noValidate
      onClickCapture={(e) => {
        // Un double clic ne doit pas répondre aussi à la question suivante.
        if (Date.now() - change.current > 450) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (q === 'fin') terminer(true);
        else void continuer();
      }}
    >
      <div className="avance">
        <span>{q === 'fin' ? 'C’est fini' : `Question ${n + 1} sur ${liste.length - 1}`}</span>
        <progress max={liste.length - 1} value={n} aria-label="Avancement" />
      </div>
      {repris && (
        <p className="repris">
          Vous reprenez là où vous étiez.
          <button type="button" onClick={recommencer}>
            Recommencer
          </button>
        </p>
      )}
      <div ref={cadre} key={q} className="question">
        <h2 tabIndex={-1}>{TITRES[q]}</h2>
        {q === 'fin' && <p className="chapeau">{direct ? 'Vérifiez une dernière fois, puis publiez.' : 'Vérifiez une dernière fois, puis envoyez-le. Nous le relisons avant de le mettre en ligne.'}</p>}
        <fieldset disabled={busy}>{ecran}</fieldset>
      </div>
      <div className="suite-etape">
        <p className="erreur" role="alert">
          {error}
        </p>
        {q === 'fin' && direct && provisoire && <p className="avis">Le plan de cette salle n’est pas encore vérifié : l’événement ne peut pas être publié. Il reste en brouillon.</p>}
        {q === 'fin' && direct && !provisoire && (
          <label className="bascule">
            <input type="checkbox" role="switch" checked={prevenir} disabled={busy} onChange={(e) => setPrevenir(e.target.checked)} />
            <span>Annoncer dans l’app</span>
          </label>
        )}
        <div className="gestes">
          {n > 0 && (
            <button type="button" className="btn cl" disabled={busy} onClick={() => montrer(fini && q !== 'fin' ? 'fin' : liste[n - 1])}>
              Retour
            </button>
          )}
          {q !== 'fin' ? (
            <button className="btn or" disabled={busy || (q === 'plan' && !actuel && !main)}>
              {busy ? 'Un instant…' : q === 'affiche' && !affiche ? 'Plus tard' : 'Continuer'}
            </button>
          ) : affiche ? (
            <button key="envoi" className="btn or" disabled={busy || (direct && provisoire)}>
              {busy ? 'Un instant…' : direct ? 'Publier' : 'Envoyer à 8Tickets'}
            </button>
          ) : (
            <button key="affiche" type="button" className="btn or" disabled={busy} onClick={() => montrer('affiche')}>
              Ajouter l’affiche
            </button>
          )}
          {q === 'fin' && (
            <button type="button" className="lien-simple" disabled={busy} onClick={() => terminer(false)}>
              Plus de réglages
            </button>
          )}
          {q === 'type' && (
            <Link className="lien-simple" href="?formulaire">
              Utiliser le formulaire complet
            </Link>
          )}
          {garde && (
            <span className="aide" role="status">
              Brouillon enregistré
            </span>
          )}
        </div>
      </div>
    </form>
  );
}

const Tuile = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-pressed={on} onClick={onClick}>
    {children}
  </button>
);
const Ligne = ({ nom, onClick, children }: { nom: string; onClick: () => void; children: React.ReactNode }) => (
  <li>
    <div>
      <b>{nom}</b>
      {children}
    </div>
    <button type="button" className="btn cl" onClick={onClick}>
      Modifier<span className="vh"> : {nom}</span>
    </button>
  </li>
);
