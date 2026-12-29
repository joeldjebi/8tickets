// Suite du récit de l'accueil, après « À l'affiche » : la foule, le scan du billet, le stade.
// Mêmes principes que le récit : tout suit le défilement, et les points changent de forme.
import { Hall } from './hall.js';

const RED = [227, 24, 55],
  WHITE = [255, 255, 255],
  WINE = [42, 6, 12],
  ROSE = [255, 147, 163],
  NUIT = '#1C0408',
  N = 1800,
  PI = Math.PI;
const clamp = (v) => Math.min(1, Math.max(0, v)),
  seg = (p, a, b) => {
    const x = clamp((p - a) / (b - a));
    return x * x * (3 - 2 * x);
  },
  css = (c, a = 1) => `rgba(${c.map(Math.round).join(',')},${a})`;

// ---------- Le stade vu de dehors : façade courbe, quatre portes au milieu ----------
const HAUT = 330,
  RIBS = 40,
  PORTES = [-144, -48, 48, 144],
  facade = (a, y) => {
    const r = 1 + (y / HAUT) * 0.07;
    return [Math.sin(a) * 900 * r, y, (Math.cos(a) * r - 1) * 700];
  },
  angle = (n) => (n / RIBS - 0.5) * 2.7;
const MARCHEURS = Array.from({ length: 52 }, (_, i) => ({
  x: PORTES[i % 4] + (((i * 47) % 40) - 20),
  z: (i * 911) % 1300,
  v: 44 + ((i * 29) % 24),
  ph: ((i * 383) % 628) / 100,
}));

// ---------- Le stade vu de dedans : tribunes en ovale, l'entrée est du côté de la caméra ----------
const RANGS = 12,
  TOUR = N / RANGS;
const PUBLIC = Array.from({ length: N }, (_, i) => {
  const j = i % RANGS,
    a = (-0.12 + (1.24 * (Math.floor(i / RANGS) + (j % 2) / 2)) / TOUR) * PI,
    d = j * 23 + (j > 6 ? 34 : 0),
    n = (i * 7919) % 100;
  return {
    a,
    x: Math.cos(a) * (400 + d),
    y: 26 + j * 14 + (j > 6 ? 22 : 0),
    z: -Math.sin(a) * (270 + d),
    c: n < 34 ? RED : n < 62 ? ROSE : n < 80 ? WHITE : [122, 30, 48],
    ph: ((i * 383) % 628) / 100,
  };
});
const DEVANT = Array.from({ length: 11 }, (_, i) => ({ x: (i - 5) * 44 + ((i * 17) % 14), ph: ((i * 211 + 90) % 628) / 100 }));

/**
 * @param {HTMLElement} sec la section `#entree`
 * @param {{ cloud: Function, qr: number[][], QN: number, calm: boolean }} outils ceux du récit
 */
