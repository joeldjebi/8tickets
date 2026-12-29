'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AccesCoupe, Controle, identite, type Passage, type Verdict } from './controle';
import { CodeAgent, Guichet } from './Guichet';
import { lecteur } from './lecteur';
import { heure, jour, useTelephone } from './telephone';

const TITRES: Record<Verdict['status'], string> = {
  ok: 'Billet valable',
  essai: 'Billet valable',
  used: 'Déjà utilisé',
  other: 'Autre événement',
  unknown: 'Billet refusé',
  stale: 'QR code périmé',
  moved: 'Pas le bon téléphone',
  copy: 'Copie refusée',
  douteux: 'À vérifier',
};
const BON = (v: Verdict) => v.status === 'ok' || v.status === 'essai';
function detail(v: Verdict) {
  if (v.status === 'used') return `${v.ici ? 'Vous l’avez scanné' : `Entré${v.gate ? ` par « ${v.gate} »` : ''}`}${v.usedAt ? ` à ${heure(v.usedAt)}` : ''}.`;
  if (v.status === 'other') return `Ce billet est pour « ${v.event} ».`;
  if (v.status === 'unknown') return 'Ce QR code n’est pas un billet payé de 8Tickets.';
  if (v.status === 'stale') return 'C’est une capture, une photo ou une vidéo. Demandez à la personne d’ouvrir son billet dans 8Tickets, devant vous.';
  if (v.status === 'moved') return `Ce billet est maintenant sur un autre téléphone.${v.local ? ' Pas de réseau : si la personne vient d’en changer, réessayez avec du réseau.' : ''}`;
  if (v.status === 'copy') return 'Pour cet événement, le billet se montre dans 8Tickets, sur le téléphone. Un papier ou un PDF ne suffit pas.';
  if (v.status === 'douteux') return 'Pas de réseau, et ce billet n’est pas dans la liste du téléphone. Il a peut-être été acheté à l’instant : retrouvez du réseau, puis scannez-le encore.';
  return v.status === 'essai' ? 'Essai : rien n’est enregistré.' : '';
}
const Icone = ({ v }: { v: Verdict }) => (
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <path d={BON(v) ? 'M10 25l10 10 19-22' : v.status === 'douteux' ? 'M24 10v18M24 37v1' : 'M13 13l22 22M35 13L13 35'} />
  </svg>
);

/** Deux notes pour un bon billet, un son grave pour un refus : l'agent n'a pas besoin de regarder. */
function sonner(ctx: AudioContext | null, bon: boolean) {
  navigator.vibrate?.(bon ? 80 : [180, 90, 180]);
  if (!ctx) return;
  for (const [i, f] of (bon ? [880, 1320] : [220, 170]).entries()) {
    const o = ctx.createOscillator(),
      g = ctx.createGain(),
      t = ctx.currentTime + i * 0.13;
    o.type = bon ? 'sine' : 'square';
    o.frequency.value = f;
    g.gain.setValueAtTime(bon ? 0.35 : 0.16, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.24);
  }
}

