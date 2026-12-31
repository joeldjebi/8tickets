'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import './confort.css';
import { send } from './client';
import { francs, hour, METHODS, petiteDate, plural } from './format';
import { Bascule } from './ReglesRevente';
import type { Accord, Argent, AssuranceEvenement, Assurances, Compagnie, ReglesAssurance as Regles } from './types-assurances';
import { Chiffre, Groupe, Rangee } from './ui';

export const ecrire = (n: number) => String(n).replace('.', ',');
/** Une case vide ou qui n'est pas un nombre donne `NaN`. */
export const lire = (t: string) => (t.trim() ? Number(t.replace(/\s/g, '').replace(',', '.')) : NaN);

/** Une petite case chiffrée avec son unité. */
export const Nombre = ({ nom, unite, valeur, change }: { nom: string; unite: string; valeur: string; change: (v: string) => void }) => (
  <div className="commission">
    <label>
      <span className="vh">{nom}</span>
      <input type="text" inputMode="decimal" value={valeur} aria-invalid={Number.isNaN(lire(valeur))} onChange={(e) => change(e.target.value)} />
    </label>
    <span>{unite}</span>
  </div>
);
export const Enregistrer = ({ busy, valide, texte, message, erreur }: { busy: boolean; valide: boolean; texte: string; message: string; erreur: string }) => (
  <div className="valider">
    <button className="btn or" disabled={busy || !valide}>
      {busy ? 'Un instant…' : texte}
    </button>
    <p className={erreur || !valide ? 'erreur' : 'aide'} role="status">
      {erreur || (valide ? message : 'Une case est vide ou n’est pas un nombre.')}
    </p>
  </div>
);

/** « Paramètres », puis « Assurance des billets ». */
export function ReglesAssurance({ regles, compagnies }: { regles: Regles; compagnies: number }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [on, setOn] = useState(regles.on);
  const [heures, setHeures] = useState(String(regles.answerHours));
  const [jours, setJours] = useState(String(regles.keepDays));
  const [fait, setFait] = useState(false);
  const valide = [heures, jours].every((n) => !Number.isNaN(lire(n)));
  return (
    <form
      className="regles-tranches"
      onChange={() => setFait(false)}
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await send('/admin/insurance/rules', 'PUT', { on, answerHours: lire(heures), keepDays: lire(jours) });
          setFait(true);
          router.refresh();
        });
      }}
    >
      <Groupe titre="Activation" note="Pour tout 8Tickets. Chaque assurance et chaque événement a ensuite son propre bouton.">
        <Rangee titre="Assurance des billets" aide={on ? 'Proposée au moment de payer. Le client choisit, la case n’est jamais cochée d’avance.' : 'Coupée partout : aucune assurance n’est proposée. Les billets déjà assurés le restent.'}>
          <Bascule nom="Activer l’assurance" oui="Activée" non="Désactivée" valeur={on} change={setOn} />
        </Rangee>
        {on && !compagnies && <p className="avis">Aucune assurance n’a encore d’offre : rien ne sera proposé aux clients. Créez-en une dans « Assurances ».</p>}
      </Groupe>
      <Groupe titre="Les délais" note="Ils valent pour toutes les assurances.">
        <Rangee titre="Temps pour répondre" aide="Après, la demande est marquée en retard et reste à traiter.">
          <Nombre nom="Temps pour répondre" unite="heures" valeur={heures} change={setHeures} />
        </Rangee>
        <Rangee titre="Effacer les justificatifs" aide="Un certificat médical ne se garde pas. Il est effacé tout seul après la réponse.">
          <Nombre nom="Effacer les justificatifs" unite="jours après" valeur={jours} change={setJours} />
        </Rangee>
      </Groupe>
      <Enregistrer busy={busy} valide={valide} texte="Enregistrer les règles" message={fait ? 'Enregistré.' : ''} erreur={error} />
    </form>
  );
}

type Taux = 'commissionPercent' | 'maxPercent' | 'resalePercent' | 'organizerPercent';
const TAUX: [Taux, string, string, number][] = [
  ['commissionPercent', 'Votre commission', 'Sur ce que le client paie pour s’assurer', 20],
  ['maxPercent', 'Taux maximum', 'Elle ne peut pas demander plus au client', 10],
  ['resalePercent', 'Votre part sur la remise en vente', 'Quand un billet remboursé est revendu', 5],
  ['organizerPercent', 'Part de l’organisateur', 'Sur la même remise en vente', 3],
];

