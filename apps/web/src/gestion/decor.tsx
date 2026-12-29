/** Éléments animés repris du site : lettres qui montent et ondes (page de connexion). */

export function Lettres({ children }: { children: string }) {
  const mots = children.split(' ');
  const debut = mots.map((_, m) => mots.slice(0, m).join('').length);
  return (
    <>
      <span className="vh">{children}</span>
      <span aria-hidden="true">
        {mots.map((mot, m) => (
          <span key={m}>
            <span className="lg">
              {[...mot].map((c, i) => (
                <i key={i} style={{ '--n': Math.min(debut[m] + i, 24) } as React.CSSProperties}>
                  {c}
                </i>
              ))}
            </span>{' '}
          </span>
        ))}
      </span>
    </>
  );
}

export function Ondes() {
  return (
    <svg className="ondes" viewBox="-500 -500 1000 1000" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <circle
          key={i}
          r={190 + i * 38}
          strokeWidth={9 - i * 0.6}
          stroke={i % 2 ? '#F9A9B4' : '#fff'}
          strokeDasharray={`0 ${18 + i}`}
          style={{ '--t': `${46 + i * 7}s`, '--s': i % 2 ? 1 : -1, '--i': i } as React.CSSProperties}
        />
      ))}
    </svg>
  );
}

/** Moitié rouge des pages de connexion. */
export const Affiche = () => (
  <aside>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/nom.png" alt="8Tickets, le maestro de la billetterie" width={1400} height={362} />
    <Ondes />
    <p>
      <Lettres>Votre affiche en vedette</Lettres>
    </p>
  </aside>
);
