'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CONTACT } from '@/textes/societe';
import { API, type Operation, RAISONS, type Reponse, type Schema } from './api';
import { Console, Copier, type Saisie } from './Console';
import { exemples } from './exemples';

type Verbe = 'POST' | 'GET';
const POINTS: { cle: string; verbe: Verbe; chemin: string; op: Operation }[] = [
  { cle: 'scanner', verbe: 'POST', chemin: '/partenaires/scan', op: API.paths['/partenaires/scan'].post },
  { cle: 'historique', verbe: 'GET', chemin: '/partenaires/scans', op: API.paths['/partenaires/scans'].get },
];
const BASE = API.servers[0].url;
const SCHEMAS = API.components.schemas;
const nomDe = (ref: string) => ref.split('/').pop()!;
const suivre = (s: Schema): Schema => (s.$ref ? SCHEMAS[nomDe(s.$ref)] : s);
const typeDe = (brut: Schema): string => {
  const s = suivre(brut);
  if (s.type === 'array' && s.items) return `liste de ${s.items.$ref ? nomDe(s.items.$ref) : typeDe(s.items)}`;
  const t = Array.isArray(s.type) ? (s.type.length > 4 ? 'JSON libre' : s.type.filter((x) => x !== 'null').join(' ou ')) + (s.type.length <= 4 && s.type.includes('null') ? ' ou null' : '') : (s.type ?? '');
  return `${t}${s.format ? `<${s.format}>` : ''}`;
};

/** Un champ et, s'il en contient d'autres, son détail à déplier. */
function Champ({ nom, schema, requis, ouvert = false }: { nom: string; schema: Schema; requis?: boolean; ouvert?: boolean }) {
  const s = suivre(schema);
  const dedans = s.type === 'array' && s.items ? suivre(s.items) : s;
  const limites = [
    s.minLength !== undefined && `${s.minLength} signe au moins`,
    s.maxLength !== undefined && `${s.maxLength} signes au plus`,
    s.minimum !== undefined && `minimum ${s.minimum}`,
    s.maximum !== undefined && `maximum ${s.maximum}`,
    s.default !== undefined && `par défaut : ${String(s.default)}`,
  ].filter(Boolean);
  return (
    <li className="champ">
      <p className="nom">
        <b>{nom}</b> <span>{typeDe(schema)}</span>
        {requis && <em>obligatoire</em>}
      </p>
      {(schema.description ?? s.description) && <p>{schema.description ?? s.description}</p>}
      {s.enum && (
        <p className="valeurs">
          Valeurs possibles : {s.enum.map((v) => <code key={v}>{v}</code>)}
        </p>
      )}
      {limites.length > 0 && <p className="limites">{limites.join(', ')}</p>}
      {s.example !== undefined && (
        <p className="valeurs">
          Exemple : <code>{typeof s.example === 'string' ? s.example : JSON.stringify(s.example)}</code>
        </p>
      )}
      {dedans.properties && (
        <details open={ouvert}>
          <summary>Voir les champs</summary>
          <Champs schema={dedans} />
        </details>
      )}
    </li>
  );
}
const Champs = ({ schema }: { schema: Schema }) => {
  const s = suivre(schema);
  return (
    <ul className="champs">
      {Object.entries(s.properties ?? {}).map(([nom, x]) => (
        <Champ key={nom} nom={nom} schema={x} requis={s.required?.includes(nom)} />
      ))}
    </ul>
  );
};

const Securite = () => (
  <details className="boite" open>
    <summary>Clé d’accès (Bearer Token)</summary>
    <p>Envoyez votre clé dans l’en-tête « Authorization » de chaque appel. Vous l’avez reçue par e-mail, elle commence par 8t_.</p>
    <pre tabIndex={0}>Authorization: Bearer VOTRE_CLE</pre>
    <p>Elle remplace un mot de passe : gardez-la dans les réglages secrets de votre serveur, jamais dans une page web. Si elle a pu être vue, prévenez-nous, nous la changeons tout de suite.</p>
  </details>
);

