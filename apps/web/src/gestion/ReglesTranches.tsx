'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import { send } from './client';
import { francs } from './format';
import type { Cause, Payeur, Regles } from './types-tranches';
import { Groupe, Rangee } from './ui';

type Nombre = Exclude<{ [K in keyof Regles]: Regles[K] extends number ? K : never }[keyof Regles], undefined>;
type Champ = [cle: Nombre, titre: string, aide: string, unite: string];
const GROUPES: [string, string, Champ[]][] = [
  [
    'Les versements',
    'Ce que le client doit verser, et quand.',
    [
      ['minPriceXof', 'Prix minimum du billet', 'En dessous, le client paie en une seule fois.', 'F'],
      ['firstPercent', 'Premier versement', 'Part du prix total à verser pour commencer.', '%'],
      ['maxPayments', 'Nombre de versements, au plus', 'Le premier compris.', 'versements'],
      ['minPaymentXof', 'Plus petit versement', 'Le dernier peut être plus petit.', 'F'],
      ['deadlineDays', 'Date limite', 'Tout doit être payé ce nombre de jours avant l’événement.', 'jours avant'],
      ['minDays', 'Temps minimum pour payer', 'S’il reste moins de temps avant la date limite, ce n’est plus proposé.', 'jours'],
    ],
  ],
  [
    'Les places',
    'Pour ne pas bloquer la vente.',
    [
      ['reservePercent', 'Places gardées, au plus', 'Part d’une catégorie que les paiements en cours peuvent garder.', '%'],
      ['holdMinutes', 'Temps pour le dernier versement', 'Sans place gardée, nous bloquons une place pendant que le client finit de payer.', 'minutes'],
    ],
  ],
  [
    'Les messages au client',
    'Par notification et par e-mail, sans rien faire.',
    [
      ['alertFrom', 'Première alerte', 'Quand il ne reste plus que cette part des billets.', '%'],
      ['alertStep', 'Puis tous les', 'Une nouvelle alerte à chaque baisse.', '%'],
      ['alertsPerDay', 'Alertes par jour, au plus', 'Le client reçoit seulement la plus récente.', 'par jour'],
      ['alertUrgent', 'Alerte immédiate', 'Sous cette part, le client est prévenu tout de suite.', '%'],
    ],
  ],
];
const RENDUS: [Cause, string, string][] = [
  ['cancelled', 'Événement annulé', 'Il n’aura pas lieu.'],
  ['postponed', 'Événement reporté', 'Si le client préfère être remboursé que garder son billet.'],
  ['soldout', 'Plus de places', 'Tout est vendu avant la fin des versements.'],
  ['late', 'Date limite passée', 'Le client n’a pas fini de payer à temps.'],
  ['quit', 'Le client arrête', 'Il demande à être remboursé.'],
];
const PAYEURS: [Payeur, string][] = [
  ['client', 'Le client'],
  ['organizer', 'L’organisateur'],
  ['platform', '8Tickets'],
];
const NOMBRES = [...GROUPES.flatMap(([, , c]) => c.map(([cle]) => cle)), 'feePercent' as const];
const ecrire = (n: number) => String(n).replace('.', ',');
/** « 2,5 » → 2.5 ; NaN si ce n'est pas un nombre. */
const lire = (t: string) => (t.trim() ? Number(t.replace(/\s/g, '').replace(',', '.')) : NaN);

const Case = ({ nom, valeur, unite, change }: { nom: string; valeur: string; unite: string; change: (t: string) => void }) => (
  <div className="commission">
    <label>
      <span className="vh">{nom}</span>
      <input type="text" inputMode="decimal" value={valeur} aria-invalid={Number.isNaN(lire(valeur))} onChange={(e) => change(e.target.value)} />
    </label>
    <span>{unite}</span>
  </div>
);

