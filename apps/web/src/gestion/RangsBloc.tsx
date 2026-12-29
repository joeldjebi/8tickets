import type { Plan } from '@/lib/api';
import { nombre } from './format';
import { placesParRang } from './PlanSalle';

/** Les rangs d'un bloc et leur catégorie : rang 1 en VIP, rang 2 en premium, le reste en grand public. */
export function RangsBloc({
  blocs,
  id,
  cats,
  tiers,
  onBloc,
  onRangs,
}: {
  blocs: Plan['rings'][number]['blocks'];
  id: string;
  /** Catégorie de chaque rang du bloc, -1 si le rang n'est pas en vente. */
  cats: number[];
  tiers: { name: string; color: string }[];
  onBloc: (id: string) => void;
  /** Du rang `de` au rang `a` compris. */
  onRangs: (de: number, a: number, category: number) => void;
}) {
  const b = blocs.find((x) => x.id === id)!;
  const places = placesParRang(b);
  const nom = (i: number) => tiers[i]?.name || `Catégorie ${i + 1}`;
  return (
    <section className="rangsbloc" aria-label="Catégorie de chaque rang">
      <div className="consigne">
        <label>
          <span className="vh">Bloc</span>
          <select value={id} onChange={(e) => onBloc(e.target.value)}>
            {blocs.map((x) => (
              <option key={x.id} value={x.id}>
                {x.rows ? `Bloc ${x.id}` : x.id}
              </option>
            ))}
          </select>
        </label>
        <p>Choisissez la catégorie de chaque rang. Le rang 1 est le plus proche de la scène.</p>
      </div>
      <ol>
        {places.map((n, j) => (
          <li key={j}>
            <span>
              <b>{b.rows ? `Rang ${j + 1}` : 'Debout'}</b>
              <small>{nombre(n)} places</small>
            </span>
            <label className="cat">
              <i style={{ background: tiers[cats[j]]?.color ?? '#CDBFC2' }} />
              <select aria-label={`Catégorie du rang ${j + 1}`} value={cats[j]} onChange={(e) => onRangs(j, j, Number(e.target.value))}>
                {tiers.map((_, i) => (
                  <option key={i} value={i}>
                    {nom(i)}
                  </option>
                ))}
                <option value={-1}>Pas en vente</option>
              </select>
            </label>
            {j < places.length - 1 && cats.slice(j + 1).some((c) => c !== cats[j]) && (
              <button type="button" className="plus" onClick={() => onRangs(j + 1, places.length - 1, cats[j])}>
                Pareil pour la suite
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
