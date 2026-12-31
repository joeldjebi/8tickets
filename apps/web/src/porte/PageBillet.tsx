'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Demande, type Assurance } from './Assurance';
import { type Cle, dessin, laCle, PAS } from './cle';
import { garder, lire } from './reserve';
import { heure, jour, useTelephone } from './telephone';

interface Billet {
  place: string;
  category: string;
  /** « Entrée Nord » ; absente d'un billet gardé avant cette indication. */
  entrance?: string | null;
  ref: string;
  /** Absent pour un billet renforcé : le téléphone porteur le fabrique. */
  qr: string | null;
  usedAt: string | null;
  /** Envoyé à quelqu'un d'autre. */
  sent: { to: string; canTakeBack: boolean } | null;
  /** Absent quand la revente n'est pas possible pour ce billet. */
  resale?: Revente;
  /** Absente quand le billet n'est pas assuré, ou plus à cette personne. */
  insurance?: Assurance;
}
interface Revente {
  state: 'possible' | 'requested' | 'listed' | 'buying' | 'sold';
  priceXof: number;
  feeXof: number;
  backXof: number;
  totalXof: number;
  closesAt: string;
  reason: string | null;
  refundedAt: string | null;
  /** 8Tickets confirme chaque demande avant de la publier. */
  manual: boolean;
}
const F = (n: number) => `${n.toLocaleString('fr-FR')}\u00a0F`;
export interface Billets {
  event: { title: string; venue: string; commune: string; startsAt: string; doorsAt: string; coverFile: string };
  tickets: Billet[];
  secured: boolean;
  now?: string;
  revealAt?: string;
  /** Nom du téléphone qui porte les billets. */
  device?: string | null;
  hasEmail?: boolean;
  /** Billet reçu : de qui, masqué. Vide sans e-mail connu. */
  receivedFrom?: string | null;
}
type Panneau = { quoi: 'envoi'; ref: string; place: string } | { quoi: 'revente'; t: Billet } | { quoi: 'assurance'; t: Billet; a: Assurance } | { quoi: 'code'; id: string; sentTo: string } | null;

async function demander<T = Billets>(token: string, chemin: string, corps?: object): Promise<T> {
  const res = await fetch(`/api/orders/${token}/${chemin}`, {
    method: 'POST',
    ...(corps instanceof FormData ? { body: corps } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps ?? {}) }),
    // Une photo met plus de temps à partir sur un réseau lent.
    signal: AbortSignal.timeout(corps instanceof FormData ? 90_000 : 15_000),
  }).catch(() => {
    throw new Error('Pas de réseau. Ce geste demande une connexion.');
  });
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error((Array.isArray(j?.message) ? j.message[0] : j?.message) ?? 'Un problème est survenu. Réessayez.');
  return j;
}

