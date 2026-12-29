// Fin de l'accueil : la salle où l'organisateur essaie son affiche, puis le nom en points du pied de page.
import { Hall } from './hall.js';

const LUM = ['#FF6B80', '#FFFFFF'];
const doux = (x) => x * x * (3 - 2 * x);

/** Prépare une toile à la taille de son cadre ; renvoie faux si elle est hors de l'écran. */
function cadre(cv, v) {
  const b = cv.getBoundingClientRect();
  if (!b.width || b.top > innerHeight || b.bottom < 0) return false;
  if (b.width !== v.W || b.height !== v.H) {
    v.W = b.width;
    v.H = b.height;
    v.dp = Math.min(2, devicePixelRatio || 1);
    cv.width = v.W * v.dp;
    cv.height = v.H * v.dp;
    v.neuf = true;
  }
  return true;
}

/**
 * @param {HTMLElement} sec la section `.orga`
 * @param {{ affiches: () => any[], essai: (f: File) => Promise<any>, accueil: (e: any) => void, calm: boolean, on: AddEventListenerOptions }} outils
 */
export function vedette(sec, { affiches, essai, accueil, calm, on }) {
  const $ = (s) => sec.querySelector(s),
    cv = $('canvas'),
    cx = cv.getContext('2d'),
    fichier = $('input'),
    msg = $('[role=status]'),
    fondu = document.createElement('canvas'),
    fx = fondu.getContext('2d'),
    v = { W: 0, H: 0, dp: 1 };
  let G = null,
    vue = null, // affiche à l'écran
    avant = null, // celle qui s'en va
    mine = null,
    debut = 0,
    change = 0,
    joie = -99,
    libres = [],
    mx = 0,
    lace = 0;

  function montrer(e, t) {
    avant = vue;
    vue = e;
    debut = change = t;
  }
  /** Passage d'une affiche à l'autre : l'écran change de format pendant le fondu. */
  function image(t) {
    const k = calm || !avant ? 1 : Math.min(1, (t - change) / 0.9);
    if (k >= 1) return vue.img;
    const q = avant.q + (vue.q - avant.q) * doux(k);
    fondu.height = 460;
    fondu.width = Math.max(1, Math.round(460 * q));
    for (const [e, a] of [
      [avant, 1],
      [vue, doux(k)],
    ]) {
      fx.globalAlpha = a;
      fx.drawImage(e.img, 0, 0, fondu.width, fondu.height);
    }
    return fondu;
  }

  async function depose(f) {
    if (!f) return;
    msg.textContent = '';
    let e;
    try {
      e = await essai(f);
    } catch {
      msg.textContent = 'Cette image ne s’ouvre pas. Essayez un fichier JPG, PNG ou WebP.';
      return;
    }
    mine = e;
    joie = lace;
    montrer(e, lace);
    // La salle se remplit pour elle.
    libres = G ? G.S.filter((s) => !s.sold && !s.off).sort((a, b) => a.ph - b.ph) : [];
    sec.classList.add('essai');
    msg.textContent = 'Votre affiche est à l’écran. Voilà ce que verra votre public.';
    if (sec.clientWidth < 900) cv.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  }
  fichier.onchange = () => {
    depose(fichier.files[0]);
    fichier.value = '';
  };
  $('.voir').onclick = () => mine && accueil(mine);
  let dedans = 0;
  const survol = (n) => sec.classList.toggle('sur', (dedans = Math.max(0, n)) > 0);
  sec.addEventListener('dragenter', () => survol(dedans + 1), on);
  sec.addEventListener('dragleave', () => survol(dedans - 1), on);
  sec.addEventListener('dragover', (e) => e.preventDefault(), on);
  sec.addEventListener(
    'drop',
    (e) => {
      e.preventDefault();
      survol(0);
      depose(e.dataTransfer.files[0]);
    },
    on,
  );
  sec.addEventListener('pointermove', (e) => (mx = e.pointerType === 'mouse' ? e.clientX / innerWidth - 0.5 : 0), { passive: true, ...on });

  let yaw = 0;
  return (now) => {
    lace = now;
    if (!cadre(cv, v)) return;
    const liste = affiches();
    if (!vue && !liste.length) return;
    G ??= Hall.make(2);
    if (!vue) montrer(liste[0], now);
    else if (!mine && !calm && now - debut > 4.5 && liste.length > 1) montrer(liste[(liste.indexOf(vue) + 1) % liste.length], now);
    for (let n = Math.ceil(libres.length / 70); n-- > 0 && libres.length; ) libres.pop().sold = true;

    const { W, H } = v,
      large = W > 900,
      t = calm ? 1 : now;
    yaw += ((calm ? 0 : Math.sin(now * 0.25) * 0.16 + mx * 0.3) - yaw) * (calm ? 1 : 0.05);
    const d = 760,
      // Après un dépôt, la caméra avance vers l'écran puis revient.
      f = Math.min(H * 1.36, W * (large ? 0.92 : 1.5)) * (1 + (calm ? 0 : 0.1 * Math.exp(-(((now - joie - 1.1) / 0.8) ** 2)))),
      cam = { e: [Math.sin(yaw) * d, 330, Math.cos(yaw) * d], t: [0, 112, 0], f },
      P = Hall.projector(cam, W * (large ? 0.69 : 0.5), H * 0.5);
    cx.setTransform(v.dp, 0, 0, v.dp, 0, 0);
    cx.clearRect(0, 0, W, H);
    // Lueur de l'écran sur la salle.
    const [gx, gy] = P(0, 170, -70),
      r = Math.min(W, H) * 0.95,
      g = cx.createRadialGradient(gx, gy, 0, gx, gy, r);
    g.addColorStop(0, 'rgba(227,24,55,.42)');
    g.addColorStop(1, 'rgba(227,24,55,0)');
    cx.fillStyle = g;
    cx.fillRect(0, 0, W, H);
    Hall.stage(cx, P, image(now), t, LUM, 1, true, G.scene, G.arene);
    const o = { W, H, a: 1, calm, sieges: { type: G.sieges, reel: 1 }, sel: null, dim: null };
    for (const s of Hall.ordre(G, cam)) Hall.seat(cx, s, P, t, o);
    cx.globalAlpha = 1;
  };
}

