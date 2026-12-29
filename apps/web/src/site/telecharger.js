// Après « Vous y êtes » : les téléphones levés de la salle deviennent l'app, puis l'invitation à la prendre.
// Les adresses des magasins se remplissent dans `src/textes/app.ts`.
const N = 1300,
  PI = Math.PI,
  RED = [227, 24, 55],
  WHITE = [255, 255, 255],
  ROSE = [255, 147, 163],
  ETEINT = [92, 24, 38],
  QM = 29, // modules du QR code de démonstration
  RATIO = 2.1; // hauteur du téléphone pour une largeur de 1
const clamp = (v) => Math.min(1, Math.max(0, v)),
  seg = (p, a, b) => {
    const x = clamp((p - a) / (b - a));
    return x * x * (3 - 2 * x);
  },
  alea = (i, n = 1) => {
    const x = Math.sin(i * 127.1 + n * 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

/** Moments où chaque texte entre puis sort. */
const Z = [
  [-0.3, 0.05, 0.72, 0.92],
  [1.02, 1.22, 1.78, 1.94],
  [2.04, 2.22, 2.78, 2.94],
  [3.04, 3.22, 3.72, 3.88],
  [4.1, 4.4, 9, 10],
];

/** QR code dessiné, jamais lisible : il ne doit ouvrir aucun billet. */
function motif(graine) {
  const g = new Uint8Array(QM * QM);
  for (let y = 0; y < QM; y++)
    for (let x = 0; x < QM; x++) {
      let v = alea(y * QM + x + 1, graine) > 0.52 ? 1 : 0;
      for (const [a, b] of [[0, 0], [QM - 7, 0], [0, QM - 7]]) {
        const i = x - a,
          j = y - b;
        if (i < -1 || i > 7 || j < -1 || j > 7) continue;
        const d = Math.max(Math.abs(i - 3), Math.abs(j - 3));
        v = d === 4 || d === 2 ? 0 : 1;
      }
      g[y * QM + x] = v;
    }
  return g;
}

const ico = (d, plus = '') => `<svg viewBox="0 0 24 24" ${plus}><path d="${d}"/></svg>`,
  AGENDA = 'M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM4 10.5h16M8 3.5V7M16 3.5V7',
  BILLET = 'M3.5 6h17v4a2 2 0 0 0 0 4v4h-17v-4a2 2 0 0 0 0-4ZM10 6v2M10 11v2M10 16v2',
  LOUPE = 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.5 15.5 20 20',
  COEUR = 'M12 20S4 15 4 9.5A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.5C20 15 12 20 12 20Z',
  WIFI = 'M3 9.5a13 13 0 0 1 18 0M6.2 13a8.5 8.5 0 0 1 11.6 0M9.3 16.3a4 4 0 0 1 5.4 0M12 19.5v.1';

/** Les trois écrans de l'app, avec les vrais événements du site. */
function ecrans({ EV, esc, date, prix }) {
  const liste = EV.map((e, i) => i).filter((i) => !EV[i].mine).slice(0, 3),
    img = (i) => `<img src="${esc(EV[i].src)}" alt="" loading="lazy" decoding="async">`,
    court = (e) => `${date(e, { weekday: 'short', day: 'numeric', month: 'long' })} · ${esc(e.h)}`,
    menu = (n) =>
      `<div class="ap-menu"><span class="${n ? '' : 'la'}">${ico(AGENDA)}Agenda</span><span class="${n ? 'la' : ''}">${ico(BILLET)}Mes billets${n ? `<b>${liste.length}</b>` : ''}</span></div>`,
    une = EV[liste[0]],
    genres = ['Tout', ...new Set(EV.map((e) => e.g))].slice(0, 5);
  const j = (e, o) => date(e, o);
  return `<div class="ap-e ap-billets"><h3>Mes billets</h3><p>${liste.length} places prêtes pour l’entrée. Elles marchent sans connexion.</p>${liste
    .map(
      (i, n) =>
        `<div class="ap-talon${n ? '' : ' un'}"><span class="ap-v">${img(i)}</span><span><b>${esc(EV[i].n)}</b>${court(EV[i])}<br>${esc(EV[i].l)}</span><em><b>1</b>place</em></div>`,
    )
    .join('')}<div class="ap-autre">Retrouver un autre billet</div>${menu(1)}<i class="ap-doigt"></i></div>
<div class="ap-e ap-billet"><div class="ap-haut"><i>${ico('M6 6l12 12M18 6 6 18')}</i>Mes billets</div>
 <div class="ap-carte"><div class="ap-tete"><img src="/m.png" alt="">8TICKETS<span>BILLET 1/1</span></div><div class="ap-qui"><span class="ap-v">${img(liste[0])}</span><span><b>${esc(une.n)}</b>${j(une)} à ${esc(une.h)}</span></div>
 <div class="ap-code"><canvas width="${QM * 10}" height="${QM * 10}"></canvas><i class="ap-temps"></i><span>8T-000-01A2</span></div>
 <dl><div><dt>Place</dt><dd>rang 3 · siège 6</dd></div><div><dt>Bloc</dt><dd>H</dd></div><div class="tout"><dt>Salle</dt><dd>${esc(une.l)}</dd></div></dl></div>
 <div class="ap-pied"><span>Luminosité au maximum</span><span class="ap-sans">${ico(WIFI + 'M4 4l16 16')}Marche sans connexion</span></div></div>
<div class="ap-e ap-agenda"><div class="ap-marque"><img src="/logo.png" alt=""><i>${ico(LOUPE)}</i></div><h3>Que faire ces<br>prochains jours ?</h3>
 <div class="ap-jours">${liste.map((i, n) => `<span class="${n ? '' : 'la'}">${j(EV[i], { weekday: 'narrow' })}<b>${j(EV[i], { day: 'numeric' })}</b></span>`).join('<i></i>')}</div>
 <div class="ap-genres">${genres.map((g, n) => `<span class="${n ? '' : 'la'}">${esc(g)}</span>`).join('')}</div>
 <div class="ap-une"><i>${ico(COEUR)}</i><span class="ap-aff">${img(liste[0])}</span><small>${court(une)}</small><b>${esc(une.n)}</b><small>${esc(une.l)}</small><div><span>${prix(une)}</span><em>Découvrir</em></div></div>
 ${liste
   .slice(1)
   .map((i) => `<div class="ap-suite"><span class="ap-date"><b>${j(EV[i], { day: 'numeric' })}</b>${j(EV[i], { month: 'short' })}</span><span class="ap-c"><span class="ap-v">${img(i)}</span><span>${esc(EV[i].g)} · ${esc(EV[i].h)}<b>${esc(EV[i].n)}</b>${esc(EV[i].l)}</span></span></div>`)
   .join('')}${menu(0)}</div>
<div class="ap-barre"><span>09:41</span><i></i><span class="ap-res">${ico(WIFI)}<svg viewBox="0 0 28 14"><rect x="1" y="1" width="23" height="12" rx="4"/><rect class="p" x="3.5" y="3.5" width="18" height="7" rx="2"/><path d="M26.5 5v4"/></svg></span></div>
<div class="ap-notif"><img src="/m.png" alt=""><span><b>Changement : votre soirée</b>Nouveau rendez-vous samedi à 20 h. Vos billets restent valables.</span></div>`;
}

/**
 * @param {HTMLElement} sec la section `#app`
 * @param {{ EV: any[], esc: (s: any) => string, date: Function, prix: (e: any) => string, calm: boolean, on: AddEventListenerOptions }} outils
 */
export function telecharger(sec, { EV, esc, date, prix, calm, on }) {
  const $ = (s) => sec.querySelector(s),
    tel = $('.ap-tel'),
    ecran = $('.ap-ecran'),
    st = $('.stage'),
    cv = $('canvas'),
    cx = cv.getContext('2d'),
    says = [...sec.querySelectorAll('.ap-say')];
  ecran.innerHTML = ecrans({ EV, esc, date, prix });
  // Une affiche illisible laisse la couleur de la marque.
  ecran.addEventListener('error', (e) => e.target.remove(), { ...on, capture: true });
  const q$ = (s) => ecran.querySelector(s),
    billets = q$('.ap-billets'),
    billet = q$('.ap-billet'),
    agenda = q$('.ap-agenda'),
    notif = q$('.ap-notif'),
    temps = q$('.ap-temps'),
    doigt = q$('.ap-doigt'),
    un = q$('.ap-talon.un'),
    code = q$('.ap-code canvas').getContext('2d');

  // ---------- Magasins ----------
  const ua = navigator.userAgent,
    os = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : '',
    liens = [...sec.querySelectorAll('a.ap-store')];
  if (os) sec.dataset.os = os;
  else if (liens.length)
    import('qrcode')
      .then(({ default: Q }) => Q.toString(`${location.origin}/app`, { type: 'svg', margin: 0, color: { dark: '#2A060C', light: '#0000' } }))
      .then((svg) => {
        const f = $('.ap-scan');
        f.firstElementChild.innerHTML = svg;
        f.hidden = false;
      })
      .catch(() => {});
  // Au clavier, le bouton touché amène la fin de la section à l'écran.
  if (!calm)
    for (const a of liens)
      a.addEventListener('focus', () => p < 4.3 && scrollTo({ top: sec.offsetTop + sec.offsetHeight - innerHeight, behavior: 'instant' }), on);

  // ---------- QR code du billet ----------
  const codes = [1, 2, 3, 4].map(motif);
  let numero = 0,
    change = -9;
  function dessineCode(k) {
    const a = codes[(numero + 3) % 4],
      b = codes[numero % 4];
    code.clearRect(0, 0, QM * 10, QM * 10);
    code.fillStyle = '#2A060C';
    for (let i = 0; i < a.length; i++) {
      const x = i % QM,
        y = (i / QM) | 0,
        // Le nouveau code arrive en diagonale, module par module.
        m = clamp(k * 2.4 - ((x + y) / (2 * QM)) * 1.4),
        t = a[i] && b[i] ? 1 : a[i] ? 1 - m : b[i] ? m : 0;
      if (t > 0) code.fillRect(x * 10 + 5 - t * 5, y * 10 + 5 - t * 5, t * 10 + (t === 1 ? 0.5 : 0), t * 10 + (t === 1 ? 0.5 : 0));
    }
  }
  dessineCode(1);
  if (calm) return () => {}; // tout est posé d'avance par la feuille de style

  // ---------- Points ----------
  const D = Array.from({ length: N }, (_, i) => {
    const r = (i % 26) / 26;
    return { x: 0, y: 0, vx: 0, vy: 0, s: 0, c: [...ROSE], k: 0.045 + alea(i) / 22, r, u: alea(i, 2) * 2 - 1, ph: alea(i, 3) * 6.28, a: alea(i, 4) * 2 * PI, v: alea(i, 5) };
  });
  const pleins = codes.map((g) => [...g.keys()].filter((i) => g[i]));
  const halo = document.createElement('canvas');
  halo.width = halo.height = 64;
  {
    const h = halo.getContext('2d'),
      g = h.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,226,230,.75)');
    g.addColorStop(0.25, 'rgba(255,147,163,.28)');
    g.addColorStop(1, 'rgba(227,24,55,0)');
    h.fillStyle = g;
    h.fillRect(0, 0, 64, 64);
  }
  let W = 0,
    H = 0,
    dp = 1,
    nar = false,
    pw = 0,
    p = null,
    last = 0,
    forme = -1,
    depuis = 0,
    mx = 0,
    my = 0,
    lx = 0,
    ly = 0;
  st.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      mx = e.clientX / innerWidth - 0.5;
      my = e.clientY / innerHeight - 0.5;
    },
    { ...on, passive: true },
  );

  /** Premier rang, de dos, bras et téléphone levés. */
  function rang(t, a) {
    const n = nar ? 5 : 11,
      u = nar ? W / 5 : W / 10.5,
      bas = H + (1 - a) * H * 0.3;
    for (let j = 0; j < n; j++) {
      const x = (j - (n - 1) / 2) * u + W / 2 + (alea(j, 7) - 0.5) * u * 0.4,
        h = u * (0.62 + alea(j, 8) * 0.35),
        d = j % 2 ? 1 : -1,
        o = Math.sin(t * 1.5 + x * 0.006) * u * 0.13,
        mainX = x + d * u * 0.3 + o,
        mainY = bas - h - u * 0.62;
      cx.fillStyle = cx.strokeStyle = '#0D0103';
      cx.lineCap = 'round';
      cx.lineWidth = u * 0.13;
      cx.beginPath();
      cx.moveTo(x + d * u * 0.24, bas - h * 0.35);
      cx.quadraticCurveTo(x + d * u * 0.42, bas - h * 0.8, mainX, mainY);
      cx.stroke();
      cx.beginPath();
      cx.arc(x, bas - h * 0.72, u * 0.19, 0, 7);
      cx.ellipse(x, bas + u * 0.12, u * 0.36, h * 0.6, 0, 0, 7);
      cx.fill();
      cx.globalCompositeOperation = 'lighter';
      cx.drawImage(halo, mainX - u * 0.6, mainY - u * 0.7, u * 1.2, u * 1.2);
      cx.globalCompositeOperation = 'source-over';
      cx.save();
      cx.translate(mainX, mainY - u * 0.1);
      cx.rotate(o * 0.012);
      cx.fillStyle = '#0D0103';
      cx.beginPath();
      cx.roundRect(-u * 0.095, -u * 0.18, u * 0.19, u * 0.36, u * 0.03);
      cx.fill();
      cx.fillStyle = j % 3 ? '#FFE2E6' : '#E31837';
      cx.beginPath();
      cx.roundRect(-u * 0.078, -u * 0.16, u * 0.156, u * 0.32, u * 0.02);
      cx.fill();
      cx.restore();
    }
    cx.lineCap = 'butt';
  }

  return (now) => {
    const b = sec.getBoundingClientRect();
    if (!b.height || b.top >= innerHeight || b.bottom <= 0) {
      if (p !== null) st.classList.remove('vit');
      p = null;
      last = 0;
      return;
    }
    if (st.clientWidth !== W || st.clientHeight !== H) {
      W = st.clientWidth;
      H = st.clientHeight;
      nar = W <= 900;
      dp = Math.min(nar ? 2 : 1.5, devicePixelRatio || 1);
      cv.width = W * dp;
      cv.height = H * dp;
      pw = nar ? Math.min(W * 0.62, H * 0.32) : Math.min(W * 0.25, H * 0.395);
      tel.style.width = pw + 'px';
    }
    const dt = Math.min(0.04, last ? now - last : 0.016),
      f60 = dt * 60,
      but = b.top > 0 ? -b.top / innerHeight : clamp(-b.top / (b.height - innerHeight)) * 5,
      neuf = p === null;
    last = now;
    p = neuf ? but : p + (but - p) * Math.min(1, 0.1 * f60);
    if (Math.abs(but - p) < 0.0004) p = but;
    if (neuf) st.classList.add('vit');
    const t = now;
    says.forEach((s, i) => {
      const [a, c, d, e] = Z[i],
        I = seg(p, a, c),
        O = seg(p, d, e);
      s.style.opacity = I * (1 - O);
      s.style.pointerEvents = I * (1 - O) > 0.6 ? 'auto' : 'none';
      s.style.transform = `translateY(${(1 - I) * 60 - O * 60}px)`;
    });

    // ---------- Téléphone ----------
    const ph = pw * RATIO,
      fin = seg(p, 3.98, 4.5),
      leve = seg(p, 0.12, 1.05),
      sonne = p > 3.12 && p < 3.95 ? Math.max(0, Math.sin(t * 2.2)) ** 6 * Math.sin(t * 46) : 0,
      px = nar ? W / 2 : W * 0.71,
      py = (nar ? H * (0.43 + 0.05 * fin) + ph / 2 : H * 0.535) + (1 - leve) * H * 1.02 + Math.sin(t * 1.1) * 5;
    lx += (mx - lx) * Math.min(1, 0.07 * f60);
    ly += (my - ly) * Math.min(1, 0.07 * f60);
    const ry = -34 * (1 - leve) + 17 * seg(p, 0.7, 1.3) - 30 * seg(p, 1.8, 2.25) + 25 * seg(p, 2.8, 3.2) - 26 * fin + Math.sin(t * 0.7) * 3 + lx * 16,
      rx = 26 * (1 - leve) + 5 - ly * 10,
      rz = -8 * (1 - leve) + 3 * seg(p, 0.7, 1.3) - 6 * seg(p, 1.8, 2.25) + 5 * seg(p, 2.8, 3.2) + 1 * fin + sonne * 1.6;
    tel.style.transform = `translate3d(${px - pw / 2}px,${py - ph / 2}px,0) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)`;
    tel.style.setProperty('--lx', `${50 - ry * 2.4}%`);
    // Le doigt touche le billet, qui s'ouvre ; à la fin, l'app revient à l'agenda.
    const touche = seg(p, 1.0, 1.14) * (1 - seg(p, 1.2, 1.28)),
      ouvre = seg(p, 1.2, 1.42);
    doigt.style.opacity = touche;
    doigt.style.transform = `scale(${1.8 - touche * 0.8})`;
    un.style.transform = `scale(${1 - touche * 0.045})`;
    billet.style.transform = `translateY(${(1 - ouvre) * 101}%)`;
    billets.style.transform = `scale(${1 - ouvre * 0.07})`;
    agenda.style.transform = `translateX(${(1 - fin) * 101}%)`;
    billet.style.visibility = ouvre > 0 && fin < 1 ? 'visible' : 'hidden';
    billets.style.visibility = ouvre < 1 ? 'visible' : 'hidden';
    agenda.style.visibility = fin > 0 ? 'visible' : 'hidden';
    ecran.classList.toggle('coupe', p > 1.45 && p < 2.02);
    const nt = seg(p, 3.06, 3.22) * (1 - seg(p, 3.86, 3.98));
    notif.style.transform = `translateY(${(nt - 1) * 190}%)`;
    notif.style.visibility = nt > 0 ? 'visible' : 'hidden';
    // Le code tourne, plus vite que dans l'app pour qu'on le voie changer.
    const tourne = p > 1.98 && p < 3.02;
    if (tourne && now - change > 3.2) {
      numero++;
      change = now;
    }
    const kc = (now - change) / 0.9;
    if (kc < 1.1) dessineCode(clamp(kc));
    temps.style.transform = `scaleX(${tourne ? 1 - clamp((now - change) / 3.2) : 0.62})`;

    // ---------- Fond ----------
    cx.setTransform(dp, 0, 0, dp, 0, 0);
    cx.fillStyle = '#1C0408';
    cx.fillRect(0, 0, W, H);
    const lum = cx.createRadialGradient(px, H * 0.5, 0, px, H * 0.5, Math.max(W, H) * 0.6);
    lum.addColorStop(0, `rgba(227,24,55,${0.16 + 0.24 * leve})`);
    lum.addColorStop(1, 'rgba(227,24,55,0)');
    cx.fillStyle = lum;
    cx.fillRect(0, 0, W, H);
    if (fin > 0) {
      cx.fillStyle = '#E31837';
      cx.beginPath();
      cx.arc(px, py, fin * Math.hypot(W, H), 0, 7);
      cx.fill();
    }

    // ---------- Points : foule, réseau qui lâche, code, ondes, disque ----------
    const F0 = p < 0.86 ? 0 : p < 1.42 ? 1 : p < 1.98 ? 2 : p < 3.0 ? 3 : p < 3.95 ? 4 : 5;
    let choc = 0;
    if (F0 !== forme) {
      if (forme >= 0 && !neuf) choc = F0 === 2 ? 0.1 : 0.35;
      forme = F0;
      depuis = 0;
    }
    depuis += dt;
    const R = Math.min(ph * 0.5, W * 0.62),
      cote = Math.min(ph * 1.02, W * 1.25),
      cell = cote / QM,
      gy = nar ? H * 0.43 + ph * 0.45 : H * 0.535,
      plein = pleins[numero % 4],
      cd = Math.cos(-0.12),
      sd = Math.sin(-0.12),
      dm = Math.pow(0.78, f60),
      colle = (F0 === 0 || F0 === 4 || F0 === 5) && depuis > 0.7 ? 0.5 : 0;
    for (let i = 0; i < N; i++) {
      const q = D[i];
      let x,
        y,
        s,
        c,
        al = 1,
        saute = false;
      if (F0 === 0) {
        // Des rangs de téléphones allumés qui se balancent ensemble.
        const k = 0.16 + q.r * q.r * 0.84;
        x = W / 2 + q.u * W * (0.55 + k * 0.4) + Math.sin(t * 1.5 + q.u * 4 + q.r * 2) * 26 * k;
        y = H * (0.4 + k * 0.46) + Math.sin(q.ph) * 16 * k + Math.cos(t * 3 + q.u * 8) * 3 * k;
        s = 0.8 + k * 3.4;
        c = i % 5 ? (i % 3 ? WHITE : ROSE) : RED;
        al = 0.55 + 0.45 * Math.sin(t * 1.3 + q.ph) ** 2;
      } else if (F0 === 1 || F0 === 4 || F0 === 5) {
        const n = i % 7;
        let r;
        if (F0 === 4) {
          // Une onde part du téléphone à chaque sonnerie.
          const u = (n / 7 + t * 0.16) % 1;
          r = R * (0.5 + u * 1.7);
          al = Math.sin(u * PI) * 0.95;
          saute = u < 0.03;
          s = 1.3 + (1 - u) * 1.8;
          c = n % 2 ? WHITE : ROSE;
        } else {
          r = R * (0.62 + n * 0.23) * (1 + Math.sin(t * 1.9 - n * 0.6) * 0.02);
          s = F0 === 5 ? 2.6 - n * 0.14 : 2.2;
          c = F0 === 5 ? WHITE : n % 2 ? RED : ROSE;
          al = F0 === 5 ? 0.62 - n * 0.055 : 0.9;
        }
        const a = q.a + t * (n % 2 ? 0.09 : -0.07);
        x = px + Math.cos(a) * r;
        y = gy + Math.sin(a) * r;
      } else if (F0 === 2) {
        // Plus de réseau : les ondes s'éteignent et tombent, le téléphone reste allumé.
        x = W * ((i * 0.61803) % 1);
        y = H - 3 - q.v * q.v * H * 0.07;
        s = 2.3;
        c = ETEINT;
      } else {
        const m = plein[i % plein.length],
          X = ((m % QM) - QM / 2 + 0.5) * cell,
          Y = (((m / QM) | 0) - QM / 2 + 0.5) * cell;
        x = px + X * cd - Y * sd;
        y = gy + X * sd + Y * cd;
        s = cell * 0.4;
        c = i % 4 ? RED : ROSE;
        al = 0.5;
      }
      if (neuf || saute) {
        q.x = x;
        q.y = y;
        q.vx = q.vy = 0;
        if (neuf) {
          q.s = s;
          q.c = [...c];
        }
      } else {
        if (choc) {
          const v = choc * (6 + q.v * 18);
          q.vx += Math.cos(q.ph) * v;
          q.vy += Math.sin(q.ph) * v;
        }
        const kk = q.k * (F0 === 2 ? 0.5 : 1.2) * f60;
        q.vx = (q.vx + (x - q.x) * (F0 === 2 ? kk * 0.25 : kk)) * dm;
        q.vy = (q.vy + (y - q.y) * kk) * dm;
        q.x += q.vx * f60 + (x - q.x) * colle;
        q.y += q.vy * f60 + (y - q.y) * colle;
        const m = Math.min(1, 0.13 * f60);
        q.s += (s - q.s) * m;
        for (let k = 0; k < 3; k++) q.c[k] += (c[k] - q.c[k]) * m;
      }
      if (q.s < 0.2 || q.x < -20 || q.x > W + 20 || q.y < -20 || q.y > H + 20) continue;
      // Les ondes passent autour du texte, jamais dessous.
      if (F0 && F0 !== 2) al *= nar ? clamp((q.y - 262) / 50) : clamp((q.x - W * 0.44) / (W * 0.1));
      if (al < 0.01) continue;
      cx.globalAlpha = al;
      cx.fillStyle = `rgb(${q.c[0] | 0},${q.c[1] | 0},${q.c[2] | 0})`;
      if (F0 === 0) {
        if (q.r > 0.5) cx.drawImage(halo, q.x - q.s * 5, q.y - q.s * 5, q.s * 10, q.s * 10);
        cx.fillRect(q.x - q.s * 0.55, q.y - q.s, q.s * 1.1, q.s * 2);
      } else if (F0 === 3) cx.fillRect(q.x - q.s, q.y - q.s, q.s * 2, q.s * 2);
      else {
        cx.beginPath();
        cx.arc(q.x, q.y, q.s, 0, 7);
        cx.fill();
      }
    }
    cx.globalAlpha = 1;
    const foule = 1 - seg(p, 0.5, 1.0);
    if (foule > 0) rang(t, foule);
  };
}