/** Créer une assurance, ou changer l'accord passé avec elle. */
export function AccordAssurance({ a }: { a?: Accord & { joined: boolean } }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [n, setN] = useState(() => Object.fromEntries(TAUX.map(([k, , , usuel]) => [k, ecrire(a?.[k] ?? usuel)])) as Record<Taux, string>);
  const [fait, setFait] = useState('');
  const valide = TAUX.every(([k]) => !Number.isNaN(lire(n[k])));
  return (
    <form
      className="regles-tranches empile"
      onChange={() => setFait('')}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const corps = { name: f.get('name'), email: f.get('email'), ...Object.fromEntries(TAUX.map(([k]) => [k, lire(n[k])])) };
        void run(async () => {
          if (a) {
            const d = await send<Assurances>(`/admin/insurers/${a.id}`, 'PUT', corps);
            setFait(d.sent === null ? 'Enregistré.' : d.sent ? 'Enregistré. Un nouveau lien est parti à cette adresse.' : 'Enregistré, mais l’e-mail n’est pas parti.');
            router.refresh();
          } else {
            const d = await send<Assurances>('/admin/insurers', 'POST', corps);
            router.push(`/admin/assurances/${d.list[d.list.length - 1].id}?envoi=${d.sent ? 'ok' : 'non'}`);
          }
        });
      }}
    >
      <Groupe titre="L’assurance" note="">
        <Rangee titre="Nom de la compagnie" aide="Montré au client au moment de payer">
          <input name="name" aria-label="Nom de la compagnie" required minLength={2} maxLength={60} defaultValue={a?.name} />
        </Rangee>
        <Rangee titre="E-mail" aide={a?.joined ? 'Pour la joindre. Ses connexions ne changent pas.' : 'Pour recevoir ses accès'}>
          <input name="email" type="email" aria-label="E-mail" required maxLength={200} defaultValue={a?.email} />
        </Rangee>
      </Groupe>
      <Groupe titre="Votre accord avec elle" note="">
        {TAUX.map(([k, nom, aide]) => (
          <Rangee key={k} titre={nom} aide={aide}>
            <Nombre nom={nom} unite="%" valeur={n[k]} change={(v) => setN({ ...n, [k]: v })} />
          </Rangee>
        ))}
      </Groupe>
      <Enregistrer busy={busy} valide={valide} texte={a ? 'Enregistrer l’accord' : 'Créer et envoyer les accès'} message={fait || (a ? 'Un changement vaut pour les prochains achats.' : '')} erreur={error} />
    </form>
  );
}

/** Où en est la compagnie : son accès, et son interrupteur. */
export function EtatAssurance({ c, envoi }: { c: Compagnie; envoi?: string }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [fait, setFait] = useState(envoi === 'ok' ? `Accès envoyés à ${c.email}. Le lien est valable 48 heures.` : envoi === 'non' ? 'L’e-mail n’est pas parti. Touchez « Renvoyer les accès ».' : '');
  return (
    <section className="carte bloc">
      <h2>En ce moment</h2>
      <Rangee
        titre="Vente de ses assurances"
        aide={
          c.paused
            ? 'Arrêtée : elle n’est plus proposée. Elle répond encore aux demandes des billets déjà assurés.'
            : c.offerAt
              ? `Proposée à ${ecrire(c.ratePercent)} % du billet, à partir de ${francs(c.minPriceXof)}.`
              : 'Elle n’a pas encore enregistré son offre : rien n’est proposé.'
        }
        erreur={error}
      >
        <Bascule
          nom="Vente de ses assurances"
          oui="Activée"
          non="Désactivée"
          valeur={!c.paused}
          busy={busy}
          change={(on) =>
            void run(async () => {
              await send(`/admin/insurers/${c.id}/on`, 'PUT', { on });
              router.refresh();
            })
          }
        />
      </Rangee>
      {!c.joined && (
        <Rangee titre="Ses accès" aide={fait || (c.linkUntil ? `Lien envoyé, pas encore utilisé. Valable jusqu’au ${petiteDate(c.linkUntil)} à ${hour(c.linkUntil)}.` : 'Le lien n’est plus valable. Envoyez-en un autre.')}>
          <button
            type="button"
            className="btn cl"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const d = await send<Assurances>(`/admin/insurers/${c.id}/send`);
                setFait(d.sent ? `Accès envoyés à ${c.email}. Le lien est valable 48 heures.` : 'L’e-mail n’est pas parti. Réessayez dans un instant.');
                router.refresh();
              })
            }
          >
            Renvoyer les accès
          </button>
        </Rangee>
      )}
    </section>
  );
}

const MOYENS: [string, string][] = [...Object.entries(METHODS).filter(([k]) => k !== 'card'), ['virement', 'Virement bancaire'], ['cheque', 'Chèque'], ['especes', 'Espèces']];
const jour = () => new Date().toISOString().slice(0, 10);

