'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import { send } from './client';
import { petiteDate } from './format';
import type { Niveau, Plateforme, Version, Versions } from './types-app';
import { Groupe, Rangee } from './ui';

const TELEPHONES: Record<Plateforme, string> = { ios: 'iPhone', android: 'Android' };
const NIVEAUX: Record<Niveau, [nom: string, etat: string]> = { minor: ['Mineure', ''], medium: ['Moyenne', 'submitted'], major: ['Majeure', 'rejected'] };
const NUMERO = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
/** « 1.0.10 » vient après « 1.0.9 ». */
const plusRecente = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0;
};

/** Ce que le client verra, avec les délais choisis. */
const effet = (n: Niveau, r: Versions['rules']) =>
  n === 'major' ? 'Obligatoire : l’agenda est bloqué jusqu’à la mise à jour. « Mes billets » reste ouvert.' : `Un message s’affiche au plus une fois toutes les ${n === 'medium' ? r.mediumHours : r.minorHours} h. Le client peut le fermer.`;

function Textes({ niveau, notes, notesEn, rules, change }: { niveau: Niveau; notes: string; notesEn: string; rules: Versions['rules']; change: (t: { level?: Niveau; notes?: string; notesEn?: string }) => void }) {
  return (
    <>
      <Rangee titre="Importance" aide={effet(niveau, rules)}>
        <label>
          <span className="vh">Importance</span>
          <select value={niveau} onChange={(e) => change({ level: e.target.value as Niveau })}>
            {Object.entries(NIVEAUX).map(([v, [t]]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </Rangee>
      <Rangee titre="Ce qui change" aide="Une ou deux phrases simples. Le client les lit dans l’app.">
        <label>
          <span className="vh">Ce qui change</span>
          <textarea value={notes} required minLength={3} maxLength={300} rows={3} placeholder="Le paiement est plus rapide, et un problème d’affichage est corrigé." onChange={(e) => change({ notes: e.target.value })} />
        </label>
        <label>
          En anglais, facultatif
          <textarea value={notesEn} maxLength={300} rows={2} onChange={(e) => change({ notesEn: e.target.value })} />
        </label>
      </Rangee>
    </>
  );
}

const VIDE = { platform: 'ios' as Plateforme | 'deux', version: '', level: 'minor' as Niveau, notes: '', notesEn: '', inStore: false };

/** Prévient les téléphones qu'une nouvelle version les attend dans le magasin. */
export function VersionsApp({ rules, stores, list }: Versions) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [v, setV] = useState(VIDE);
  const [ouverte, setOuverte] = useState<Version | null>(null);
  const [fait, setFait] = useState('');
  const change = (x: Partial<typeof VIDE>) => {
    setFait('');
    setV((a) => ({ ...a, ...x }));
  };
  const cibles: Plateforme[] = v.platform === 'deux' ? ['ios', 'android'] : [v.platform];
  const depassee = NUMERO.test(v.version) && list.some((r) => r.active && cibles.includes(r.platform) && plusRecente(r.version, v.version));

  const annoncer = () =>
    run(async () => {
      if (v.level === 'major' && !confirm(`Bloquer l’agenda pour tous ceux qui n’ont pas la version ${v.version} ? Vérifiez d’abord qu’elle est bien dans le magasin.`)) return;
      const { version, level, notes, notesEn, inStore } = v;
      for (const platform of cibles) {
        // Déjà faite au tour d'avant, si l'autre téléphone avait échoué.
        if (v.platform === 'deux' && list.some((r) => r.platform === platform && r.version === v.version)) continue;
        await send('/admin/app/releases', 'POST', { platform, version, level, notes, notesEn, inStore });
        router.refresh();
      }
      setV(VIDE);
      setFait('Annoncée. Les clients la verront à leur prochaine ouverture de l’app.');
    });
  const enregistrer = (r: Version) =>
    run(async () => {
      await send(`/admin/app/releases/${r.id}`, 'PUT', { level: r.level, notes: r.notes, notesEn: r.notesEn ?? '', active: r.active });
      setOuverte(null);
      router.refresh();
    });

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void annoncer();
        }}
      >
        <Groupe titre="Annoncer une version" note="Seuls les téléphones qui ont une version plus ancienne voient le message.">
          <Rangee titre="Téléphones" aide="Apple et Google ne publient pas toujours le même jour. Annoncez chacun quand sa version est en ligne.">
            <label>
              <span className="vh">Téléphones</span>
              <select value={v.platform} onChange={(e) => change({ platform: e.target.value as typeof v.platform, inStore: false })}>
                <option value="ios">iPhone</option>
                <option value="android">Android</option>
                <option value="deux">Les deux</option>
              </select>
            </label>
          </Rangee>
          <Rangee titre="Numéro de version" aide="Le même que dans le magasin, avec trois nombres.">
            <label>
              <span className="vh">Numéro de version</span>
              <input value={v.version} required pattern="\d{1,4}\.\d{1,4}\.\d{1,4}" title="Trois nombres, comme 1.0.1" placeholder="1.0.1" inputMode="decimal" onChange={(e) => change({ version: e.target.value.trim(), inStore: false })} />
            </label>
            {depassee && <p className="avis">Une version plus récente est déjà annoncée.</p>}
          </Rangee>
          <Textes niveau={v.level} notes={v.notes} notesEn={v.notesEn} rules={rules} change={change} />
          <Rangee
            titre="Disponible au public"
            aide={
              <>
                Ouvrez{' '}
                {cibles.map((p, i) => (
                  <span key={p}>
                    {i > 0 && ' et '}
                    <a href={stores[p]} target="_blank" rel="noreferrer">
                      {p === 'ios' ? 'l’App Store' : 'le Play Store'}
                    </a>
                  </span>
                ))}{' '}
                pour vérifier. Sinon, vos clients verraient un message sans pouvoir installer.
              </>
            }
          >
            <label className="bascule">
              <input type="checkbox" checked={v.inStore} onChange={(e) => change({ inStore: e.target.checked })} />
              <span>J’ai vérifié</span>
            </label>
          </Rangee>
          <button className="btn or" disabled={busy || !v.inStore || !NUMERO.test(v.version) || v.notes.trim().length < 3}>
            {busy && !ouverte ? 'Un instant…' : 'Annoncer cette version'}
          </button>
          <p className={error ? 'erreur' : 'aide'} role="status">
            {(!ouverte && error) || fait}
          </p>
        </Groupe>
      </form>
      <section className="carte bloc">
        <h2>Versions annoncées</h2>
        {!list.length ? (
          <p className="rien">Aucune version annoncée pour le moment.</p>
        ) : (
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Version</th>
                  <th className="opt">Ce qui change</th>
                  <th className="opt">Annoncée le</th>
                  <th>Importance</th>
                  <th>
                    <span className="vh">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.version}</b>
                      <small>{TELEPHONES[r.platform]}</small>
                    </td>
                    <td className="opt extrait">
                      <small>{r.notes}</small>
                    </td>
                    <td className="opt date">{petiteDate(r.createdAt)}</td>
                    <td>
                      <span className={`etat ${r.active ? NIVEAUX[r.level][1] : ''}`}>{r.active ? NIVEAUX[r.level][0] : 'Arrêtée'}</span>
                    </td>
                    <td>
                      <button type="button" className="plus" disabled={busy} onClick={() => setOuverte({ ...r })}>
                        Modifier
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {ouverte && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void enregistrer(ouverte);
          }}
        >
          <Groupe titre={`Version ${ouverte.version}, ${TELEPHONES[ouverte.platform]}`} note="Le changement vaut dès la prochaine ouverture de l’app.">
            <Rangee titre="Message" aide={ouverte.active ? 'Les téléphones qui ont une version plus ancienne sont prévenus.' : 'Plus aucun téléphone n’est prévenu de cette version.'}>
              <label className="bascule">
                <input type="checkbox" role="switch" checked={ouverte.active} onChange={(e) => setOuverte({ ...ouverte, active: e.target.checked })} />
                <span>{ouverte.active ? 'Actif' : 'Arrêté'}</span>
              </label>
            </Rangee>
            <Textes niveau={ouverte.level} notes={ouverte.notes} notesEn={ouverte.notesEn ?? ''} rules={rules} change={(t) => setOuverte({ ...ouverte, ...t })} />
            <div className="gestes">
              <button className="btn or" disabled={busy}>
                {busy ? 'Un instant…' : 'Enregistrer'}
              </button>
              <button type="button" className="btn cl" disabled={busy} onClick={() => setOuverte(null)}>
                Fermer
              </button>
            </div>
            <p className="erreur" role="alert">
              {error}
            </p>
          </Groupe>
        </form>
      )}
      <p className="aide">
        La fréquence de ces messages se règle dans <Link href="/admin/parametres/versions">Paramètres</Link>.
      </p>
    </>
  );
}