/** Toutes les règles, au choix du super admin. Avec `id` : celles d'un événement, qui suit les règles générales tant que `propres` est faux. */
export function ReglesTranches({ id, regles, propres = false }: { id?: string; regles: Regles; propres?: boolean }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [ouvert, setOuvert] = useState(!id || propres);
  const [permis, setPermis] = useState(regles.allowed);
  const [n, setN] = useState(() => Object.fromEntries(NOMBRES.map((k) => [k, ecrire(regles[k])])) as Record<Nombre, string>);
  const [rappels, setRappels] = useState(regles.reminders.join(', '));
  const [rendus, setRendus] = useState(() => Object.fromEntries(RENDUS.map(([c]) => [c, { percent: ecrire(regles.refunds[c].percent), fees: regles.refunds[c].fees }])) as Record<Cause, { percent: string; fees: Payeur }>);
  const [fait, setFait] = useState(false);
  const touche = () => setFait(false);

  const jours = rappels.split(/[^\d]+/).filter(Boolean).map(Number);
  const valide = NOMBRES.every((k) => !Number.isNaN(lire(n[k]))) && RENDUS.every(([c]) => !Number.isNaN(lire(rendus[c].percent)));
  const prix = Math.max(20_000, lire(n.minPriceXof) || 0);
  const premier = Math.min(prix, Math.max(Math.ceil((prix * lire(n.firstPercent)) / 500) * 5, lire(n.minPaymentXof)));

  const envoyer = (rules: Regles | null) =>
    run(async () => {
      await send(id ? `/admin/events/${id}/instalments` : '/admin/instalments/rules', 'PUT', id ? { rules } : rules);
      setFait(true);
      router.refresh();
    });
  const enregistrer = () =>
    envoyer({
      ...(Object.fromEntries(NOMBRES.map((k) => [k, lire(n[k])])) as Record<Nombre, number>),
      allowed: permis,
      reminders: jours,
      refunds: Object.fromEntries(RENDUS.map(([c]) => [c, { percent: lire(rendus[c].percent), fees: rendus[c].fees }])) as Regles['refunds'],
    });

  const suivre = id && (
    <Rangee titre="Règles de cet événement" aide={ouvert ? 'Elles remplacent les règles générales pour cet événement.' : `Il suit les règles générales : ${regles.allowed ? 'autorisé' : 'interdit'}.`} erreur={ouvert ? '' : error}>
      <label>
        <span className="vh">Règles de cet événement</span>
        <select
          value={ouvert ? 'propres' : 'generales'}
          disabled={busy}
          onChange={(e) => {
            const siennes = e.target.value === 'propres';
            setOuvert(siennes);
            touche();
            if (!siennes && propres) void envoyer(null).then((ok) => !ok && setOuvert(true));
          }}
        >
          <option value="generales">Suivre les règles générales</option>
          <option value="propres">Règles propres à cet événement</option>
        </select>
      </label>
    </Rangee>
  );
  if (!ouvert)
    return (
      <Groupe titre="Règles de 8Tickets" note="L’organisateur ne peut pas les changer.">
        {suivre}
      </Groupe>
    );
  return (
    <form
      className="regles-tranches"
      onSubmit={(e) => {
        e.preventDefault();
        if (valide) void enregistrer();
      }}
      onChange={touche}
    >
      <Groupe titre={id ? 'Règles de 8Tickets' : 'Autorisation'} note={id ? 'L’organisateur ne peut pas les changer.' : 'Pour tous les événements, sauf ceux qui ont leurs propres règles.'}>
        {suivre}
        <Rangee titre="Paiement en plusieurs fois" aide={permis ? 'L’organisateur peut le proposer, et choisit pour quels billets.' : 'Aucun nouveau client ne peut commencer. Ceux qui ont commencé peuvent finir.'}>
          <label className="bascule">
            <input type="checkbox" role="switch" aria-label="Autoriser le paiement en plusieurs fois" checked={permis} onChange={(e) => setPermis(e.target.checked)} />
            <span>{permis ? 'Autorisé' : 'Interdit'}</span>
          </label>
        </Rangee>
      </Groupe>
      {GROUPES.map(([titre, note, champs]) => (
        <Groupe key={titre} titre={titre} note={note}>
          {champs.map(([cle, nom, aide, unite]) => (
            <Rangee key={cle} titre={nom} aide={aide}>
              <Case nom={nom} valeur={n[cle]} unite={unite} change={(t) => setN({ ...n, [cle]: t })} />
            </Rangee>
          ))}
          {titre === 'Les versements' && premier > 0 && (
            <p className="avis">
              Exemple, pour un billet à {francs(prix)} : le client verse {francs(premier)}
              {prix > premier && lire(n.maxPayments) > 1 ? `, puis ${francs(prix - premier)} en ${lire(n.maxPayments) - 1} fois au plus` : ''}.
            </p>
          )}
          {titre === 'Les messages au client' && (
            <Rangee titre="Rappels avant la date limite" aide="En jours, séparés par des virgules. Vide : aucun rappel.">
              <div className="commission">
                <label>
                  <span className="vh">Rappels avant la date limite</span>
                  <input type="text" value={rappels} onChange={(e) => setRappels(e.target.value)} />
                </label>
                <span>jours avant</span>
              </div>
            </Rangee>
          )}
        </Groupe>
      ))}
      <Groupe titre="Les remboursements" note="Ce que le client récupère, selon la raison.">
        <Rangee titre="Frais du prestataire" aide="Ce que FineoPay prend sur chaque versement. Ils sont comptés à qui vous choisissez, juste en dessous.">
          <Case nom="Frais du prestataire" valeur={n.feePercent} unite="%" change={(t) => setN({ ...n, feePercent: t })} />
        </Rangee>
        {lire(n.feePercent) === 0 && <p className="avis">Les frais sont à 0 % : rien ne sera retenu. Écrivez ici le taux exact de FineoPay.</p>}
        {RENDUS.map(([c, nom, aide]) => (
          <Rangee key={c} titre={nom} aide={aide}>
            <Case nom={`${nom} : part rendue`} valeur={rendus[c].percent} unite="% rendus" change={(t) => setRendus({ ...rendus, [c]: { ...rendus[c], percent: t } })} />
            <label>
              Qui paie les frais ?
              <select value={rendus[c].fees} onChange={(e) => setRendus({ ...rendus, [c]: { ...rendus[c], fees: e.target.value as Payeur } })}>
                {PAYEURS.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </Rangee>
        ))}
        <p className="aide">Sous 100 %, la part non rendue reste à 8Tickets.</p>
      </Groupe>
      <div className="valider">
        <button className="btn or" disabled={busy || !valide}>
          {busy ? 'Un instant…' : 'Enregistrer les règles'}
        </button>
        <p className={error || !valide ? 'erreur' : 'aide'} role="status">
          {error || (!valide ? 'Une case est vide ou n’est pas un nombre.' : fait ? 'Enregistré.' : 'Les clients qui ont déjà commencé gardent les règles qu’ils ont acceptées.')}
        </p>
      </div>
    </form>
  );
}
