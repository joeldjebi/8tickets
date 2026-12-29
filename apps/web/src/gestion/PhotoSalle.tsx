'use client';

import { useEffect, useRef, useState } from 'react';

/** Photo de repère, à côté du plan. Elle part avec « Enregistrer la salle ». */
export function PhotoSalle({ src, onChoose, onRemove, busy }: { src: string; onChoose: (f: File) => void; onRemove: () => void; busy: boolean }) {
  const [grande, setGrande] = useState(false);
  const [sur, setSur] = useState(false);
  const [casse, setCasse] = useState('');
  const [loupe, setLoupe] = useState<[number, number] | null>(null);
  const cadre = useRef<HTMLButtonElement>(null);
  const champ = useRef<HTMLInputElement>(null);
  // La loupe s'ouvre sur l'endroit touché.
  useEffect(() => {
    const c = cadre.current;
    if (c && loupe) c.scrollTo(loupe[0] * c.scrollWidth - c.clientWidth / 2, loupe[1] * c.scrollHeight - c.clientHeight / 2);
  }, [loupe, grande]);

  function choisir(f?: File) {
    if (!f || busy) return;
    setLoupe(null);
    onChoose(f);
  }
  const depot = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setSur(true);
    },
    onDragLeave: () => setSur(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setSur(false);
      choisir(e.dataTransfer.files[0]);
    },
  };
  return (
    <section className={`carte photosalle${grande && src ? ' grande' : ''}${sur ? ' sur' : ''}`} {...depot}>
      <div className="tete">
        <h2>Photo de la salle</h2>
        {src && (
          <button type="button" className="plus" aria-pressed={grande} onClick={() => setGrande(!grande)}>
            {grande ? 'Réduire' : 'Agrandir'}
          </button>
        )}
      </div>
      {src ? (
        <button
          type="button"
          ref={cadre}
          className={`vuephoto${loupe ? ' loupe' : ''}`}
          aria-label={loupe ? 'Voir toute la photo' : 'Zoomer sur la photo'}
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            // Au clavier, le clic n'a pas de position : on vise le milieu.
            setLoupe(loupe ? null : e.detail ? [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height] : [0.5, 0.5]);
          }}
        >
          {casse === src ? (
            <span>Photo illisible. Choisissez-en une autre.</span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="La salle" draggable={false} onError={() => setCasse(src)} />
          )}
        </button>
      ) : (
        <button type="button" className="videphoto" disabled={busy} onClick={() => champ.current!.click()}>
          Choisissez une photo ou glissez-la ici
        </button>
      )}
      <input
        ref={champ}
        type="file"
        hidden
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          choisir(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {src && (
        <div className="outilsphoto">
          <button type="button" className="plus" disabled={busy} onClick={() => champ.current!.click()}>
            Changer
          </button>
          <button type="button" className="plus" disabled={busy} onClick={onRemove}>
            Retirer
          </button>
        </div>
      )}
      <p className="aide">{src ? 'Touchez la photo pour zoomer. ' : 'Un repère pour placer les blocs. '}Elle n’apparaît pas sur le site.</p>
    </section>
  );
}