/** Noter une somme envoyée à la compagnie, ou reçue d'elle. Le site ne déplace pas l'argent. */
export function MouvementAssurance({ argent: { id, accounts: c } }: { argent: Argent }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const manque = Math.max(0, c.dueXof - c.keptXof);
  const libre = Math.max(0, c.keptXof - c.dueXof);
  const [kind, setKind] = useState<'payout' | 'deposit'>(manque ? 'deposit' : 'payout');
  const [fait, setFait] = useState('');
  return (
    <section className="carte bloc">
      <h2>Noter un versement</h2>
      <p className="aide">{kind === 'payout' ? 'Envoyez d’abord l’argent, puis notez-le ici.' : 'Notez ici l’argent que l’assurance vous a envoyé.'}</p>
      <form
        className="versement"
        key={`${kind}${manque}${libre}`}
        onSubmit={(x) => {
          x.preventDefault();
          const f = new FormData(x.currentTarget);
          const v = (k: string) => String(f.get(k) ?? '').trim();
          const amountXof = Number(v('montant').replace(/\s/g, ''));
          setFait('');
          void run(async () => {
            await send(`/admin/insurers/${id}/money`, 'POST', { kind, amountXof, method: v('moyen'), paidOn: v('date'), ...(v('reference') && { reference: v('reference') }) });
            setFait(`Noté : ${francs(amountXof)}.`);
            router.refresh();
          });
        }}
      >
        <label className="tout">
          Sens
          <select value={kind} disabled={busy} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="payout">Versé à l’assurance, {francs(libre)} au plus</option>
            <option value="deposit">Reçu de l’assurance{manque ? `, il manque ${francs(manque)}` : ''}</option>
          </select>
        </label>
        <label>
          Montant, en francs
          <input name="montant" inputMode="numeric" pattern="[\d\s]+" required defaultValue={(kind === 'payout' ? libre : manque) || ''} disabled={busy} />
        </label>
        <label>
          Moyen
          <select name="moyen" defaultValue="virement" disabled={busy}>
            {MOYENS.map(([k, nom]) => (
              <option key={k} value={k}>
                {nom}
              </option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input name="date" type="date" required defaultValue={jour()} max={jour()} disabled={busy} />
        </label>
        <label>
          Référence
          <input name="reference" maxLength={80} placeholder="Facultatif" disabled={busy} />
        </label>
        <div className="gestes tout">
          <button className="btn or" disabled={busy || (kind === 'payout' && !libre)}>
            Enregistrer
          </button>
        </div>
      </form>
      <p className="aide" role="status">
        {fait || (kind === 'payout' && !libre ? 'Rien à lui verser pour le moment : l’argent gardé sert d’abord aux clients.' : '')}
      </p>
      <p className="erreur" role="alert">
        {error}
      </p>
    </section>
  );
}

export function AnnulerMouvement({ id, mouvement, montant }: { id: string; mouvement: string; montant: number }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [sur, setSur] = useState(false);
  return (
    <>
      <span className="gestes fin">
        {sur && (
          <button type="button" className="btn or" disabled={busy} onClick={() => void run(async () => (await send(`/admin/insurers/${id}/money/${mouvement}/cancel`), router.refresh()))}>
            Oui, annuler
          </button>
        )}
        <button type="button" className={sur ? 'btn cl' : 'plus'} aria-label={sur ? undefined : `Annuler ${francs(montant)}`} onClick={() => setSur(!sur)}>
          {sur ? 'Garder' : 'Annuler'}
        </button>
      </span>
      {error && (
        <small className="erreur" role="alert">
          {error}
        </small>
      )}
    </>
  );
}

/** L'interrupteur d'un événement, au super admin seulement. */
export function AssuranceDe({ id, donnees: d }: { id: string; donnees: AssuranceEvenement }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <>
      <Groupe titre="Assurance" note="L’organisateur ne peut pas changer ce réglage. Son argent ne change pas.">
        <Rangee
          titre="Proposer l’assurance"
          aide={
            !d.general
              ? 'L’assurance est désactivée pour tout 8Tickets. Activez-la d’abord dans « Paramètres », puis « Assurance des billets ».'
              : d.on
                ? 'Le client peut assurer son billet au moment de payer, si une assurance couvre cet événement.'
                : 'Elle n’est pas proposée ici. Les billets déjà assurés le restent.'
          }
          erreur={error}
        >
          <Bascule
            nom="Proposer l’assurance"
            oui="Activée"
            non="Désactivée"
            valeur={d.on}
            busy={busy}
            change={(on) =>
              void run(async () => {
                await send(`/admin/events/${id}/insurance`, 'PUT', { on });
                router.refresh();
              })
            }
          />
        </Rangee>
      </Groupe>
      <div className="chiffres deux">
        <Chiffre nom="Billets assurés" valeur={String(d.sold)} />
        <Chiffre nom="Demandes de remboursement" valeur={String(d.asked)} note={d.asked ? plural(d.asked, 'client a demandé', 'clients ont demandé') : 'Aucune pour le moment'} />
      </div>
    </>
  );
}