/**
 * Le nom 8TICKETS en points : ils s'assemblent à l'arrivée et s'écartent sous la souris.
 * @param {HTMLElement} sec le `footer`
 */
export function pied(sec, { calm }) {
  const LW = 1400,
    PAS = 6.2, // écart entre deux points
    LH = 218, // la ligne « 8TICKETS » du logo, sans la signature
    cv = sec.querySelector('canvas'),
    cx = cv.getContext('2d'),
    v = { W: 0, H: 0, dp: 1 },
    logo = new Image();
  let pts = null,
    D = null,
    mx = -1,
    my = -1,
    last = 0;
  logo.onload = () => {
    // Trame régulière en quinconce : les traits du logo restent nets.
    const c = document.createElement('canvas');
    c.width = LW;
    c.height = LH;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(logo, 0, 0);
    const a = x.getImageData(0, 0, LW, LH).data;
    pts = [];
    for (let j = 0; j * PAS * 0.866 < LH; j++)
      for (let i = 0; i * PAS < LW; i++) {
        const u = (i + (j % 2) / 2) * PAS,
          w = j * PAS * 0.866;
        if (a[(Math.round(w) * LW + Math.min(LW - 1, Math.round(u))) * 4 + 3] > 110) pts.push([u, w]);
      }
  };
  logo.src = '/nom.png';
  cv.onpointermove = (e) => {
    const b = cv.getBoundingClientRect();
    mx = e.clientX - b.left;
    my = e.clientY - b.top;
  };
  cv.onpointerleave = () => (mx = my = -1);
  return (now) => {
    if (!pts || !cadre(cv, v)) return;
    const { W, H } = v,
      k = W / LW,
      r = k * PAS * 0.43,
      f60 = Math.min(0.04, last ? now - last : 0.016) * 60,
      fort = W * 0.055;
    last = now;
    D ??= pts.map((_, i) => ({ x: ((i * 997) % 1000) * 0.001 * W, y: H * (1.1 + ((i * 383) % 100) / 60), vx: 0, vy: 0, k: 0.02 + ((i * 37) % 100) / 2600 }));
    cx.setTransform(v.dp, 0, 0, v.dp, 0, 0);
    cx.clearRect(0, 0, W, H);
    cx.fillStyle = '#fff';
    cx.beginPath();
    D.forEach((q, i) => {
      const x = pts[i][0] * k,
        y = pts[i][1] * k;
      if (calm) {
        q.x = x;
        q.y = y;
      } else {
        const m = Math.pow(0.8, f60);
        q.vx = (q.vx + (x - q.x) * q.k * f60) * m;
        q.vy = (q.vy + (y - q.y) * q.k * f60) * m;
        const dx = q.x - mx,
          dy = q.y - my,
          l = Math.hypot(dx, dy);
        if (mx >= 0 && l < fort && l > 1) {
          q.vx += (dx / l) * (1 - l / fort) * 3.4 * f60;
          q.vy += (dy / l) * (1 - l / fort) * 3.4 * f60;
        }
        q.x += q.vx * f60;
        q.y += q.vy * f60;
      }
      cx.moveTo(q.x + r, q.y);
      cx.arc(q.x, q.y, r, 0, 7);
    });
    cx.fill();
  };
}