export function PageControle({ token }: { token: string }) {
  useTelephone('/controle/');
  const [, redessiner] = useState(0);
  const [c, setC] = useState<Controle | null>(null);
  const [actif, setActif] = useState(false);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [verifie, setVerifie] = useState(false);
  const [liste, setListe] = useState(false);
  const [guichet, setGuichet] = useState(false);
  const [avis, setAvis] = useState('');
  const [panne, setPanne] = useState('');
  const [torche, setTorche] = useState<boolean | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const son = useRef<AudioContext | null>(null);
  const piste = useRef<MediaStreamTrack | null>(null);
  /** Vrai pendant qu'un résultat est affiché ou attendu. */
  const pause = useRef(false);
  const dernier = useRef({ code: '', t: 0 });

  useEffect(() => {
    const x = new Controle(token, () => redessiner((n) => n + 1));
    void x.ouvrir().then(() => setC(x));
    const echanger = () => void (!document.hidden && !x.coupe && x.echanger());
    const horloge = setInterval(echanger, 10_000);
    addEventListener('online', echanger);
    document.addEventListener('visibilitychange', echanger);
    return () => {
      clearInterval(horloge);
      removeEventListener('online', echanger);
      document.removeEventListener('visibilitychange', echanger);
    };
  }, [token]);

  const fermer = useCallback(() => {
    // Le même billet encore devant la caméra ne doit pas être relu aussitôt.
    dernier.current.t = Date.now();
    setVerdict(null);
    setAvis('');
    pause.current = false;
  }, []);
  const lu = useCallback(
    async (brut: string) => {
      const code = identite(brut);
      if (!c || pause.current || (code === dernier.current.code && Date.now() - dernier.current.t < 2500)) return;
      pause.current = true;
      dernier.current = { code, t: Date.now() };
      setVerifie(true);
      try {
        const v = await c.scanner(brut);
        setVerdict(v);
        sonner(son.current, BON(v));
      } catch (e) {
        pause.current = false;
        if (e instanceof AccesCoupe) setActif(false);
      }
      setVerifie(false);
    },
    [c],
  );
  // Un bon billet s'efface tout seul ; un refus attend l'agent.
  useEffect(() => {
    if (!verdict || !BON(verdict)) return;
    const t = setTimeout(fermer, 1800);
    return () => clearTimeout(t);
  }, [verdict, fermer]);

  // Caméra.
  useEffect(() => {
    if (!actif) return;
    let fini = false,
      flux: MediaStream | undefined,
      minuteur: ReturnType<typeof setTimeout>;
    const arreter = () => {
      clearTimeout(minuteur);
      flux?.getTracks().forEach((t) => t.stop());
      flux = undefined;
    };
    const demarrer = async () => {
      if (!navigator.mediaDevices) return setPanne('La caméra ne marche que sur une adresse sécurisée (https).');
      try {
        flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
      } catch (e) {
        const refus = (e as Error).name === 'NotAllowedError';
        return setPanne(refus ? 'L’accès à la caméra est refusé. Autorisez-la pour ce site dans les réglages du navigateur, puis rechargez la page.' : 'Aucune caméra disponible. Fermez les autres applications qui l’utilisent, puis réessayez.');
      }
      const v = video.current;
      if (fini || !v) return arreter();
      setPanne('');
      piste.current = flux.getVideoTracks()[0];
      setTorche((piste.current.getCapabilities?.() as { torch?: boolean })?.torch ? false : null);
      v.srcObject = flux;
      await v.play().catch(() => {});
      const lire = await lecteur();
      const boucle = async () => {
        if (fini || !flux) return;
        if (!pause.current && v.readyState >= 2) {
          const code = await lire(v).catch(() => undefined);
          if (code && !fini) void lu(code);
        }
        minuteur = setTimeout(boucle, 90);
      };
      void boucle();
    };
    // Certains téléphones coupent la caméra quand on change d'application.
    const retour = () => {
      if (document.hidden) arreter();
      else if (!flux) void demarrer();
    };
    void demarrer();
    document.addEventListener('visibilitychange', retour);
    return () => {
      fini = true;
      document.removeEventListener('visibilitychange', retour);
      arreter();
    };
  }, [actif, lu]);

  if (c?.coupe)
    return (
      <main className="accueil">
        <h1>Accès fermé</h1>
        <p>{c.coupe}</p>
      </main>
    );
  if (c?.verrou) return <CodeAgent c={c} verrou={c.verrou} onOuvert={() => setActif(false)} />;
  if (!c?.fiche)
    return (
      <main className="accueil">
        <h1>Contrôle des billets</h1>
        <p role="status">{c ? 'Connexion impossible. Il faut du réseau la première fois, pour recevoir la liste des billets.' : 'Chargement de la liste des billets…'}</p>
        {c && (
          <button className="gros" onClick={() => c.echanger()}>
            Réessayer
          </button>
        )}
      </main>
    );

  const { fiche } = c,
    doubles = c.journal.filter((p) => p.double).length;
  const etat = (
    <span className={`reseau${c.enLigne ? '' : ' non'}`} role="status">
      {c.enLigne ? 'En ligne' : 'Hors connexion'}
      {!!c.attente.length && `, ${c.attente.length} à envoyer`}
    </span>
  );
  const essai = !c.ouvert && (
    <p className="essai">
      <b>Mode essai.</b> {c.avant ? `Les entrées compteront à partir du ${jour(fiche.opensAt)}, ${heure(fiche.opensAt)}.` : 'Le contrôle de cet événement est terminé.'}
    </p>
  );
  if (!actif)
    return (
      <main className="accueil">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="8Tickets" width={800} height={175} />
        <h1>{fiche.event.title}</h1>
        <p>
          {jour(fiche.event.startsAt)}, {heure(fiche.event.startsAt)}
          <br />
          {fiche.event.venue}, {fiche.event.commune}
        </p>
        <p className="porte">
          {fiche.gate}
          {fiche.lead && ', responsable'}
        </p>
        {essai}
        <button
          className="gros"
          onClick={() => {
            // Le son n'est permis qu'après un geste.
            son.current ??= new AudioContext();
            void son.current.resume();
            setActif(true);
          }}
        >
          Scanner les billets
        </button>
        <p className="fin">
          {etat}
          <br />
          {c.billets.size.toLocaleString('fr-FR')} billets sur ce téléphone. Le contrôle continue même sans réseau.
        </p>
      </main>
    );
  return (
    <main className="scan">
      <video ref={video} muted playsInline />
      <header>
        <div>
          <b>{fiche.event.title}</b>
          <span>{fiche.gate}</span>
        </div>
        {etat}
      </header>
      {panne ? (
        <div className="panne" role="alert">
          <p>{panne}</p>
          <button className="gros" onClick={() => location.reload()}>
            Réessayer
          </button>
        </div>
      ) : (
        <div className={`viseur${verifie ? ' verifie' : ''}`} aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <em />
        </div>
      )}
      <footer>
        {essai}
        {!!doubles && (
          <p className="essai alerte">
            {doubles > 1 ? `${doubles} billets sont entrés` : 'Un billet est entré'} deux fois pendant la coupure. Voyez la liste.
          </p>
        )}
        <div className="barre">
          <button onClick={() => setListe(true)}>
            <b>{c.entrees.size.toLocaleString('fr-FR')}</b> {c.entrees.size > 1 ? 'entrés' : 'entré'} sur {c.billets.size.toLocaleString('fr-FR')}
          </button>
          {fiche.lead && (
            <button
              onClick={() => {
                pause.current = true;
                setGuichet(true);
              }}
            >
              Guichet
            </button>
          )}
          {torche !== null && (
            <button
              aria-pressed={torche}
              onClick={() => {
                const allumee = !torche;
                void piste.current?.applyConstraints({ advanced: [{ torch: allumee } as MediaTrackConstraintSet] }).then(() => setTorche(allumee));
              }}
            >
              Lampe
            </button>
          )}
        </div>
      </footer>
      {guichet && (
        <Guichet
          c={c}
          onClose={() => {
            pause.current = false;
            setGuichet(false);
          }}
        />
      )}
      {liste && <Journal passages={c.journal} onClose={() => setListe(false)} />}
      {verdict && (
        <button className={`verdict ${BON(verdict) ? 'bon' : verdict.status === 'douteux' ? 'doute' : 'non'}`} onClick={fermer} autoFocus>
          <Icone v={verdict} />
          <strong role="alert">{TITRES[verdict.status]}</strong>
          {verdict.place && <b>{verdict.place}</b>}
          {verdict.category && <span>{verdict.category}</span>}
          <p>{detail(verdict)}</p>
          <small>{BON(verdict) ? (verdict.local ? 'Vérifié hors connexion' : '') : 'Touchez pour continuer'}</small>
        </button>
      )}
      {verdict?.status === 'used' && verdict.entry && fiche.lead && (
        <div className="annuler">
          {avis && <p role="alert">{avis}</p>}
          <button
            className="gros"
            onClick={() => {
              const entree = verdict.entry!;
              c.annuler(entree).then(
                () => {
                  dernier.current.code = '';
                  fermer();
                },
                (e: Error) => setAvis(e.message),
              );
            }}
          >
            Annuler cette entrée
          </button>
          <small>Le billet pourra être scanné à nouveau.</small>
        </div>
      )}
    </main>
  );
}

function Journal({ passages, onClose }: { passages: Passage[]; onClose: () => void }) {
  return (
    <section className="journal" aria-label="Derniers scans">
      <div>
        <h2>Vos derniers scans</h2>
        <button onClick={onClose} autoFocus>
          Fermer
        </button>
      </div>
      {!passages.length && <p>Aucun billet scanné sur ce téléphone.</p>}
      <ul>
        {passages.map((p) => (
          <li key={p.id} className={p.double || p.annule || !BON(p) ? 'non' : 'bon'}>
            <time>{heure(p.at)}</time>
            <span>
              <b>{p.place ?? TITRES[p.status]}</b>
              {p.annule ? 'Entrée annulée.' : p.double ? `Entré deux fois : déjà passé par « ${p.gate} » à ${heure(p.usedAt!)}.` : BON(p) ? `${p.category}${p.status === 'essai' ? ', essai' : ''}` : `${p.place ? `${TITRES[p.status]}. ` : ''}${detail(p)}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
