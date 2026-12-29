'use client';

import { useEffect, useRef, useState } from 'react';
import type { Plan } from '@/lib/api';
import { Hall } from '@/site/hall.js';
import { blocs } from './plan-libre';

const LUMIERES = ['#FF6B80', '#FFFFFF'];
const faire = Hall.make as unknown as (i: number, o: object) => ReturnType<typeof Hall.make>;
/** Affiche factice pour l'écran de la scène. */
function affiche() {
  const c = document.createElement('canvas');
  c.width = 400;
  c.height = 235;
  const x = c.getContext('2d')!;
  x.fillStyle = '#E31837';
  x.fillRect(0, 0, 400, 235);
  x.fillStyle = '#fff';
  x.textAlign = 'center';
  x.font = '800 54px "Bricolage Grotesque",Arial';
  x.fillText('Votre', 200, 108);
  x.fillText('spectacle', 200, 162);
  return c;
}

/** La salle comme le client la verra. On la fait tourner en glissant. */
export function Apercu3D({ plan, bloc }: { plan: Plan; bloc?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [yaw, setYaw] = useState(0);
  const [assis, setAssis] = useState(false);
  const img = useRef<HTMLCanvasElement>(null);
  const de = useRef<{ x: number; yaw: number } | null>(null);
  const place = assis && bloc;

  useEffect(() => {
    // Une seule image par rafraîchissement, même pendant un déplacement.
    const id = requestAnimationFrame(() => {
      const c = ref.current;
      if (!c) return;
      const { width: W, height: H } = c.getBoundingClientRect();
      if (!W) return;
      const d = Math.min(2, devicePixelRatio || 1);
      c.width = W * d;
      c.height = H * d;
      const cx = c.getContext('2d')!;
      cx.scale(d, d);
      img.current ??= affiche();
      const zones = Object.fromEntries(blocs(plan).map((b) => [b.id, Array<number>(b.rows?.length ?? 1).fill(0)]));
      const hl = faire(0, { plan, zones, colors: ['#FF93A3'] });
      for (const s of hl.S) s.sold = false;
      const b = place && hl.B.find((x: { id: string }) => x.id === place);
      const me = b && b.seats[Math.floor(b.seats.length / 2)];
      const cam = me ? Hall.cams.siege(me, W, H) : Hall.cams.vue(W, H, yaw, 1.25, hl.u, hl.arene, hl.mx);
      const P = Hall.projector(cam, W / 2, H * 0.54);
      Hall.stage(cx, P, img.current, 1, LUMIERES, 1, true, hl.scene, hl.arene);
      const o = { W, H, a: 1, calm: true, sel: null, dim: null, sieges: { type: hl.sieges, reel: me ? 1 : 0 } };
      if (me) Hall.portes(cx, P, hl, W);
      let ecran = hl.arene;
      const seuil = (ecran?.bout?.z ?? 0) * (cam.t[2] - cam.e[2]);
      for (const s of Hall.ordre(hl, cam)) {
        if (ecran && s.d < seuil) {
          Hall.decor(cx, P, img.current, LUMIERES, 1, hl.arene);
          ecran = null;
        }
        if (s !== me) Hall.seat(cx, s, P, 1, o);
      }
      if (ecran) Hall.decor(cx, P, img.current, LUMIERES, 1, hl.arene);
      if (!me) Hall.portes(cx, P, hl, W);
    });
    return () => cancelAnimationFrame(id);
  }, [plan, yaw, place]);

  return (
    <section className="carte apercu">
      <div className="tete">
        <h2>Vue du client</h2>
        {bloc && (
          <button type="button" className="plus" onClick={() => setAssis(!assis)}>
            {assis ? 'Toute la salle' : `S’asseoir dans « ${bloc} »`}
          </button>
        )}
      </div>
      <canvas
        ref={ref}
        aria-label="Aperçu de la salle en 3D"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          de.current = { x: e.clientX, yaw };
        }}
        onPointerMove={(e) => de.current && setYaw(Math.max(-1.3, Math.min(1.3, de.current.yaw - (e.clientX - de.current.x) * 0.006)))}
        onPointerUp={() => (de.current = null)}
        onPointerCancel={() => (de.current = null)}
      />
      <p className="aide">{place ? 'La vue depuis une place au milieu du bloc.' : 'Glissez pour tourner autour de la salle.'}</p>
    </section>
  );
}
