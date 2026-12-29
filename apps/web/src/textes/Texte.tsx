import Link from 'next/link';
import { notFound } from 'next/navigation';
import { champ, COMPLET, MISE_A_JOUR, TEXTES_VISIBLES, type Champ } from './societe';

/** Une information de la société, ou ce qui manque, bien visible. */
export function Info({ c }: { c: Champ }) {
  const { valeur, manque } = champ(c);
  return valeur ? <>{valeur}</> : <mark>[{manque}, à compléter]</mark>;
}

/** Une ligne des mentions légales, absente si l'information est vide et facultative. */
export function Ligne({ nom, c }: { nom: string; c: Champ }) {
  const { valeur, facultatif } = champ(c);
  if (!valeur && facultatif) return null;
  return (
    <>
      <dt>{nom}</dt>
      <dd>
        <Info c={c} />
      </dd>
    </>
  );
}

/** `toujours` : page visible en ligne même sans l'identité de la société. */
export function Texte({ titre, toujours = false, children }: { titre: string; toujours?: boolean; children: React.ReactNode }) {
  if (!toujours && !TEXTES_VISIBLES) notFound();
  return (
    <main className="texte">
      <Link className="logo" href="/" aria-label="8Tickets, accueil">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="" width={800} height={175} />
      </Link>
      {!toujours && !COMPLET && <p className="brouillon">Il manque des informations. Cette page n’est pas encore visible en ligne.</p>}
      <h1>{titre}</h1>
      <p className="date">Mis à jour le {MISE_A_JOUR}</p>
      {children}
      <p className="retour">
        <Link href="/">Retour à l’accueil</Link>
        <Link href="/confidentialite">Confidentialité</Link>
        {TEXTES_VISIBLES && (
          <>
            <Link href="/conditions-de-vente">Conditions de vente</Link>
            <Link href="/mentions-legales">Mentions légales</Link>
          </>
        )}
      </p>
    </main>
  );
}