export function entree(sec, { cloud, qr, QN, calm }) {
  // Le billet passe entre les deux dessins : le décor dessous, le scan et les points dessus.
  const toiles = [...sec.querySelectorAll('canvas')],
    [decor, dessus] = toiles.map((c) => c.getContext('2d')),
    bil = sec.querySelector('.bil'),
    says = [...sec.querySelectorAll('.say')];
  const Z = [
    [-0.25, 0.1, 0.9, 1.08],
    [1.14, 1.4, 1.98, 2.1],
    [2.22, 2.42, 2.66, 2.78],
    [3.25, 3.55, 9, 10],
  ];
  const D = Array.from({ length: N }, (_, i) => ({ x: 0, y: 0, vx: 0, vy: 0, s: 0, c: [...ROSE], k: 0.045 + ((i * 37) % 100) / 2200 }));
  let cx = decor,
    W = 0,
    H = 0,
    dp = 1,
    p = null,
    last = 0,
    forme = -1,
    depuis = 0;
  const poly = (pts, c) => {
    cx.beginPath();
    pts.forEach((q, i) => (i ? cx.lineTo(q[0], q[1]) : cx.moveTo(q[0], q[1])));
    cx.closePath();
    cx.fillStyle = c;
    cx.fill();
  };
  const ligne = (pts, c, l) => {
    cx.beginPath();
    pts.forEach((q, i) => (i ? cx.lineTo(q[0], q[1]) : cx.moveTo(q[0], q[1])));
    cx.strokeStyle = c;
    cx.lineWidth = l;
    cx.stroke();
  };
  const lueur = (x, y, r, c, a) => {
    const g = cx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, css(c, a));
    g.addColorStop(1, css(c, 0));
    cx.fillStyle = g;
    cx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  /** Projecteurs de stade : une rampe de lampes et deux faisceaux qui balaient. */
  function projecteurs(P, t, liste) {
    cx.globalCompositeOperation = 'lighter';
    for (const [n, [x, y, z]] of liste.entries()) {
      const q = P(x, y, z);
      if (q[3] < 50) continue;
      const r = 46 * q[2],
        dir = (x < 0 ? 1 : -1) * (0.55 + Math.sin(t * 0.45 + n * 1.7) * 0.22);
      for (const e of [-0.13, 0.13]) {
        const a = PI / 2 - dir + e,
          l = Math.max(W, H) * 0.8,
          g = cx.createLinearGradient(q[0], q[1], q[0] + Math.cos(a) * l, q[1] + Math.sin(a) * l);
        g.addColorStop(0, css(ROSE, 0.17));
        g.addColorStop(1, css(ROSE, 0));
        poly([q, [q[0] + Math.cos(a - 0.07) * l, q[1] + Math.sin(a - 0.07) * l], [q[0] + Math.cos(a + 0.07) * l, q[1] + Math.sin(a + 0.07) * l]], g);
      }
      lueur(q[0], q[1], r * 3, WHITE, 0.32);
      cx.fillStyle = '#fff';
      for (let i = 0; i < 8; i++) cx.fillRect(q[0] + ((i % 4) - 1.75) * r * 0.42, q[1] + (i > 3 ? 1 : -1) * r * 0.2, r * 0.24, r * 0.24);
    }
    cx.globalCompositeOperation = 'source-over';
  }
  function dehors(P, img, t) {
    // Sol, puis façade du plus loin au plus près.
    const h = P(0, 0, -900)[1],
      sol = cx.createLinearGradient(0, h, 0, H);
    sol.addColorStop(0, '#2B0810');
    sol.addColorStop(1, '#160306');
    cx.fillStyle = sol;
    cx.fillRect(0, h, W, H - h);
    projecteurs(P, t, [
      [-760, 560, -420],
      [760, 560, -420],
    ]);
    const ordre = Array.from({ length: RIBS }, (_, n) => n).sort((a, b) => Math.abs(b - RIBS / 2 + 0.5) - Math.abs(a - RIBS / 2 + 0.5));
    for (const n of ordre) {
      const a = angle(n),
        b = angle(n + 1),
        l = 0.35 + 0.65 * Math.cos((a + b) / 2),
        pan = (y0, y1, c) => poly([P(...facade(a, y0)), P(...facade(b, y0)), P(...facade(b, y1)), P(...facade(a, y1))], c);
      pan(0, HAUT, css([60 * l, 12 * l, 22 * l]));
      pan(168, 178, css([150 * l, 24 * l, 44 * l]));
      pan(HAUT - 12, HAUT, css([227 * l, 24 * l, 55 * l]));
    }
    // Lumière des portes au sol, puis les portes.
    for (const x of PORTES) {
      const a = P(x - 34, 0, 20),
        g = cx.createLinearGradient(0, a[1], 0, P(x, 0, 420)[1]);
      g.addColorStop(0, 'rgba(255,226,230,.42)');
      g.addColorStop(1, 'rgba(255,170,182,0)');
      poly([a, P(x + 34, 0, 20), P(x + 74, 0, 420), P(x - 74, 0, 420)], g);
    }
    const pave = (x0, x1, y0, y1, z, c) => poly([P(x0, y1, z), P(x1, y1, z), P(x1, y0, z), P(x0, y0, z)], c);
    pave(-206, 206, 0, 166, 18, '#4B0D19');
    pave(-214, 214, 128, 168, 22, css(RED));
    for (const x of PORTES) {
      const b = P(x, 122, 20),
        g = cx.createLinearGradient(0, b[1], 0, P(x, 0, 20)[1]);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(1, '#FFAAB6');
      pave(x - 34, x + 34, 0, 118, 20, g);
    }
    const e = P(0, 147, 23);
    cx.fillStyle = '#fff';
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    cx.font = `800 ${28 * e[2]}px "Bricolage Grotesque",Arial`;
    cx.fillText('ENTRÉE', e[0], e[1] + 1.5 * e[2]);
    // L'affiche sur l'écran, au-dessus des portes.
    const q = img.width / img.height,
      eh = Math.min(134, 380 / q),
      ew = eh * q;
    pave(-ew / 2 - 6, ew / 2 + 6, 182, 194 + eh, 44, '#0D0103');
    Hall.quad(cx, img, (u, v) => P((u - 0.5) * ew, 188 + (1 - v) * eh, 45), 1);
    // Couloirs qui mènent aux portes.
    for (const x of [-192, -96, 0, 96, 192]) {
      let avant;
      for (let z = 60; z < 700; z += 80) {
        const pied = P(x, 0, z),
          tete = P(x, 26, z);
        if (pied[3] < 60) break;
        ligne([pied, tete], '#8A2435', Math.max(1, 2 * pied[2]));
        if (avant) ligne([avant, tete], css(ROSE, 0.55), Math.max(0.8, 1.2 * pied[2]));
        avant = tete;
      }
    }
    // La foule, de dos, qui avance.
    const w = calm ? 0 : t;
    const gens = MARCHEURS.map((s) => [s, 1300 - ((s.z + w * s.v) % 1300)]).sort((a, b) => a[1] - b[1]);
    for (const [s, z] of gens) {
      const pas = w * 5.5 + s.ph,
        pied = P(s.x + Math.sin(pas / 2) * 2, 0, z),
        k = pied[2] * 1.25;
      if (pied[3] < 130) continue;
      cx.globalAlpha = clamp((z - 4) / 34) * clamp((pied[3] - 130) / 90);
      const y = pied[1] - 24 * k - Math.abs(Math.sin(pas)) * 1.4 * k;
      cx.lineCap = 'round';
      for (const d of [-1, 1]) {
        const leve = Math.max(0, Math.sin(pas) * d) * 4 * k;
        ligne([[pied[0] + d * 2.6 * k, y + 7 * k], [pied[0] + d * 2.9 * k, pied[1] - leve]], '#14060A', 4 * k);
      }
      cx.lineCap = 'butt';
      Hall.personne(cx, s, pied[0], y, k, { reel: 1, debout: true });
      cx.globalAlpha = 1;
    }
  }
  function dedans(P, img, t) {
    const fond = cx.createLinearGradient(0, 0, 0, H);
    fond.addColorStop(0, '#1C0408');
    fond.addColorStop(1, '#3A0B15');
    cx.fillStyle = fond;
    cx.fillRect(0, 0, W, H);
    // Béton des tribunes, derrière le public.
    const anneau = (d, y, n = 60) => Array.from({ length: n + 1 }, (_, i) => {
      const a = (-0.1 + (1.2 * i) / n) * PI;
      return P(Math.cos(a) * (400 + d), y, -Math.sin(a) * (270 + d));
    });
    const bande = (d0, y0, d1, y1, c) => {
      const a = anneau(d0, y0),
        b = anneau(d1, y1);
      for (let i = 0; i < a.length - 1; i++) if (Math.min(a[i][3], a[i + 1][3], b[i][3], b[i + 1][3]) > 40) poly([a[i], a[i + 1], b[i + 1], b[i]], c);
    };
    bande(300, 205, 350, 262, '#2B0810');
    bande(182, 116, 310, 212, '#3F0E19');
    bande(150, 96, 184, 122, css(RED));
    bande(-18, 14, 152, 104, '#3F0E19');
    bande(-20, 0, -18, 18, '#7A1B2B');
    projecteurs(P, t, [
      [-560, 430, -470],
      [560, 430, -470],
    ]);
    // Pelouse aux couleurs de la marque.
    const L = 330,
      l = 205,
      sol = (x0, x1, z0, z1, c) => {
        const q = [P(x0, 0, z0), P(x1, 0, z0), P(x1, 0, z1), P(x0, 0, z1)];
        if (Math.min(...q.map((v) => v[3])) > 30) poly(q, c);
      };
    for (let i = 0; i < 10; i++) sol(-L + (i * L) / 5, -L + ((i + 1) * L) / 5, -l, l, i % 2 ? '#8E1A2E' : '#A01F35');
    const trace = (pts) => {
      const q = pts.map(([x, z]) => P(x, 0, z)).filter((v) => v[3] > 30);
      if (q.length > 1) ligne(q, 'rgba(255,255,255,.75)', 2);
    };
    const coin = (x, z) => [x, z];
    trace([coin(-L, l), coin(-L, -l), coin(L, -l), coin(L, l), coin(-L, l)]);
    trace([coin(0, -l), coin(0, l)]);
    trace(Array.from({ length: 41 }, (_, i) => [Math.cos((i / 20) * PI) * 58, Math.sin((i / 20) * PI) * 58]));
    for (const c of [-1, 1]) trace([coin(c * L, -110), coin(c * (L - 100), -110), coin(c * (L - 100), 110), coin(c * L, 110)]);
    // Écran géant.
    const q = img.width / img.height,
      eh = Math.min(210, 430 / q),
      ew = eh * q,
      z = -640;
    for (const x of [-0.36, 0.36]) ligne([P(x * ew, 200, z), P(x * ew, 270, z)], '#5A1420', 9 * P(0, 200, z)[2]);
    poly([P(-ew / 2 - 9, 279 + eh, z), P(ew / 2 + 9, 279 + eh, z), P(ew / 2 + 9, 251, z), P(-ew / 2 - 9, 251, z)], '#0D0103');
    const c = P(0, 260 + eh / 2, z);
    cx.globalCompositeOperation = 'lighter';
    lueur(c[0], c[1], ew * c[2] * 1.2, RED, 0.3);
    cx.globalCompositeOperation = 'source-over';
    Hall.quad(cx, img, (u, v) => P((u - 0.5) * ew, 260 + (1 - v) * eh, z + 1), 1);
  }
  /** Les voisins, de dos, qui sautent devant nous. */
  function voisins(P, cam, t, a) {
    for (const s of DEVANT) {
      const saut = calm ? 0 : Math.abs(Math.sin(t * 3.1 + s.ph)) * 5,
        q = P(s.x, cam.e[1] - (W <= 900 ? 80 : 62) + saut, cam.e[2] - 165);
      cx.globalAlpha = a;
      Hall.personne(cx, s, q[0], q[1], q[2] * 1.25, { reel: 0.7, debout: true });
      poly([[q[0] - 7 * q[2], q[1] + 11 * q[2]], [q[0] + 7 * q[2], q[1] + 11 * q[2]], [q[0] + 9 * q[2], H + 9], [q[0] - 9 * q[2], H + 9]], '#1C0408');
    }
    cx.globalAlpha = 1;
  }

  return {
    billet: (html) => (bil.innerHTML = html),
    /** Position dans la page où l'étape « Entrée » commence. */
    haut: () => sec.offsetTop + (sec.offsetHeight - innerHeight) * 0.08,
    /** Dessine si la section est à l'écran. Renvoie l'avancée de l'étape, de 0 à 1. */
    dessine(now, e) {
      const b = sec.getBoundingClientRect();
      if (b.top >= innerHeight || b.bottom <= 0 || !e?.img) {
        p = null;
        last = 0;
        return b.top < innerHeight ? 1 : 0;
      }
      const st = toiles[0].parentElement;
      if (st.clientWidth !== W || st.clientHeight !== H) {
        W = st.clientWidth;
        H = st.clientHeight;
        dp = Math.min(2, devicePixelRatio || 1);
        for (const c of toiles) {
          c.width = W * dp;
          c.height = H * dp;
        }
      }
      const nar = W <= 900,
        dt = Math.min(0.04, last ? now - last : 0.016),
        f60 = dt * 60,
        t = calm ? 1 : now,
        // De -1, la section arrive par le bas, à 0, elle remplit l'écran, puis jusqu'à 4.
        but = b.top > 0 ? -b.top / innerHeight : clamp(-b.top / (b.height - innerHeight)) * 4;
      last = now;
      const neuf = p === null;
      p = neuf || calm ? but : p + (but - p) * Math.min(1, 0.1 * f60);
      if (Math.abs(but - p) < 0.0004) p = but;
      const R = Math.hypot(W, H);
      says.forEach((s, i) => {
        const [a, b, c, d] = Z[i],
          I = seg(p, a, b),
          O = seg(p, c, d),
          o = I * (1 - O);
        s.style.opacity = o;
        s.style.visibility = o < 0.02 ? 'hidden' : 'visible';
        s.style.transform = `translateY(${(1 - I) * 60 - O * 60}px)`;
      });

      // Billet et QR code.
      const tk = seg(p, 1.08, 1.45),
        bw = bil.offsetWidth,
        bh = bil.offsetHeight,
        bx = nar ? W / 2 : W * 0.73,
        by = (nar ? H * 0.97 - bh / 2 : H * 0.53) + (1 - tk) * H * (nar ? 0.8 : -1.05) + (calm ? 0 : Math.sin(t * 1.2) * 5 * tk),
        th = (nar ? -0.02 : 0.05) * (1 - seg(p, 1.4, 1.6) * 0.6);
      bil.style.visibility = tk < 0.01 || p > 2.32 ? 'hidden' : 'visible';
      bil.style.transform = `translate(${bx - bw / 2}px,${by - bh / 2}px) rotate(${th}rad)`;
      const qe = bil.querySelector('.tk-qr'),
        cote = bw * 0.52,
        lx = qe.offsetLeft + qe.offsetWidth / 2 - bw / 2,
        ly = qe.offsetTop + qe.offsetHeight / 2 - bh / 2,
        u = cote / QN,
        ct = Math.cos(th),
        sn = Math.sin(th),
        surBillet = (x, y) => [bx + (lx + x) * ct - (ly + y) * sn, by + (lx + x) * sn + (ly + y) * ct],
        [qx, qy] = surBillet(0, 0);

      // Fond : la nuit s'ouvre en cercle, comme dans le récit.
      const nuit = seg(p, -0.75, -0.08);
      for (cx of [dessus, decor]) {
        cx.setTransform(dp, 0, 0, dp, 0, 0);
        cx.clearRect(0, 0, W, H);
        cx.save();
        if (nuit < 1) {
          cx.beginPath();
          cx.arc(W / 2, H * 0.32, nuit * R, 0, 7);
          cx.clip();
        }
      }
      cx.fillStyle = NUIT;
      cx.fillRect(0, 0, W, H);
      const sw = calm ? 0 : Math.sin(t * 0.3) * 14,
        f = Math.min(H * 1.15, W * (nar ? 1.5 : 0.95)),
        ext = Hall.mix({ e: [sw * 3 - 160, 190, 1230], t: [0, 176, 0], f }, { e: [sw, 96, 520], t: [0, 128, 0], f }, seg(p, -0.2, 1.35)),
        int = Hall.mix({ e: [0, 74, 560], t: [0, 118, -200], f: f * 0.9 }, { e: [sw * 1.5, 172, 400], t: [0, 142, -260], f: f * 0.9 }, seg(p, 2.72, 3.9)),
        ouvre = seg(p, 2.76, 3.3),
        cam = p < 2.7 ? ext : int,
        P = Hall.projector(cam, W / 2, H * (nar ? 0.44 : 0.5));
      const rouge = seg(p, 2.0, 2.3);
      if (p < 2.7) {
        if (rouge < 1) dehors(P, e.img, t);
        cx.fillStyle = css([28, 4, 8], 0.86 * tk);
        cx.fillRect(0, 0, W, H);
      } else dedans(P, e.img, t);
      const fete = seg(p, 3.2, 3.6);
      cx.restore();
      cx = dessus;

      // ---------- Points ----------
      const F0 = p < 1.12 ? 0 : p < 2.08 ? 1 : p < 2.8 ? 2 : 3;
      let choc = 0;
      if (F0 !== forme) {
        if (forme >= 0 && !calm && !neuf) choc = F0 === 3 ? 0.35 : 0.5;
        forme = F0;
        depuis = 0;
      }
      depuis += dt;
      const ok = Math.round(Math.min(W * 0.62, H * 0.42)),
        coche =
          F0 === 2 &&
          cloud('entree' + ok, ok, ok, (x) => {
            x.lineWidth = ok * 0.075;
            x.lineCap = x.lineJoin = 'round';
            x.beginPath();
            x.arc(ok / 2, ok / 2, ok * 0.45, 0, 7);
            x.stroke();
            x.lineWidth = ok * 0.11;
            x.beginPath();
            x.moveTo(ok * 0.29, ok * 0.52);
            x.lineTo(ok * 0.45, ok * 0.67);
            x.lineTo(ok * 0.72, ok * 0.36);
            x.stroke();
          });
      const balai = seg(p, 1.5, 1.98) * (QN + 4) - 2, // ligne du QR code sous le rayon
        colle = F0 === 3 ? Math.min(1, 0.04 + depuis * depuis * 0.5) : F0 === 0 && depuis > 0.6 ? 1 : 0;

      // Portes rouges : le cercle du scan, puis deux battants qui s'écartent.
      if (rouge > 0 && ouvre < 1) {
        cx.fillStyle = css(RED);
        if (rouge < 1) {
          cx.beginPath();
          cx.arc(qx, qy, rouge * R, 0, 7);
          cx.fill();
        } else {
          const w = (W / 2) * (1 - ouvre);
          for (const g of [0, 1]) {
            const x0 = g ? W - w : 0;
            cx.fillStyle = css(RED);
            cx.fillRect(x0 - 1, 0, w + 1.5, H);
            cx.fillStyle = 'rgba(158,12,34,.5)';
            const o = seg(p, 2.62, 2.8);
            cx.globalAlpha = o;
            for (let i = 1; i < 4; i++) cx.fillRect(g ? W - w + (W / 8) * i : w - (W / 8) * i, 0, 2, H);
            cx.fillStyle = '#fff';
            cx.fillRect(g ? W - w : w - 4, 0, 4, H);
            cx.globalAlpha = seg(p, 2.8, 2.9);
            cx.fillRect(g ? W - w + 26 : w - 34, H * 0.42, 8, H * 0.16);
            cx.globalAlpha = 1;
          }
        }
      }
      // Pendant l'ouverture, le public ne dépasse pas des battants.
      if (F0 === 3 && ouvre < 1 && depuis > 0.7) {
        cx.save();
        cx.beginPath();
        cx.rect((W / 2) * (1 - ouvre), 0, W * ouvre, H);
        cx.clip();
      }
      const corps = F0 === 3 ? clamp((depuis - 0.5) * 2) : 0;
      for (let i = 0; i < N; i++) {
        const q = D[i];
        let x,
          y,
          s,
          c,
          al = 1;
        if (F0 === 0) {
          // Les lampes de la façade : une onde court d'un bout à l'autre.
          const n = i % (RIBS + 1),
            m = Math.floor(i / (RIBS + 1)),
            a = angle(n),
            h = m < 30 ? 186 + m * 4.6 : 24 + (m - 30) * 11,
            onde = Math.max(0, Math.sin(t * 1.9 - Math.abs(n - RIBS / 2) * 0.42 + h * 0.012)) ** 3,
            w = P(...facade(a, h));
          x = w[0];
          y = w[1];
          s = Math.abs(a) < 0.27 ? 0 : Math.min(4, w[2] * (1.3 + onde * 1.5));
          c = onde > 0.55 ? WHITE : n % 2 ? ROSE : RED;
          al = 0.45 + onde * 0.55;
        } else if (F0 === 1) {
          const m = qr[i % qr.length],
            d = balai - m[1];
          [x, y] = surBillet((m[0] - 12) * u, (m[1] - 12) * u);
          s = (u / 2) * (1 + 0.35 * Math.max(0, 1 - Math.abs(d) / 1.6));
          c = d > 0 ? RED : WINE;
        } else if (F0 === 2) {
          const m = coche.p[i];
          x = W / 2 - ok / 2 + m[0];
          y = H * 0.53 - ok / 2 + m[1];
          s = coche.cell * 0.5;
          c = WHITE;
        } else {
          const o = PUBLIC[i],
            // La ola : chacun se lève quand elle passe.
            ola = calm ? 0 : Math.max(0, Math.cos(o.a - ((t * 0.9) % (2 * PI)))) ** 14,
            w = P(o.x, o.y + ola * 11 + (calm ? 0 : Math.abs(Math.sin(t * 2.6 + o.ph)) * 1.6), o.z);
          x = w[0];
          y = w[1];
          s = w[3] < 60 ? 0 : Math.min(7, 3.1 * w[2]);
          c = ola > 0.5 ? WHITE : o.c;
        }
        if (calm || neuf) {
          q.x = x;
          q.y = y;
          q.s = s;
          q.c = [...c];
          q.vx = q.vy = 0;
        } else {
          if (choc) {
            const a = i * 2.39996,
              v = choc * (7 + ((i * 53) % 100) * 0.2);
            q.vx += Math.cos(a) * v;
            q.vy += Math.sin(a) * v;
          }
          const dm = Math.pow(0.77, f60),
            kk = q.k * 1.35 * f60;
          q.vx = (q.vx + (x - q.x) * kk) * dm;
          q.vy = (q.vy + (y - q.y) * kk) * dm;
          q.x += q.vx * f60;
          q.y += q.vy * f60;
          if (colle) {
            q.x += (x - q.x) * colle;
            q.y += (y - q.y) * colle;
          }
          const m = Math.min(1, 0.15 * f60);
          q.s += (s - q.s) * m;
          for (let k = 0; k < 3; k++) q.c[k] += (c[k] - q.c[k]) * m;
        }
        if (q.s < 0.2 || q.x < -20 || q.x > W + 20) continue;
        cx.fillStyle = `rgb(${q.c[0] | 0},${q.c[1] | 0},${q.c[2] | 0})`;
        cx.globalAlpha = al;
        if (F0 === 1 && depuis > 0.45) {
          const z = q.s + 0.2;
          cx.setTransform(dp * ct, dp * sn, -dp * sn, dp * ct, q.x * dp, q.y * dp);
          cx.fillRect(-z, -z, z * 2, z * 2);
          cx.setTransform(dp, 0, 0, dp, 0, 0);
        } else if (corps) {
          // Le point devient quelqu'un : des épaules et une tête.
          cx.fillRect(q.x - q.s * 1.15, q.y, q.s * 2.3, q.s * 2.6 * corps);
          cx.fillStyle = '#5E3529';
          cx.beginPath();
          cx.arc(q.x, q.y - q.s * 0.5, q.s * 0.82, 0, 7);
          cx.fill();
        } else {
          cx.beginPath();
          cx.arc(q.x, q.y, q.s, 0, 7);
          cx.fill();
        }
      }
      cx.globalAlpha = 1;
      if (F0 === 3 && ouvre < 1 && depuis > 0.7) cx.restore();

      // Viseur et rayon du lecteur.
      const vise = seg(p, 1.42, 1.56) * (1 - seg(p, 2.0, 2.08));
      if (vise > 0.01) {
        const r = cote * (0.66 + (1 - vise) * 0.3),
          g = r * 0.32;
        cx.globalAlpha = vise;
        cx.lineCap = cx.lineJoin = 'round';
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]])
          ligne([surBillet(a * r, b * (r - g)), surBillet(a * r, b * r), surBillet(a * (r - g), b * r)], css(RED), Math.max(4, cote * 0.035));
        cx.lineCap = 'butt';
        cx.lineJoin = 'miter';
        const yy = (Math.min(QN, Math.max(0, balai)) - 12.5) * u,
          bord = cote * 0.62,
          c0 = surBillet(-bord, yy),
          c1 = surBillet(bord, yy),
          h = cote * 0.2,
          v = cx.createLinearGradient(...surBillet(0, yy), ...surBillet(0, yy - h));
        v.addColorStop(0, css(RED, 0.34));
        v.addColorStop(1, css(RED, 0));
        poly([c0, c1, surBillet(bord, yy - h), surBillet(-bord, yy - h)], v);
        ligne([c0, c1], css(RED), Math.max(3, cote * 0.022));
        cx.globalAlpha = 1;
      }

      // Voisins et confettis, une fois dans le stade.
      if (fete > 0) {
        voisins(P, cam, t, fete);
        for (let i = 0; i < 90; i++) {
          const y = ((i * 97.3 + t * (46 + (i % 7) * 9)) % (H + 40)) - 20,
            x = ((i * 137.5) % W) + Math.sin(t * 1.3 + i) * 18,
            a = t * (1 + (i % 5) * 0.4) + i;
          cx.globalAlpha = fete * 0.9;
          cx.fillStyle = css([RED, WHITE, ROSE][i % 3]);
          cx.fillRect(x, y, 9 * Math.abs(Math.cos(a)) + 1, 6);
        }
        cx.globalAlpha = 1;
      }
      cx.restore();
      return seg(p, -0.6, 0);
    },
  };
}
