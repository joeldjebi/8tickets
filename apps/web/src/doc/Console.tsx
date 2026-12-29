'use client';

import { useState } from 'react';
import type { Parametre } from './api';

export interface Saisie {
  corps: string;
  filtres: Record<string, string>;
}

export function Copier({ texte }: { texte: string }) {
  const [fait, setFait] = useState(false);
  return (
    <button
      type="button"
      className="copier"
      onClick={() =>
        void navigator.clipboard.writeText(texte).then(
          () => {
            setFait(true);
            setTimeout(() => setFait(false), 1500);
          },
          () => {},
        )
      }
    >
      <span role="status">{fait ? 'Copié' : 'Copier'}</span>
    </button>
  );
}

const lireJson = (t: string): unknown => {
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
};

/** Envoie une vraie demande à l'API. La clé ne quitte la page que vers notre serveur, et n'est gardée nulle part. */
export function Console({ verbe, chemin, params, saisie, setSaisie, cle, setCle }: { verbe: 'POST' | 'GET'; chemin: string; params?: Parametre[]; saisie: Saisie; setSaisie: (s: Saisie) => void; cle: string; setCle: (c: string) => void }) {
  const [envoi, setEnvoi] = useState(false);
  const [retour, setRetour] = useState<{ status: number; ms: number; texte: string } | null>(null);
  const [erreur, setErreur] = useState('');
  const corps = verbe === 'POST' ? lireJson(saisie.corps) : null;
  const faux = corps === undefined;
  const reel = !faux && verbe === 'POST' && (corps as { essai?: unknown } | null)?.essai !== true;

  async function envoyer() {
    setEnvoi(true);
    setErreur('');
    const debut = performance.now();
    try {
      const r = await fetch(`/api${chemin}`, {
        method: verbe,
        credentials: 'omit',
        headers: { Authorization: `Bearer ${cle.trim()}`, ...(verbe === 'POST' && { 'Content-Type': 'application/json' }) },
        body: verbe === 'POST' ? saisie.corps : undefined,
      });
      const texte = await r.text();
      const lu = lireJson(texte);
      setRetour({ status: r.status, ms: Math.round(performance.now() - debut), texte: lu === undefined ? texte : JSON.stringify(lu, null, 2) });
    } catch {
      // En-tête refusé (accent dans la clé) ou réseau coupé.
      setErreur('La demande n’est pas partie. Vérifiez la clé et votre connexion.');
    } finally {
      setEnvoi(false);
    }
  }
  return (
    <form
      className="noir console"
      onSubmit={(e) => {
        e.preventDefault();
        if (!faux) void envoyer();
      }}
    >
      <header>
        <span>Essayer</span>
      </header>
      <div className="saisie">
        <label>
          <span>Clé</span>
          <input type="password" value={cle} onChange={(e) => setCle(e.target.value)} placeholder="8t_…" autoComplete="off" spellCheck={false} required />
        </label>
        {params?.map((p) => (
          <label key={p.name}>
            <span>{p.name}</span>
            {p.schema.enum ? (
              <select value={saisie.filtres[p.name] ?? ''} onChange={(e) => setSaisie({ ...saisie, filtres: { ...saisie.filtres, [p.name]: e.target.value } })}>
                <option value="">tout</option>
                {p.schema.enum.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            ) : (
              <input type="text" value={saisie.filtres[p.name] ?? ''} placeholder={p.example ?? String(p.schema.default ?? '')} spellCheck={false} autoComplete="off" onChange={(e) => setSaisie({ ...saisie, filtres: { ...saisie.filtres, [p.name]: e.target.value } })} />
            )}
          </label>
        ))}
        {verbe === 'POST' && (
          <label className="corps">
            <span>Contenu</span>
            <textarea value={saisie.corps} rows={saisie.corps.split('\n').length + 1} spellCheck={false} aria-invalid={faux} onChange={(e) => setSaisie({ ...saisie, corps: e.target.value })} />
          </label>
        )}
        <p role="status">{faux ? 'Ce JSON n’est pas valable : vérifiez les guillemets et les virgules.' : reel ? 'Attention : sans « essai », un vrai billet sera compté comme entré.' : erreur}</p>
        <button className="envoyer" disabled={envoi || faux}>
          {envoi ? 'Envoi…' : 'Envoyer la demande'}
        </button>
      </div>
      {retour && (
        <div className="retour" aria-live="polite">
          <p>
            <b className={retour.status < 300 ? 'bon' : 'mauvais'}>{retour.status}</b> en {retour.ms} ms
            <Copier texte={retour.texte} />
          </p>
          <pre tabIndex={0}>{retour.texte}</pre>
        </div>
      )}
    </form>
  );
}