const DELAIS: [keyof Versions['rules'], string, string][] = [
  ['minorHours', 'Mineure', 'Petite correction. Le message revient après ce délai.'],
  ['mediumHours', 'Moyenne', 'Correction utile. Le message revient plus souvent.'],
];
/** À quel rythme le message revient sur les téléphones pas à jour. */
export function DelaisVersions({ rules }: { rules: Versions['rules'] }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [n, setN] = useState({ minorHours: String(rules.minorHours), mediumHours: String(rules.mediumHours) });
  const nombre = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t) : 0);
  const valide = DELAIS.every(([k]) => nombre(n[k]) > 0);
  const change = DELAIS.some(([k]) => nombre(n[k]) !== rules[k]);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valide)
          void run(async () => {
            await send('/admin/app/rules', 'PUT', { minorHours: nombre(n.minorHours), mediumHours: nombre(n.mediumHours) });
            router.refresh();
          });
      }}
    >
      <Groupe titre="Fréquence des messages" note="Une version majeure s’affiche toujours, jusqu’à la mise à jour.">
        {DELAIS.map(([k, nom, aide]) => (
          <Rangee key={k} titre={nom} aide={aide}>
            <div className="commission">
              <span>Toutes les</span>
              <label>
                <span className="vh">{nom}, toutes les</span>
                <input type="text" inputMode="numeric" value={n[k]} aria-invalid={!nombre(n[k])} onChange={(e) => setN({ ...n, [k]: e.target.value })} />
              </label>
              <span>heures</span>
            </div>
          </Rangee>
        ))}
        <button className="btn or" disabled={busy || !valide || !change}>
          {busy ? 'Un instant…' : 'Enregistrer la fréquence'}
        </button>
        <p className="erreur" role="alert">
          {error}
        </p>
      </Groupe>
    </form>
  );
}
