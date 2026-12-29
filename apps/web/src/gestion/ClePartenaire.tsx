'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAction } from './action';
import { send } from './client';
import { Affiche } from './decor';
import { hour, shortDay } from './format';
import { Copier } from './Partenaires';

export interface LienCle {
  name: string;
  contact: string;
  until: string;
}

/** Page du lien reçu par e-mail : la clé ne vient qu'après un clic. */
export function ClePartenaire({ token, lien }: { token: string; lien: LienCle | null }) {
  const [cle, setCle] = useState('');
  const { busy, error, run } = useAction();
  return (
    <main className="porte">
      <Affiche />
      {lien ? (
        <form
          method="post"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => setCle((await send<{ key: string }>(`/partner-links/${encodeURIComponent(token)}`)).key));
          }}
        >
          <h1>La clé de {lien.name}</h1>
          <p>
            Avec elle, votre application peut scanner les billets 8Tickets. Cette page s’ouvre jusqu’au {shortDay(lien.until)} à {hour(lien.until)}.
          </p>
          {cle ? (
            <>
              <code className="cle adresse">{cle}</code>
              <p>Rangez-la dans les réglages secrets de votre serveur. Ne l’envoyez pas dans une discussion.</p>
              <Copier texte={cle} />
              <Link className="btn cl" href="/partenaires">
                Lire la documentation
              </Link>
            </>
          ) : (
            <button className="btn or" disabled={busy}>
              Afficher la clé
            </button>
          )}
          <p className="erreur" role="alert">
            {error}
          </p>
        </form>
      ) : (
        <form>
          <h1>Lien expiré</h1>
          <p>Ce lien n’est plus valable. Demandez à 8Tickets de vous renvoyer l’e-mail.</p>
          <Link className="btn" href="/partenaires">
            Lire la documentation
          </Link>
        </form>
      )}
    </main>
  );
}