/** Le billet en plein écran, à montrer à l'entrée. Un billet par écran, on glisse pour passer au suivant. */
export function PageBillet({ token, billets }: { token: string; billets: Billets }) {
  useTelephone('/billet/');
  const [b, setB] = useState(billets);
  const { event: e, tickets, secured } = b;
  const [n, setN] = useState(0);
  const [ouverture] = useState(() => Date.now());
  const file = useRef<HTMLDivElement>(null);
  const tous = tickets.every((t) => t.usedAt || t.sent || t.insurance?.state === 'accepted');

  // ---------- Billets renforcés ----------
  const [cle, setCle] = useState<Cle | null>(null);
  const [sansCle, setSansCle] = useState(false);
  /** Heure du site moins heure du téléphone. Inconnue avant la première réponse. */
  const decalage = useRef(0);
  const [temps, setTemps] = useState(0);
  const [panneau, setPanneau] = useState<Panneau>(null);
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [lien, setLien] = useState<{ trace: string; taille: number } | null>(null);

  const recevoir = useCallback(
    (x: Billets) => {
      if (x.now) decalage.current = Date.parse(x.now) - Date.now();
      setB(x);
      // La page gardée hors ligne peut dater d'avant l'activation : l'état, lui, est toujours le dernier.
      if (x.secured) void garder(`billet/${token}`, { billets: x, decalage: decalage.current }).catch(() => {});
    },
    [token],
  );
  const relire = useCallback(async () => {
    const res = await fetch(`/api/orders/${token}/tickets/screen`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (res?.ok) recevoir(await res.json());
    return !!res?.ok;
  }, [token, recevoir]);
  useEffect(() => {
    if (!secured) return;
    let fini = false;
    void (async () => {
      const k = await laCle().catch(() => null);
      if (fini) return;
      if (k) setCle(k);
      else setSansCle(true);
      if (!matchMedia('(pointer: coarse)').matches) setLien(dessin(location.href));
      // D'abord ce que le téléphone a gardé : à l'entrée, on n'attend pas un réseau faible.
      const garde = await lire<{ billets: Billets; decalage: number }>(`billet/${token}`).catch(() => undefined);
      if (garde && !fini) {
        decalage.current = garde.decalage;
        setB(garde.billets);
        setTemps(Date.now() + decalage.current);
      }
      await relire();
      if (!fini) setTemps(Date.now() + decalage.current);
    })();
    const t = setInterval(() => setTemps(Date.now() + decalage.current), 1000);
    return () => {
      fini = true;
      clearInterval(t);
    };
  }, [secured, token, relire]);
  const agir = async (quoi: () => Promise<Panneau | void>) => {
    setOccupe(true);
    setErreur('');
    try {
      setPanneau((await quoi()) ?? null);
    } catch (x) {
      setErreur((x as Error).message);
    }
    setOccupe(false);
  };
  const activer = (preuve?: object) => agir(async () => recevoir(await demander(token, 'device', { key: cle!.publique, ...preuve })));
  const demanderCode = () =>
    agir(async () => {
      const r = await demander<{ id: string; sentTo: string }>(token, 'device/code');
      return { quoi: 'code', ...r };
    });
  const signe = async (mot: string, ref: string, email?: string) => {
    const at = Math.floor(temps / 1000);
    return { ref, at, email, signature: await cle!.signer(['8tickets', mot, ref, email, at].filter((x) => x !== undefined).join('/')) };
  };

  // L'écran change dès que l'agent a scanné le billet.
  useEffect(() => {
    if (tous) return;
    const t = setInterval(() => void (!document.hidden && relire()), 6000);
    return () => clearInterval(t);
  }, [relire, tous]);
  const aller = (i: number) => file.current!.scrollTo({ left: i * file.current!.clientWidth, behavior: 'smooth' });

  const ici = !secured || (!!cle && b.device === cle.nom);
  const visible = !secured || (!!temps && temps >= Date.parse(b.revealAt!));
  const revendre = (t: Billet) =>
    agir(async () => {
      await demander(token, 'resale', secured ? await signe('revente', t.ref) : { ref: t.ref });
      await relire();
    });
  const garderBillet = (t: Billet) =>
    agir(async () => {
      await demander(token, 'resale/withdraw', { ref: t.ref });
      await relire();
    });
  const rembourser = (t: Billet, f: FormData) =>
    agir(async () => {
      f.set('ref', t.ref);
      if (secured) {
        const { at, signature } = await signe('assurance', t.ref);
        f.set('at', String(at));
        f.set('signature', signature);
      }
      await demander(token, 'claims', f);
      await relire();
    });
  const annuler = (t: Billet) =>
    agir(async () => {
      await demander(token, 'claims/cancel', { ref: t.ref });
      await relire();
    });
  const dedans = (t: Billet) => {
    if (t.insurance?.state === 'accepted')
      return (
        <div className="etat">
          <b>Demande acceptée</b>
          <p>
            {t.insurance.refundedAt ? 'Nous vous avons remboursé ' : 'Vous récupérez '}
            <strong className="rendu">{F(t.insurance.amountXof)}</strong>
            sur le numéro qui a payé.
          </p>
          <p>{t.insurance.refundedAt ? 'Votre billet ne marche plus.' : 'Votre billet ne marche plus. Un e-mail vous préviendra quand l’argent est parti.'}</p>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="gros rouge" href="/">
            Voir l’agenda
          </a>
        </div>
      );
    if (t.resale?.state === 'sold')
      return (
        <div className="etat">
          <b>Billet revendu</b>
          <p>
            {t.resale.refundedAt ? 'Nous vous avons remboursé ' : 'Nous vous remboursons '}
            <strong className="rendu">{F(t.resale.backXof)}</strong>
          </p>
          <p>{t.resale.refundedAt ? 'Ce billet n’ouvre plus l’entrée.' : 'Ce billet n’ouvre plus l’entrée. Un e-mail vous préviendra quand l’argent est parti.'}</p>
        </div>
      );
    if (t.sent)
      return (
        <div className="etat">
          <b>Billet envoyé</b>
          <p>{t.sent.to ? `Il est maintenant à ${t.sent.to}.` : 'Il est à une autre personne.'}</p>
          {t.sent.canTakeBack && ici && (
            <>
              <p>Tant qu’il n’est pas ouvert, vous pouvez le reprendre.</p>
              <button className="lien" disabled={occupe} onClick={() => agir(async () => recevoir(await demander(token, 'take-back', await signe('reprise', t.ref))))}>
                Reprendre le billet
              </button>
            </>
          )}
        </div>
      );
    if (!secured) return <Dessin trace={t.qr!} taille={25} />;
    if (t.usedAt) return <div className="etat" />;
    if (sansCle)
      return (
        <div className="etat">
          <b>Navigateur non compatible</b>
          <p>Ouvrez ce lien dans Chrome ou Safari, hors navigation privée, ou dans l’application 8Tickets.</p>
        </div>
      );
    if (!cle || !temps) return <div className="etat" />;
    if (!ici)
      return (
        <div className="etat">
          {lien ? (
            <>
              <b>Ouvrez-le sur votre téléphone</b>
              <svg className="lienqr" viewBox={`-2 -2 ${lien.taille + 4} ${lien.taille + 4}`} shapeRendering="crispEdges" role="img" aria-label="QR code du lien, pas un billet">
                <path d={lien.trace} />
              </svg>
              <p>Scannez avec l’appareil photo de votre téléphone. Ceci n’est pas votre billet.</p>
            </>
          ) : b.device ? (
            <>
              <b>Sur un autre téléphone</b>
              <p>Ce billet ne s’affiche que sur un seul téléphone. Pour le mettre sur celui-ci, il faut un code reçu par e-mail.</p>
              <button className="gros rouge" disabled={occupe} onClick={demanderCode}>
                Utiliser ce téléphone
              </button>
            </>
          ) : (
            <>
              <b>Mettez-le sur ce téléphone</b>
              <p>Pour éviter les copies, votre billet ne s’affichera que sur un seul téléphone : celui que vous aurez à l’entrée.</p>
              <button className="gros rouge" disabled={occupe} onClick={() => activer()}>
                Utiliser ce téléphone
              </button>
            </>
          )}
        </div>
      );
    if (!visible)
      return (
        <div className="etat">
          <Cadenas />
          <b>Le QR code arrive</b>
          <p>
            Il apparaîtra ici le {jour(b.revealAt!)} à {heure(b.revealAt!)}, même sans réseau.
          </p>
        </div>
      );
    return <QrTournant cle={cle} reference={t.ref} temps={temps} />;
  };
  const envoyable = secured && ici && cle;

  return (
    <main className="billet">
      <header>
        {/* Rechargement complet voulu : le site public a ses propres styles. */}
        <a href={`/commande/${token}`}>Retour</a>
        {tickets.length > 1 && (
          <span role="status">
            Billet {n + 1} sur {tickets.length}
          </span>
        )}
      </header>
      <div className="file" ref={file} onScroll={(x) => setN(Math.round(x.currentTarget.scrollLeft / x.currentTarget.clientWidth))}>
        {tickets.map((t, i) => (
          <article key={i} className={t.usedAt ? 'entre' : ''}>
            <div className="titre">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/covers/${e.coverFile}`} alt="" />
              <div>
                <h1>{e.title}</h1>
                <p>
                  {jour(e.startsAt)}, {heure(e.startsAt)}
                  <br />
                  {e.venue}, {e.commune}
                </p>
                {b.receivedFrom != null && <p className="parou">{b.receivedFrom ? `Reçu de ${b.receivedFrom}` : 'Reçu d’un ami'}</p>}
              </div>
            </div>
            <div className="qr">
              {dedans(t)}
              {t.usedAt && !t.sent && (
                <p className="venu" role="status">
                  <b>Bienvenue !</b>Entré à {heure(t.usedAt)}
                </p>
              )}
            </div>
            <strong>{t.place}</strong>
            <p>{t.category}</p>
            {t.entrance && <p className="parou">{t.entrance}</p>}
            {t.insurance?.state === 'accepted' ? null : t.insurance?.state === 'sent' ? (
              <div className="revente">
                <b>Demande envoyée</b>
                <ol className="suivi">
                  <li className="passe">Envoyée le {jour(t.insurance.at!)}</li>
                  <li>
                    Réponse avant le {jour(t.insurance.dueAt!)} à {heure(t.insurance.dueAt!)}
                  </li>
                  <li>{F(t.insurance.amountXof)} sur le numéro qui a payé, si c’est accepté</li>
                </ol>
                <p>En attendant la réponse, votre billet reste valable.</p>
                <button className="lien" disabled={occupe} onClick={() => annuler(t)}>
                  Annuler ma demande
                </button>
              </div>
            ) : t.resale && ['requested', 'listed', 'buying'].includes(t.resale.state) ? (
              <div className="revente">
                <b>{t.resale.state === 'requested' ? 'Revente demandée' : t.resale.state === 'buying' ? 'Un acheteur est en train de payer' : 'En vente'}</b>
                <p>
                  {t.resale.state === 'requested' ? 'Nous la vérifions. ' : ''}
                  {t.resale.state === 'buying'
                    ? `Vous récupérez ${F(t.resale.backXof)} si le paiement aboutit.`
                    : `Votre billet reste valable. S’il est acheté avant le ${jour(t.resale.closesAt)} à ${heure(t.resale.closesAt)}, vous récupérez ${F(t.resale.backXof)}.`}
                </p>
                {t.resale.state !== 'buying' && (
                  <button className="lien" disabled={occupe} onClick={() => garderBillet(t)}>
                    Retirer de la vente
                  </button>
                )}
              </div>
            ) : (
              !t.sent &&
              !t.usedAt && (
                <div className={`choix${t.insurance?.canAsk ? ' revente' : ''}`}>
                  {t.insurance?.canAsk && (
                    <>
                      <p>
                        <b>Un empêchement ?</b>
                        {t.insurance.reason ? `Votre dernière demande n’a pas abouti : ${t.insurance.reason}` : `Votre billet est assuré. Si votre cas est couvert, vous récupérez ${F(t.insurance.amountXof)}.`}
                      </p>
                      {(!secured || envoyable) && (
                        <button
                          className="gros rouge"
                          onClick={() => {
                            setErreur('');
                            setPanneau({ quoi: 'assurance', t, a: t.insurance! });
                          }}
                        >
                          Demander le remboursement
                        </button>
                      )}
                    </>
                  )}
                  {envoyable && (
                    <button
                      className="lien"
                      onClick={() => {
                        setErreur('');
                        setPanneau({ quoi: 'envoi', ref: t.ref, place: t.place });
                      }}
                    >
                      Envoyer à un ami
                    </button>
                  )}
                  {t.resale?.state === 'possible' && (!secured || envoyable) && (
                    <button
                      className="lien"
                      onClick={() => {
                        setErreur('');
                        setPanneau({ quoi: 'revente', t });
                      }}
                    >
                      Revendre
                    </button>
                  )}
                </div>
              )
            )}
          </article>
        ))}
      </div>
      {tickets.length > 1 && (
        <nav aria-label="Vos billets">
          <button onClick={() => aller(n - 1)} disabled={!n}>
            Précédent
          </button>
          <button onClick={() => aller(n + 1)} disabled={n === tickets.length - 1}>
            Suivant
          </button>
        </nav>
      )}
      <p className="conseil" role={erreur && !panneau ? 'alert' : undefined}>
        {erreur && !panneau
          ? erreur
          : tickets.every((t) => t.usedAt)
            ? 'Bonne soirée !'
            : tickets.every((t) => t.sent)
              ? ''
              : secured
                ? ici && visible
                  ? 'Le QR code change sans arrêt : une capture ne permet pas d’entrer. Il marche aussi sans réseau.'
                  : 'Un billet, un téléphone, une entrée.'
                : 'Montrez cet écran à l’agent, luminosité au maximum. Ouvert une fois, il marche aussi sans réseau.'}
      </p>
      {Date.parse(e.startsAt) + 4 * 3_600_000 < (temps || ouverture) && (
        <a className="gros" href={`/avis/${token}`}>
          Donner mon avis
        </a>
      )}
      {panneau && (
        <Feuille titre={panneau.quoi === 'envoi' ? 'Envoyer à un ami' : panneau.quoi === 'revente' ? 'Revendre mon billet' : panneau.quoi === 'assurance' ? 'Que se passe-t-il ?' : 'Entrez le code'} onClose={() => setPanneau(null)}>
          {panneau.quoi === 'assurance' ? (
            <Demande a={panneau.a} place={`${e.title} · ${panneau.t.category}, ${panneau.t.place}`} erreur={erreur} occupe={occupe} onOui={(f) => rembourser(panneau.t, f)} onNon={() => setPanneau(null)} />
          ) : panneau.quoi === 'revente' ? (
            <Revendre t={panneau.t} erreur={erreur} occupe={occupe} onOui={() => revendre(panneau.t)} onNon={() => setPanneau(null)} />
          ) : (
            <form
              className="saisie"
              onSubmit={(x) => {
                x.preventDefault();
                const v = String(new FormData(x.currentTarget).get('v')).trim();
                if (panneau.quoi === 'code') return void activer({ request: panneau.id, code: v });
                void agir(async () => recevoir(await demander(token, 'send', await signe('envoi', panneau.ref, v.toLowerCase()))));
              }}
            >
              {panneau.quoi === 'envoi' ? (
                <>
                  <p>
                    <b>{panneau.place}</b> quittera ce téléphone et n’ouvrira l’entrée que sur celui de votre ami.
                  </p>
                  <label>
                    E-mail de votre ami
                    <input key="e" name="v" type="email" autoComplete="off" autoCapitalize="none" maxLength={200} required autoFocus />
                  </label>
                </>
              ) : (
                <>
                  <p>Nous l’avons envoyé à {panneau.sentTo}. Regardez aussi dans les indésirables.</p>
                  <label>
                    Code à 6 chiffres
                    <input key="c" name="v" className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={9} required autoFocus />
                  </label>
                </>
              )}
              <p role="alert">{erreur}</p>
              <button className="gros rouge" disabled={occupe}>
                {panneau.quoi === 'envoi' ? 'Envoyer le billet' : 'Mettre sur ce téléphone'}
              </button>
            </form>
          )}
        </Feuille>
      )}
    </main>
  );
}

/** Ce que le client récupère, dit avant de demander. */
function Revendre({ t, erreur, occupe, onOui, onNon }: { t: Billet; erreur: string; occupe: boolean; onOui: () => void; onNon: () => void }) {
  const r = t.resale!;
  return (
    <section className="saisie revendre">
      <p>
        {t.category}, {t.place}
      </p>
      {r.reason && <p className="refuse">Votre dernière demande n’a pas abouti : {r.reason}</p>}
      <dl>
        <div>
          <dt>Vous l’avez payé</dt>
          <dd>{F(r.priceXof)}</dd>
        </div>
        {r.feeXof > 0 && (
          <div>
            <dt>Frais de l’opérateur</dt>
            <dd>− {F(r.feeXof)}</dd>
          </div>
        )}
        <div className="total">
          <dt>Vous récupérez</dt>
          <dd>{F(r.backXof)}</dd>
        </div>
      </dl>
      <ul>
        <li>
          {r.manual ? '8Tickets confirme votre demande, puis propose' : '8Tickets propose'} votre place aux acheteurs
          {r.totalXof > r.priceXof ? ` à ${F(r.totalXof)}, frais de revente compris` : ''}.
        </li>
        <li>
          <b>Si elle est achetée</b>, votre billet s’arrête et nous vous remboursons.
        </li>
        <li>
          <b>Si elle ne part pas</b> avant le {jour(r.closesAt)} à {heure(r.closesAt)}, votre billet reste à vous et marche à l’entrée.
        </li>
      </ul>
      <p role="alert">{erreur}</p>
      <button className="gros rouge" disabled={occupe} onClick={onOui}>
        {r.manual ? 'Demander la revente' : 'Mettre en vente'}
      </button>
      <button className="gros contour" onClick={onNon}>
        Garder mon billet
      </button>
    </section>
  );
}

const Dessin = ({ trace, taille }: { trace: string; taille: number }) => (
  <svg viewBox={`-2 -2 ${taille + 4} ${taille + 4}`} shapeRendering="crispEdges" role="img" aria-label="QR code du billet">
    <path d={trace} />
  </svg>
);
const Cadenas = () => (
  <svg className="cadenas" viewBox="0 0 48 48" aria-hidden="true">
    <path d="M10 22h28v20H10zM16 22v-7a8 8 0 0 1 16 0v7M24 30v5" />
  </svg>
);

/** Signé à nouveau à chaque tranche de quinze secondes, par ce téléphone. */
function QrTournant({ cle, reference, temps }: { cle: Cle; reference: string; temps: number }) {
  const [d, setD] = useState<{ trace: string; taille: number } | null>(null);
  const tranche = Math.floor(temps / 1000 / PAS);
  useEffect(() => {
    let fini = false;
    void cle.qr(reference, tranche * PAS * 1000).then((x) => !fini && setD(x));
    return () => {
      fini = true;
    };
  }, [cle, reference, tranche]);
  if (!d) return <div className="etat" />;
  return (
    <>
      <Dessin {...d} />
      {/* Redémarre à chaque nouveau QR code : l'agent voit que l'écran est vivant. */}
      <i className="vivant" key={tranche} style={{ animationDuration: `${PAS}s` }} aria-hidden="true" />
    </>
  );
}

function Feuille({ titre, onClose, children }: { titre: string; onClose: () => void; children: React.ReactNode }) {
  const d = useRef<HTMLDialogElement>(null);
  useEffect(() => d.current!.showModal(), []);
  return (
    <dialog ref={d} className="feuille" aria-label={titre} onClose={onClose} onClick={(x) => x.target === d.current && onClose()}>
      <div>
        <h2>{titre}</h2>
        <button onClick={onClose}>Fermer</button>
      </div>
      {children}
    </dialog>
  );
}