function Reponses({ reponses }: { reponses: Record<string, Reponse> }) {
  const codes = Object.keys(reponses);
  const [code, setCode] = useState(codes[0]);
  const r = reponses[code];
  return (
    <section>
      <div className="entete">
        <h2>Réponses</h2>
        <div className="codes" role="group" aria-label="Statut de la réponse">
          {codes.map((c) => (
            <button key={c} type="button" aria-pressed={c === code} className={c < '300' ? 'bon' : ''} onClick={() => setCode(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <p>{r.description}</p>
      <h3>
        Contenu <small>application/json</small>
      </h3>
      <Champs schema={r.content['application/json'].schema} />
    </section>
  );
}

/** Exemple de la demande, dans la langue de programmation choisie. La clé tapée dans la console n'y apparaît jamais. */
function Demande({ verbe, url, corps }: { verbe: Verbe; url: string; corps?: string }) {
  const [langue, setLangue] = useState(0);
  const liste = exemples(verbe, url, corps);
  const [, code] = liste[langue];
  return (
    <section className="noir">
      <header>
        <label>
          Exemple :{' '}
          <select value={langue} onChange={(e) => setLangue(Number(e.target.value))}>
            {liste.map(([nom], i) => (
              <option key={nom} value={i}>
                {nom}
              </option>
            ))}
          </select>
        </label>
        <Copier texte={code} />
      </header>
      <pre tabIndex={0}>{code}</pre>
    </section>
  );
}

function Exemple({ reponse }: { reponse: Reponse }) {
  const liste = Object.values(reponse.content['application/json'].examples);
  const [i, setI] = useState(0);
  const texte = JSON.stringify(liste[i].value, null, 2);
  return (
    <section className="noir">
      <header>
        {liste.length > 1 ? (
          <label>
            Réponse :{' '}
            <select value={i} onChange={(e) => setI(Number(e.target.value))}>
              {liste.map((x, n) => (
                <option key={x.summary} value={n}>
                  {x.summary}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span>Exemple de réponse</span>
        )}
        <Copier texte={texte} />
      </header>
      <pre tabIndex={0}>{texte}</pre>
    </section>
  );
}

function Point({ point: { verbe, chemin, op }, cle, setCle }: { point: (typeof POINTS)[number]; cle: string; setCle: (c: string) => void }) {
  const corps = op.requestBody?.content['application/json'];
  const [saisie, setSaisie] = useState<Saisie>({ corps: corps ? JSON.stringify(corps.example, null, 2) : '', filtres: {} });
  const filtres = new URLSearchParams(Object.entries(saisie.filtres).filter(([, v]) => v.trim())).toString();
  const suite = `${chemin}${filtres ? `?${filtres}` : ''}`;
  return (
    <>
      <h1>{op.summary}</h1>
      <p className="adresse">
        <b className={`verbe ${verbe}`}>{verbe}</b>
        <code>
          <span>{BASE}</span>
          {chemin}
        </code>
        <Copier texte={`${BASE}${chemin}`} />
      </p>
      <div className="deux">
        <div className="texte">
          {op.description.split('\n\n').map((p) => (
            <p key={p}>{p}</p>
          ))}
          <h2>Demande</h2>
          <Securite />
          {op.parameters && (
            <>
              <h3>Filtres, dans l’adresse</h3>
              <ul className="champs">
                {op.parameters.map((p) => (
                  <Champ key={p.name} nom={p.name} schema={{ ...p.schema, description: p.description, example: p.example }} />
                ))}
              </ul>
            </>
          )}
          {corps && (
            <>
              <h3>
                Contenu <small>application/json</small>
              </h3>
              <Champs schema={corps.schema} />
              <h2>Quatre règles</h2>
              <ol>
                <li>
                  <b>Envoyez le code tout de suite.</b> Certains QR codes changent toutes les 15 secondes.
                </li>
                <li>
                  <b>Envoyez le texte exact.</b> Ne le coupez pas et ne le modifiez pas.
                </li>
                <li>
                  <b>N’ouvrez que si « entrer » vaut true.</b> En cas d’erreur ou de coupure, la personne attend.
                </li>
                <li>
                  <b>Ne gardez pas les réponses.</b> Un billet accepté une fois est refusé la fois suivante.
                </li>
              </ol>
              <Essais />
            </>
          )}
          <Reponses reponses={op.responses} />
        </div>
        <div className="cote">
          <Console verbe={verbe} chemin={suite} params={op.parameters} saisie={saisie} setSaisie={setSaisie} cle={cle} setCle={setCle} />
          <Demande verbe={verbe} url={`${BASE}${suite}`} corps={corps && saisie.corps} />
          <Exemple reponse={op.responses['200']} />
        </div>
      </div>
    </>
  );
}

const Essais = () => (
  <section>
    <h2>Essayer sans vrai billet</h2>
    <p>Ajoutez « essai » et utilisez un code de test. Rien n’est enregistré, et un vrai billet est toujours refusé.</p>
    <div className="tableau">
      <table>
        <thead>
          <tr>
            <th>Raison</th>
            <th>Ce que cela veut dire</th>
            <th>Code de test</th>
          </tr>
        </thead>
        <tbody>
          {RAISONS.map(([raison, sens, code]) => (
            <tr key={raison}>
              <td>
                <code>{raison}</code>
              </td>
              <td>{sens}</td>
              <td>
                <code>{code}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
);

const Presentation = () => (
  <div className="accueil">
    <div className="entete">
      <h1>{API.info.title}</h1>
      <a className="bouton" href="/partenaires/openapi.json" download>
        Exporter (OpenAPI)
      </a>
    </div>
    <p className="version">Version {API.info.version}</p>
    <p className="chapeau">{API.info.description}</p>
    <section className="noir base">
      <header>
        <span>Adresse de l’API</span>
        <Copier texte={BASE} />
      </header>
      <pre tabIndex={0}>{BASE}</pre>
    </section>
    <h2>Pour commencer</h2>
    <ol>
      <li>
        <b>Ouvrez l’e-mail de 8Tickets</b> et copiez votre clé.
      </li>
      <li>
        <b>Faites un essai</b> avec un code de test, dans <a href="#scanner">Scanner un billet</a>.
      </li>
      <li>
        <b>Branchez votre application</b>, puis retirez « essai » avant le jour J.
      </li>
      <li>
        <b>Relisez vos scans</b> dans l’<a href="#historique">historique</a>, avec les filtres et vos propres données.
      </li>
    </ol>
    <h2>Sécurité</h2>
    <Securite />
    <h2>Les points d’accès</h2>
    <ul className="points">
      {POINTS.map((p) => (
        <li key={p.cle}>
          <a href={`#${p.cle}`}>
            <b className={`verbe ${p.verbe}`}>{p.verbe}</b>
            <span>
              {p.op.summary}
              <small>{p.chemin}</small>
            </span>
          </a>
        </li>
      ))}
    </ul>
    <p>
      Une question ? Écrivez à <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
    </p>
  </div>
);

const VueSchema = ({ nom }: { nom: string }) => (
  <>
    <h1>{nom}</h1>
    <div className="deux">
      <div className="texte">
        <p>{SCHEMAS[nom].description}</p>
        <Champs schema={SCHEMAS[nom]} />
      </div>
    </div>
  </>
);

const ecouter = (f: () => void) => {
  addEventListener('hashchange', f);
  return () => removeEventListener('hashchange', f);
};

/** Une seule page, une vue par ancre : l'adresse se partage et le bouton retour marche. */
export function Documentation() {
  const vue = useSyncExternalStore(
    ecouter,
    () => decodeURIComponent(location.hash.slice(1)),
    () => '',
  );
  const [menu, setMenu] = useState(false);
  // Gardée le temps de la page seulement, pour passer d'un point d'accès à l'autre.
  const [cle, setCle] = useState('');
  const haut = useRef<HTMLElement>(null);
  const premier = useRef(true);
  useEffect(() => {
    if (!premier.current) {
      scrollTo(0, 0);
      haut.current?.focus({ preventScroll: true });
    }
    premier.current = false;
  }, [vue]);

  const point = POINTS.find((p) => p.cle === vue);
  const schema = vue.startsWith('schema-') && vue.slice(7) in SCHEMAS ? vue.slice(7) : null;
  const lien = (ancre: string, contenu: React.ReactNode, actif = vue === ancre) => (
    <a href={`#${ancre}`} aria-current={actif ? 'page' : undefined} onClick={() => setMenu(false)}>
      {contenu}
    </a>
  );
  return (
    <div className="doc">
      <aside className={menu ? 'ouvert' : ''}>
        <div className="marque">
          <a href="https://8tickets.com" aria-label="8Tickets, accueil">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/marque.png" alt="" width={38} height={38} />
          </a>
          <p>
            <b>8Tickets</b>
            <small>API partenaires</small>
          </p>
          <button type="button" aria-expanded={menu} aria-controls="menu" onClick={() => setMenu(!menu)}>
            Menu
          </button>
        </div>
        <nav id="menu" aria-label="Documentation">
          {lien('presentation', 'Présentation', !point && !schema)}
          <h2>Points d’accès</h2>
          {POINTS.map((p) => (
            <span key={p.cle}>
              {lien(
                p.cle,
                <>
                  {p.op.summary} <b className={p.verbe}>{p.verbe}</b>
                </>,
              )}
            </span>
          ))}
          <h2>Schémas</h2>
          {Object.keys(SCHEMAS).map((s) => (
            <span key={s}>{lien(`schema-${s}`, s)}</span>
          ))}
        </nav>
      </aside>
      <main ref={haut} tabIndex={-1}>
        {point ? <Point key={point.cle} point={point} cle={cle} setCle={setCle} /> : schema ? <VueSchema nom={schema} /> : <Presentation />}
      </main>
    </div>
  );
}
