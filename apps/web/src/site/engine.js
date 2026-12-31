/* eslint-disable @typescript-eslint/no-unused-expressions, @typescript-eslint/no-unused-vars */
// Moteur de la maquette C validée (maquettes/c3/app.js), alimenté par les vrais événements.
// Le rendu et les animations sont volontairement identiques : ne pas les modifier sans accord.
import { send } from '@/gestion/client';
import { TEXTES_VISIBLES } from '@/textes/societe';
import { entree } from './entree.js';
import { Hall } from './hall.js';
import { telecharger } from './telecharger.js';
import { brancherSuivi, choix, details, fini, MOYENS, suivi as suiviTranches, verse, verser } from './tranches.js';
import { arrivee, brancherPartage, brancherPromo, codePromo, lienAgenda, lienCarte, partage, prevenir, venuDe } from './vendre.js';
import { reventes, vendus } from './revente.js';
import { brancherAssurance, carteAssurance, rembourses } from './assurance.js';
import { pied, vedette } from './vedette.js';

/**
 * Démarre le site dans `root` et renvoie la fonction qui l'arrête.
 * @param {HTMLElement} root
 * @param {import('@/lib/api').SiteData} data
 */
export function startSite(root, { events: data, options, order }) {
  arrivee();
  const shell = root.innerHTML,
    stopper = new AbortController(),
    on = { signal: stopper.signal };
  const heure = (iso) => iso.slice(11, 16).replace(':', ' h '); // Abidjan vit à l'heure UTC
  const EV = data.map((e) => ({
    slug: e.slug,
    n: e.title,
    g: e.category,
    d: e.startsAt.slice(0, 10),
    h: heure(e.startsAt),
    o: heure(e.doorsAt),
    l: `${e.venueName}, ${e.commune}`,
    p: e.ticketTypes.map((t) => t.priceXof),
    c: e.ticketTypes.map((t) => t.name),
    fois: e.ticketTypes.map((t) => t.instalments),
    col: e.ticketTypes.map((t) => t.color),
    plan: e.plan,
    zones: e.zones,
    libre: e.plan.placement === 'libre', // places non numérotées, une zone par catégorie
    ferme: !e.salesOpen,
    annule: e.cancelled || '', // la raison : sa page reste, mais il quitte l'affiche
    x: e.description,
    org: e.organization,
    src: `/api/covers/${e.coverFile}`,
    iw: e.coverWidth,
    ih: e.coverHeight,
  }));
  const HERO = () => EV.map((_, i) => i).filter((i) => (i < 5 || EV[i].mine) && !EV[i].annule); // le hero est dessiné pour cinq onglets
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  // Moyens actifs, choisis par le super admin.
  const WAYS = options.methods,
    PAY = WAYS.map((m) => [esc(m.name), '#E31837', '#FFFFFF']);
  // Dans « Mes versements », les mêmes noms qu'ici.
  WAYS.forEach((m) => (MOYENS[m.code] = m.name));
  const LOGOS = WAYS.every((m) => m.showLabel === false);
  // Le logo choisi par le super admin, sinon une pastille aux couleurs de l'opérateur, dessinée ici.
  const BRAND = {
    orange: ['#FF7900', '#FFFFFF', 'OM'],
    mtn: ['#FFCC00', '#000000', 'MTN'],
    moov: ['#0A6EBD', '#FFFFFF', 'Moov'],
    wave: ['#1DC8FF', '#0B2A3A', 'Wave'],
  };
  const CARD =
    '<svg viewBox="0 0 28 20" aria-hidden="true"><rect x="1" y="1" width="26" height="18" rx="3" fill="#1F2937"/><rect x="1" y="5" width="26" height="4" fill="#9CA3AF"/><rect x="4" y="13" width="8" height="2" rx="1" fill="#E5E7EB"/></svg>';
  const mark = (m) =>
    m.logoFile
      ? `<img class="mark" src="/api/payments/logos/${m.logoFile}" alt="">`
      : m.code === 'card'
        ? `<b class="mark carte" aria-hidden="true">${CARD}</b>`
        : `<b class="mark" aria-hidden="true" style="background:${(BRAND[m.code] || ['#E31837', '#FFFFFF'])[0]};color:${(BRAND[m.code] || ['#E31837', '#FFFFFF'])[1]}">${(BRAND[m.code] || [])[2] || esc(m.name)}</b>`;
  const FEE = options.feeXof,
    PI = Math.PI;
  const $ = (s, r = document) => r.querySelector(s),
    $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches,
    smooth = calm ? 'auto' : 'smooth';
  const clamp = (v) => Math.min(1, Math.max(0, v)),
    seg = (p, a, b) => {
      const x = clamp((p - a) / (b - a));
      return x * x * (3 - 2 * x);
    },
    lerp = (a, b, k) => a + (b - a) * k;
  const F = (n) => n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0') + '\u00a0F';
  const date = (e, o = { weekday: 'long', day: 'numeric', month: 'long' }) => {
    const [y, m, d] = e.d.split('-');
    return new Date(y, m - 1, d).toLocaleDateString('fr-FR', o);
  };
  const ville = (e) => e.l.split(', ').pop();
  const S = { e: 0, seats: [], pay: 0, tel: '', mail: '', promo: '', end: 0, done: false, order: null, tranche: false, verse: 0 };
  let page = '',
    hall = null;
  const loops = {};
  const total = () => {
      const n = S.seats.reduce((n, s) => n + EV[S.e].p[s.cat], 0);
      return n && n + FEE;
    },
    label = (s) => place(s.id),
    vueDe = (s) => (s.debout ? `Vue depuis la zone ${s.b.nom ?? s.b.id}` : `Vue du bloc ${s.b.id}, rang ${s.row}`);
  const laSalle = () => (hall && hall.ei === S.e ? hall : (hall = occupe(salle(S.e))));
  // Places réellement prises, par événement. La foule du hero, elle, reste un décor.
  const PRISES = new Map();
  const occupe = (h) => {
    const e = EV[h.ei];
    if (e.mine) return h; // affiche à l'essai : salle fictive
    const pris = PRISES.get(e.slug),
      o = S.order,
      moi = o?.status === 'pending' && o.event === e.slug ? o.seats.map((s) => s.id) : [];
    if (e.libre) {
      // Le dessin est réduit : ses places vides suivent la part réelle de places restantes.
      for (const b of h.B) {
        b.free = (pris?.[b.id] ?? b.cap) + (pris ? moi.filter((id) => laZone(id) === b.id).length : 0);
        const vides = Math.max(Math.min(8, b.free), Math.round((b.seats.length * b.free) / b.cap));
        [...b.seats]
          .sort((s, q) => S.seats.includes(q) - S.seats.includes(s) || s.ph - q.ph)
          .forEach((s, i) => (s.sold = i >= vides));
      }
      return h;
    }
    for (const s of h.S) s.sold = s.off || (!!pris?.has(s.id) && !moi.includes(s.id));
    for (const b of h.B) b.free = b.seats.filter((s) => !s.sold).length;
    return h;
  };
  /** Billets rendus par des spectateurs, sur la page de l'événement et celle des places. */
  function revente() {
    const e = EV[S.e],
      o = S.order;
    if (e.mine || e.annule) return;
    return reventes($(page === 'places' ? '#reventes' : '#revente'), e.slug, {
      F,
      gardee: o?.resale && o.status === 'pending' && o.event === e.slug && S.end > Date.now() ? o : null,
      suite: () => nav('paiement'),
      prendre: async (id) => {
        S.tranche = false;
        S.verse = 0;
        S.promo = '';
        commande(await send(`/events/${e.slug}/resales/${id}/order`, 'POST', { replaces: S.order?.status === 'pending' ? S.order.token : undefined }));
        nav('paiement');
      },
    });
  }
  async function actualise(i) {
    const e = EV[i];
    if (e.mine) return;
    const { taken, left } = await send(`/events/${e.slug}/seats`, 'GET');
    PRISES.set(e.slug, left ?? new Set(taken));
    if (hall?.ei !== i) return;
    occupe(hall);
    if (page === 'evenement') libres();
    if (page !== 'places') return;
    const n = S.seats.length;
    S.seats = S.seats.filter((s) => !s.sold);
    side();
    hint(S.seats.length < n ? 'Une de vos places vient d’être prise. Choisissez-en une autre.' : '');
  }
  const libres = () => {
    if (EV[S.e].annule) return;
    if (EV[S.e].ferme) {
      if (!EV[S.e].mine) prevenir($('#attendre'), EV[S.e], S.mail);
      return ($('#libres').textContent = 'La vente est fermée pour le moment.');
    }
    const n = laSalle().B.reduce((n, b) => n + b.free, 0);
    if (!n && !EV[S.e].mine) prevenir($('#attendre'), EV[S.e], S.mail);
    $('#attendre').hidden = n > 0;
    $('#libres').textContent = !n ? 'Complet' : `${n} place${n > 1 ? 's' : ''} libre${n > 1 ? 's' : ''}`;
  };
  const laZone = (id) => id.split('/')[0];
  const DESSIN = 1500; // places dessinées au plus quand elles ne sont pas numérotées
  function salle(i) {
    const { plan, zones, col, libre, c } = EV[i];
    if (!libre) return Hall.make(i, { plan, zones, colors: col });
    const B = plan.rings.flatMap((r) => r.blocks),
      k = Math.min(1, DESSIN / B.reduce((n, b) => n + b.capacity, 0)),
      rings = B.map((b) => ({
        blocks: [{ id: b.id, capacity: Math.min(b.capacity, Math.max(24, Math.round(b.capacity * k))) }],
      })),
      h = Hall.make(i, { plan: { rings }, zones, colors: col });
    h.B.forEach((b, j) => Object.assign(b, { nom: c[j], cap: B[j].capacity, free: B[j].capacity }));
    return h;
  }
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)),
    css = (c) => `rgb(${c.map((v) => Math.round(v)).join(',')})`;

  // ---------- Affiches et couleurs de la marque ----------
  const RED = [227, 24, 55],
    WHITE = [255, 255, 255],
    WINE = [42, 6, 12],
    ROSE = [255, 147, 163],
    LUM = ['#FF6B80', '#FFFFFF'],
    ROUGE = '--field:#E31837;--hi:#fff;--acc:#FFAAB6';
  async function prepare(e) {
    const im = new Image();
    im.src = e.src;
    await im.decode();
    e.iw = im.naturalWidth;
    e.ih = im.naturalHeight;
    const k = Math.min(1, 1100 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, im.naturalWidth * k);
    c.height = Math.max(1, im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    e.img = c;
    e.q = c.width / c.height;
    // grille de couleurs pour la mosaïque
    const gh = Math.round(Math.sqrt(N / e.q)),
      gw = Math.floor(N / gh),
      m = document.createElement('canvas');
    m.width = gw;
    m.height = gh;
    const x = m.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, 0, 0, gw, gh);
    const px = x.getImageData(0, 0, gw, gh).data;
    e.gw = gw;
    e.gh = gh;
    e.px = Array.from({ length: gw * gh }, (_, i) => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]);
  }
  function dress(e) {
    // charte : rouge et blanc du logo, en alternance d'un événement à l'autre
    const pair = (e.pos ?? EV.indexOf(e)) % 2 === 0;
    e.field = pair ? RED : WHITE;
    e.ink = pair ? WHITE : RED;
    e.acc = pair ? [255, 170, 182] : [255, 147, 163];
    e.deep = pair ? [158, 12, 34] : [250, 208, 214];
  }
  EV.forEach(dress);
  // Une affiche illisible ne doit pas bloquer le site : fond uni à la place.
  const ready = (e) =>
    e.img
      ? null
      : (e.wait ??= prepare(e).catch(() => {
          const c = document.createElement('canvas');
          c.width = 800;
          c.height = 1000;
          const x = c.getContext('2d');
          x.fillStyle = '#E31837';
          x.fillRect(0, 0, 800, 1000);
          e.src = c.toDataURL();
          return prepare(e);
        }));
  const cover = (i, c = '') =>
    `<img class="cov ${c}" src="${esc(EV[i].src)}" alt="Affiche ${esc(EV[i].n)}" width="${EV[i].iw}" height="${EV[i].ih}"${i > 4 ? ' loading="lazy"' : ''}>`;
  const vars = (e) => `--field:${css(e.field)};--hi:${css(e.ink)};--acc:${css(e.acc)}`;

  // QR décoratif : non scannable
  const QN = 25,
    qr = (() => {
      let s = 88;
      const r = () => (s = (s * 16807) % 2147483647) / 2147483647,
        q = [];
      for (let y = 0; y < QN; y++)
        for (let x = 0; x < QN; x++) {
          const k = r() > 0.52;
          let v = -1;
          for (const [a, b] of [
            [0, 0],
            [QN - 7, 0],
            [0, QN - 7],
          ]) {
            const i = x - a,
              j = y - b;
            if (i >= -1 && i < 8 && j >= -1 && j < 8)
              v =
                i < 0 || j < 0 || i > 6 || j > 6
                  ? 0
                  : Math.max(Math.abs(i - 3), Math.abs(j - 3)) === 2
                    ? 0
                    : 1;
          }
          if (v === 1 || (v < 0 && k)) q.push([x, y]);
        }
      return q;
    })();
  /** `mot` remplace le QR code, qui ne s'affiche que sur le téléphone porteur du billet. */
  const ticket = (i, seat, code, mot, porte) => {
    const e = EV[i];
    return `<div class="ticket"><div class="tk-img">${cover(i)}</div><div class="tk-b"><strong>${esc(e.n)}</strong><span>${date(e, { day: 'numeric', month: 'long' })}, ${e.h}<br>${esc(e.l)}</span><b>${seat}${porte ? `<small>${esc(porte)}</small>` : ''}</b></div><div class="tk-qr">${mot ? `<p>${mot}</p></div></div>` : `<svg viewBox="0 0 ${QN} ${QN}" shape-rendering="crispEdges" role="img" aria-label="${code ? 'QR code du billet' : 'QR code de démonstration'}"><path fill="currentColor" d="${code || qr.map(([x, y]) => `M${x} ${y}h1v1h-1Z`).join('')}"/></svg></div></div>`}`;
  };

  // ---------- Hero et récit ----------
  const N = 1800;
  let act = 0,
    G = null;
  const D = Array.from({ length: N }, (_, i) => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    s: 0,
    c: [255, 255, 255],
    q: 0,
    k: 0.04 + ((i * 37) % 100) / 2200,
  }));
  // découpe un nom quelconque en 1 à 3 lignes, au plus grand corps possible
  function fitTitle(name, w, h) {
    const W = name.trim().replace(/-/g, '- ').split(/\s+/).slice(0, 9),
      n = W.length;
    let best = { fs: 0 };
    for (let m = 0; m < 1 << (n - 1); m++) {
      const L = [W[0]];
      for (let i = 1; i < n; i++)
        (m >> (i - 1)) & 1
          ? L.push(W[i])
          : (L[L.length - 1] += (L[L.length - 1].endsWith('-') ? '' : ' ') + W[i]);
      if (L.length > 3) continue;
      const fs = Math.min(w / (Math.max(...L.map((l) => l.length)) * 0.545), h / (L.length * 0.92));
      if (fs > best.fs) best = { fs, L };
    }
    return best;
  }
  const shapes = {}; // nuages de points d'après un dessin
  function cloud(key, w, h, draw) {
    if (shapes[key]) return shapes[key];
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    draw(x);
    const d = x.getImageData(0, 0, w, h).data,
      a = [];
    for (let j = 0; j < h; j += 2)
      for (let i = 0; i < w; i += 2) if (d[(j * w + i) * 4 + 3] > 130) a.push([i, j]);
    let s = 7;
    for (let i = a.length - 1; i > 0; i--) {
      s = (s * 16807) % 2147483647;
      const j = s % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    const cell = Math.sqrt((a.length * 4) / N),
      grid = new Set(),
      o = [],
      rest = [];
    for (const p of a) {
      const g = Math.floor(p[0] / cell) + '_' + Math.floor(p[1] / cell);
      if (o.length < N && !grid.has(g)) {
        grid.add(g);
        o.push(p);
      } else rest.push(p);
    }
    while (o.length < N && rest.length) o.push(rest.pop());
    while (o.length < N) o.push(o[o.length % 7] || [0, 0]);
    return (shapes[key] = { p: o, cell });
  }

  function home() {
    const sec = $('#recit'),
      st = $('.stage'),
      cv = $('#pts'),
      cx = cv.getContext('2d'),
      fonds = $('.fonds'),
      hero = $('.hero'),
      titre = $('.titre'),
      says = $$('.say', sec),
      ops = $('.ops'),
      bil = $('.bil');
    const L = ['nuit', 'jour', 'finale'].reduce((o, k) => ((o[k] = $('.l-' + k)), o), {});
    const suite = entree($('#entree'), { cloud, qr, QN, calm });
    let W = 0,
      H = 0,
      dp = 1,
      nar = false,
      hc,
      box,
      p = 0,
      last = 0,
      clock = 0,
      age = 0,
      paused = calm,
      kick = 0,
      lastF = -1,
      fAge = 0,
      mx = -1,
      my = -1,
      tx = 0,
      ty = 0,
      first = true;
    ops.innerHTML = (
      PAY.length
        ? PAY
        : ['Orange Money', 'MTN MoMo', 'Moov Money', 'Wave'].map((n) => [n, '#E31837', '#FFFFFF'])
    )
      .map(([n, c, k]) => `<li style="--c:${c};--k:${k}">${n}</li>`)
      .join('');
    const pause = $('#pause'),
      icon = () => {
        pause.innerHTML = paused
          ? '<svg viewBox="0 0 16 16"><path d="M4 2l10 6-10 6Z"/></svg>'
          : '<svg viewBox="0 0 16 16"><path d="M3 2h3.500v12H3ZM9.500 2H13v12H9.500Z"/></svg>';
        pause.setAttribute('aria-label', paused ? 'Lancer le défilement' : 'Mettre en pause');
      };
    function tabs() {
      $('.tabs div').innerHTML = HERO()
        .map((i) => [EV[i], i])
        .map(([e, i]) => `<button data-hero="${i}" aria-label="${esc(e.n)}">${esc(e.n)}</button>`)
        .join('');
      $$('[data-hero]').forEach((b) => (b.onclick = () => set(+b.dataset.hero)));
    }
    pause.onclick = () => {
      paused = !paused;
      icon();
    };
    icon();
    tabs();
    function layout() {
      const e = EV[act],
        bw = nar ? W * 0.8 : W * 0.4,
        bh = nar ? H * 0.335 : H * 0.6,
        k = Math.min(bw / e.q, bh);
      box = { w: k * e.q, h: k, x: nar ? W / 2 : W * 0.725, y: nar ? 72 + H * 0.17 : H * 0.475 };
    }
    function size() {
      if (st.clientWidth === W && st.clientHeight === H) return;
      W = st.clientWidth;
      H = st.clientHeight;
      if (!W) return;
      dp = Math.min(2, devicePixelRatio || 1);
      cv.width = W * dp;
      cv.height = H * dp;
      nar = W <= 900;
      for (const k in shapes) delete shapes[k];
      layout();
      if (!first) title();
    }
    function title(anim) {
      const e = EV[act],
        f = fitTitle(e.n, nar ? W - 36 : W * 0.47, nar ? H * 0.27 : H * 0.5),
        fs = Math.min(f.fs, 210);
      $$('.out', titre).forEach((x) => x.remove());
      const old = $('.mots', titre);
      if (old) {
        if (anim) {
          old.classList.add('out');
          setTimeout(() => old.remove(), 650);
        } else old.remove();
      }
      let n = 0;
      const m = document.createElement('div');
      m.className = 'mots';
      m.style.fontSize = fs + 'px';
      m.setAttribute('role', 'img');
      m.setAttribute('aria-label', e.n);
      m.innerHTML = f.L.map(
        (l) =>
          `<span class="lg">${[...l].map((c) => `<i style="--n:${anim ? n++ : -9}">${c === ' ' ? '&nbsp;' : esc(c)}</i>`).join('')}</span>`,
      ).join('');
      titre.append(m);
    }
    function set(i, init) {
      if (!EV[i].img) {
        ready(EV[i]).then(() => set(i, init));
        return;
      }
      if (i === act && !init) {
        clock = 0;
        return;
      }
      act = i;
      clock = 0;
      age = 0;
      kick = init ? 0 : 1;
      const e = EV[i];
      G = Hall.make(i); // le récit garde la salle de la maquette
      layout();
      document.body.style.cssText = vars(e);
      const f = document.createElement('div');
      f.className = 'fond';
      f.style.background = css(e.field);
      fonds.append(f);
      const done = () => {
        while (f.parentNode && fonds.firstChild !== f) fonds.firstChild.remove();
      };
      if (calm) done();
      else {
        const o = `${box.x}px ${box.y}px`;
        f.animate(
          [{ clipPath: `circle(0px at ${o})` }, { clipPath: `circle(${Math.hypot(W, H)}px at ${o})` }],
          { duration: init ? 1200 : 900, easing: 'cubic-bezier(.65,0,.2,1)' },
        ).onfinish = done;
      }
      title(true);
      $('.quand').textContent = `${date(e)}, ${ville(e)}`;
      $('#voir').dataset.ev = $('#fin').dataset.ev = $('#entrer').dataset.ev = i;
      L.finale.style.background = css(RED);
      suite.billet((bil.innerHTML = ticket(i, 'Bloc H, rang 3, siège 6')));
      $$('[data-hero]').forEach((b) => {
        const k = +b.dataset.hero;
        b.classList.toggle('on', k === i);
        b.style.setProperty('--w', k < i ? 1 : 0);
      });
    }
    st.addEventListener(
      'pointermove',
      (e) => {
        mx = e.clientX;
        my = e.clientY;
      },
      { passive: true },
    );
    st.addEventListener('pointerleave', () => {
      mx = my = -1;
    });
    const Z = [
      [0.62, 0.95, 1.45, 1.62],
      [1.66, 1.86, 2.25, 2.4],
      [2.5, 2.75, 3.3, 3.42],
      [3.5, 3.75, 9, 10],
    ];
    const goal = () => clamp(-sec.getBoundingClientRect().top / (sec.offsetHeight - innerHeight)) * 4;

    loops.accueil = (now) => {
      size();
      if (!W) return;
      if (first) {
        set(act, true);
        first = false;
        D.forEach((d, i) => {
          d.x = box.x + Math.cos(i) * W * 0.7;
          d.y = box.y + Math.sin(i * 1.7) * H * 0.8;
        });
        p = goal();
      }
      const dt = Math.min(0.04, last ? now - last : 0.016),
        f60 = dt * 60,
        t = calm ? 1 : now;
      last = now;
      age += dt;
      const gp = goal();
      p += (gp - p) * (calm ? 1 : Math.min(1, 0.1 * f60));
      if (Math.abs(gp - p) < 0.0004) p = gp;
      const entrant = suite.dessine(now, EV[act]);
      if (sec.getBoundingClientRect().bottom < 40) {
        document.body.classList.remove('surcouleur');
        track(3 + entrant);
        return;
      }
      const e = EV[act],
        R = Math.hypot(W, H);
      track(seg(p, 0.7, 1.1) + seg(p, 2.35, 2.65) + seg(p, 3.35, 3.6));
      if (p < 0.1 && !paused) {
        clock += dt;
        if (clock > 7 && HERO().every((i) => EV[i].img)) {
          const h = HERO();
          set(h[(h.indexOf(act) + 1) % h.length]);
        }
      }
      $(`[data-hero="${act}"]`)?.style.setProperty('--w', paused ? 1 : clamp(clock / 7));
      // fonds de scène
      const cir = (el, k, x, y) => {
          el.style.visibility = k <= 0 ? 'hidden' : 'visible';
          el.style.clipPath = k >= 1 ? 'none' : `circle(${k * R}px at ${x}px ${y}px)`;
        },
        night = seg(p, 0.22, 0.75),
        day = seg(p, 2.42, 2.8),
        fin = seg(p, 3.36, 3.72);
      cir(L.nuit, night, box.x, box.y);
      cir(L.jour, day, W / 2, H * 0.5);
      cir(L.finale, fin, W / 2, H * 0.5);
      document.body.classList.toggle('surcouleur', p < 0.42 || p > 3.52);
      document.body.classList.toggle('nuit', p >= 0.42 && p < 2.6);
      const ho = 1 - seg(p, 0.08, 0.34),
        sl = seg(p, 0, 0.4) * W * 0.35;
      hero.style.opacity = ho;
      hero.style.visibility = ho < 0.02 ? 'hidden' : 'visible';
      $$('.mots:not(.out) .lg', titre).forEach(
        (l, i) => (l.style.transform = sl ? `translateX(${(i % 2 ? 1 : -1) * sl}px)` : ''),
      );
      says.forEach((s, i) => {
        const [a, b, c, d] = Z[i],
          I = seg(p, a, b),
          O = seg(p, c, d),
          o = I * (1 - O);
        s.style.opacity = o;
        s.style.visibility = o < 0.02 ? 'hidden' : 'visible';
        s.style.transform = `translateY(${(1 - I) * 60 - O * 60}px)`;
      });

      // caméra : plan large, survol, puis on s'assoit
      const me = G.B[7].seats.find((s) => s.row === 3 && s.num === 6) || G.B[7].seats[20];
      me.sold = false;
      const cx0 = W / 2,
        cy0 = nar ? H * 0.56 : H * 0.54,
        sw = calm ? 0 : Math.sin(t * 0.25) * 0.06,
        a = Hall.cams.face(W, H),
        b = Hall.cams.vue(W, H, -0.55 + seg(p, 0.9, 1.7) * 0.7 + sw, nar ? 1 : 1.08),
        c = Hall.cams.bloc(G.B[7], W, H),
        d = Hall.cams.siege(me, W, H);
      let cam = Hall.mix(a, b, seg(p, 0.55, 1.15));
      cam = Hall.mix(cam, c, seg(p, 1.35, 1.72));
      cam = Hall.mix(cam, d, seg(p, 1.78, 2.2));
      const P = Hall.projector(cam, cx0, cy0);
      cx.setTransform(dp, 0, 0, dp, 0, 0);
      cx.clearRect(0, 0, W, H);
      const hallA = seg(p, 0.5, 0.85) * (1 - seg(p, 2.42, 2.62)),
        cols = LUM;
      if (hallA > 0.01) Hall.stage(cx, P, e.img, t, cols, hallA, false);
      const F0 = p < 0.5 ? 0 : p < 2.46 ? 1 : p < 3.12 ? 2 : p < 3.4 ? 3 : 4;
      if (F0 !== lastF) {
        if (lastF >= 0 && !calm) kick = Math.max(kick, F0 === 1 ? 0.2 : 0.5);
        lastF = F0;
        fAge = 0;
      }
      fAge += dt;

      // l'affiche : tableau incliné dans le hero, puis écran de la salle
      const wx = mx < 0 ? Math.sin(t * 0.6) * 0.3 : (mx / W - 0.5) * 0.75,
        wy = mx < 0 ? Math.cos(t * 0.5) * 0.16 : (my / H - 0.5) * -0.55;
      tx += (wx - tx) * 0.07;
      ty += (wy - ty) * 0.07;
      const sx = Math.sin(tx),
        kx = Math.cos(tx),
        sy = Math.sin(ty),
        ky = Math.cos(ty),
        g = seg(p, 0.14, 0.95),
        sb = Hall.screenBox(e.img),
        fl = calm ? 0 : Math.sin(t * 1.1) * 7;
      const surf = (u, v) => {
        const X = (u - 0.5) * box.w,
          Y = (v - 0.5) * box.h,
          z = (X * sx + Y * sy) / 1500,
          k = 1 / (1 - z),
          q = [box.x + X * kx * k, box.y + fl + Y * ky * k];
        if (g <= 0) return q;
        const r = P((u - 0.5) * sb.w, sb.y + (1 - v) * sb.h, Hall.SC.z);
        return [lerp(q[0], r[0], g), lerp(q[1], r[1], g)];
      };
      const imgA = (calm ? 1 : seg(age, 1.05, 1.5)) * (1 - seg(p, 2.42, 2.62)),
        halo = age > 1.3 || calm,
        diag = Math.hypot(box.w, box.h) / 2;
      const drawCover = () => {
        if (imgA < 0.01) return;
        const c4 = [surf(0, 0), surf(1, 0), surf(1, 1), surf(0, 1)];
        if (g < 0.5) {
          cx.save();
          cx.globalAlpha = imgA * 0.28 * (1 - g * 2);
          cx.fillStyle = '#000';
          cx.beginPath();
          c4.forEach((q, i) =>
            i ? cx.lineTo(q[0] + 14 - sx * 30, q[1] + 24) : cx.moveTo(q[0] + 14 - sx * 30, q[1] + 24),
          );
          cx.fill();
          cx.restore();
        }
        Hall.quad(cx, e.img, surf, imgA);
      };
      if (F0 && F0 < 2) drawCover();

      // points
      const amount = F(e.p[0] + FEE),
        aw = Math.round(Math.min(W * 0.9, 1150)),
        ah = Math.round(nar ? H * 0.2 : H * 0.36);
      const txt =
        F0 === 2 &&
        cloud('m' + amount, aw, ah, (x) => {
          let fs = ah;
          x.textAlign = 'center';
          x.textBaseline = 'middle';
          x.font = `800 ${fs}px "Bricolage Grotesque",Arial`;
          fs *= Math.min(1.1, (aw * 0.97) / x.measureText(amount).width);
          x.font = `800 ${fs}px "Bricolage Grotesque",Arial`;
          x.fillText(amount, aw / 2, ah * 0.54);
        });
      const oks = Math.round(Math.min(W * 0.62, H * 0.42)),
        ok =
          F0 === 3 &&
          cloud('ok', oks, oks, (x) => {
            x.lineWidth = oks * 0.075;
            x.lineCap = x.lineJoin = 'round';
            x.beginPath();
            x.arc(oks / 2, oks / 2, oks * 0.45, 0, 7);
            x.stroke();
            x.lineWidth = oks * 0.11;
            x.beginPath();
            x.moveTo(oks * 0.29, oks * 0.52);
            x.lineTo(oks * 0.45, oks * 0.67);
            x.lineTo(oks * 0.72, oks * 0.36);
            x.stroke();
          });
      const ou = clamp((p - 2.6) / 0.42) * 3.999,
        oi = Math.floor(ou),
        sweep = ou - oi,
        SEQ = [WINE, ROSE, RED, WINE, RED];
      $$('li', ops).forEach((l, i) => l.classList.toggle('on', F0 >= 2 && i === oi));
      const tk = seg(p, 3.42, 3.85),
        bw = bil.offsetWidth,
        bh = bil.offsetHeight,
        bx = nar ? W / 2 : W * 0.73,
        by =
          (nar ? H * 0.97 - bh / 2 : H * 0.53) + (1 - tk) * H * 0.9 + (calm ? 0 : Math.sin(t * 1.2) * 6 * tk),
        th = (nar ? -0.03 : -0.075) + (calm ? 0 : Math.sin(t * 0.7) * 0.018);
      bil.style.visibility = tk < 0.01 ? 'hidden' : 'visible';
      bil.style.transform = `translate(${bx - bw / 2}px,${by - bh / 2}px) rotate(${th}rad)`;
      const qe = $('.tk-qr', bil),
        side = bw * 0.52,
        qx = qe.offsetLeft + qe.offsetWidth / 2 - bw / 2,
        qy = qe.offsetTop + qe.offsetHeight / 2 - bh / 2,
        u = side / QN,
        ct = Math.cos(th),
        sn = Math.sin(th);
      const cellW = box.w / e.gw,
        SS = G.S,
        M = SS.length,
        glue = F0 === 1 ? Math.min(1, 0.05 + fAge * fAge * 0.5) : 0,
        wave = calm ? 0 : 1;
      for (let i = 0; i < N; i++) {
        const q = D[i];
        let x,
          y,
          s,
          c,
          sq = 0,
          al = 1;
        if (!F0) {
          if (!halo && i < e.gw * e.gh) {
            [x, y] = surf(((i % e.gw) + 0.5) / e.gw, (Math.floor(i / e.gw) + 0.5) / e.gh);
            s = cellW * 0.54;
            c = e.px[i];
            sq = 1;
          } else {
            const r = i % 9,
              n = Math.floor(i / 9),
              a = (n / (N / 9)) * 2 * PI + t * (0.1 - r * 0.008) * (r % 2 ? -1 : 1),
              pul = 1 + 0.035 * Math.sin(t * 4.2 - r * 0.75) * wave,
              rr = diag * (0.66 + r * 0.083) * pul;
            x = box.x + Math.cos(a) * rr * (1 + sx * 0.1) - sx * 26 * (r - 3);
            y = box.y + Math.sin(a) * rr - sy * 26 * (r - 3);
            s = (nar ? 1.5 : 2.4) + (1 + Math.sin(t * 4.2 - r * 0.9)) * (nar ? 1 : 1.75) * wave;
            c = r % 3 === 0 ? e.ink : r % 3 === 1 ? e.acc : e.deep;
          }
        } else if (F0 === 1) {
          if (i < M) {
            const o = SS[i],
              w = P(o.x, o.y, o.z);
            if (glue >= 1) {
              q.vx = q.vy = 0;
              q.x = w[0];
              q.y = w[1];
              q.s = 0;
              continue;
            }
            x = w[0];
            y = w[1];
            s = w[3] < 14 ? 0 : Math.min(9, w[2] * 5);
            c = o.sold ? rgb(o.tint) : rgb(o.col);
          } else {
            const w = P(((i * 53) % 800) - 400, 40 + ((i * 97 + t * 22 * wave) % 330), ((i * 31) % 520) - 40);
            x = w[0];
            y = w[1];
            s = w[3] < 14 ? 0 : 1.1;
            c = e.acc;
            al = 0.6;
          }
        } else if (F0 === 2) {
          const m = txt.p[i];
          x = W / 2 - aw / 2 + m[0];
          y = H * (nar ? 0.5 : 0.5) - ah / 2 + m[1] + Math.sin(t * 2.4 + m[0] * 0.012) * 3 * wave;
          s = txt.cell * 0.47;
          c = SEQ[m[0] / aw < sweep * 1.15 ? oi + 1 : oi];
        } else if (F0 === 3) {
          const m = ok.p[i];
          x = W / 2 - oks / 2 + m[0];
          y = H * 0.5 - oks / 2 + m[1];
          s = ok.cell * 0.5;
          c = RED;
        } else {
          const m = qr[i % qr.length],
            lx = qx + (m[0] - 12) * u,
            ly = qy + (m[1] - 12) * u;
          x = bx + lx * ct - ly * sn;
          y = by + lx * sn + ly * ct;
          s = u / 2;
          c = WINE;
          sq = 1;
        }
        if (calm) {
          q.x = x;
          q.y = y;
          q.s = s;
          q.c = [...c];
          q.q = sq;
        } else {
          if (kick) {
            const a = i * 2.39996,
              v = kick * (7 + ((i * 53) % 100) * 0.2);
            q.vx += Math.cos(a) * v;
            q.vy += Math.sin(a) * v;
          }
          const dm = Math.pow((F0 === 0 && halo) || F0 === 4 ? 0.75 : 0.79, f60),
            kk = q.k * (F0 === 4 ? 1.5 : 1.15) * f60;
          q.vx = (q.vx + (x - q.x) * kk) * dm;
          q.vy = (q.vy + (y - q.y) * kk) * dm;
          if ((F0 === 0 || F0 === 2) && mx >= 0) {
            const dx = q.x - mx,
              dy = q.y - my,
              m = dx * dx + dy * dy;
            if (m < 8100 && m > 1) {
              const l = Math.sqrt(m),
                v = ((90 - l) * 0.03 * f60) / l;
              q.vx += dx * v;
              q.vy += dy * v;
            }
          }
          q.x += q.vx * f60;
          q.y += q.vy * f60;
          if (glue) {
            q.x += (x - q.x) * glue;
            q.y += (y - q.y) * glue;
          }
          const m = Math.min(1, 0.13 * f60);
          q.s += (s - q.s) * m;
          q.q += (sq - q.q) * m;
          for (let k = 0; k < 3; k++) q.c[k] += (c[k] - q.c[k]) * m;
        }
        if (q.s < 0.15) continue;
        cx.globalAlpha =
          al *
          (F0 === 0
            ? (1 - night * 0.4) * (halo ? clamp(((nar ? box.y + box.h / 2 + 58 : H - 86) - q.y) / 50) : 1)
            : 1);
        cx.fillStyle = `rgb(${q.c[0] | 0},${q.c[1] | 0},${q.c[2] | 0})`;
        const z = q.s;
        if (q.q > 0.55) {
          if (F0 === 4)
            (cx.setTransform(dp * ct, dp * sn, -dp * sn, dp * ct, q.x * dp, q.y * dp),
              cx.fillRect(-z - 0.2, -z - 0.2, z * 2 + 0.4, z * 2 + 0.4),
              cx.setTransform(dp, 0, 0, dp, 0, 0));
          else cx.fillRect(q.x - z, q.y - z, z * 2, z * 2);
        } else {
          cx.beginPath();
          cx.arc(q.x, q.y, z, 0, 7);
          cx.fill();
        }
      }
      kick = 0;
      cx.globalAlpha = 1;
      if (F0 === 0) drawCover();
      if (F0 === 1 && glue >= 1) {
        const lit = p > 1.2 && p < 2.05 ? [me] : [],
          // Les sièges prennent leur vraie couleur quand on s'assoit.
          o = { W, H, a: hallA, sel: lit, calm, sieges: { type: G.sieges, reel: seg(p, 1.75, 2.1) } };
        for (const s of SS) if (s !== me || p < 2) Hall.seat(cx, s, P, t, o);
        cx.globalAlpha = 1;
      }
    };
    window.addEventListener(
      'resize',
      () => {
        if (page === 'accueil') size();
      },
      on,
    );
    loops.step = (i) =>
      scrollTo({
        top: i > 3 ? suite.haut() : sec.offsetTop + ((sec.offsetHeight - innerHeight) * [0, 1.3, 2.9, 4][i]) / 4,
        behavior: smooth,
      });
    loops.hero = (i) => {
      tabs();
      scrollTo({ top: 0, behavior: 'instant' });
      act = -1;
      paused = true;
      icon();
      W ? set(i) : ((act = i), (first = true));
    };
  }

  // ---------- Mur d'affiches ----------
  const card = (i) => {
    const e = EV[i];
    return `<button class="card" data-ev="${i}" data-g="${esc(e.g)}" style="${i % 2 ? '--field:#FCE3E7;--acc:#E31837' : ROUGE}"><span class="pic">${cover(i)}<em>${Math.min(...e.p) ? 'dès ' + F(Math.min(...e.p)) : 'Gratuit'}</em></span><span class="txt"><b>${esc(e.n)}</b><span>${date(e, { weekday: 'short', day: 'numeric', month: 'long' })}, ${esc(ville(e))}</span></span></button>`;
  };
  let filtre = 'Tout';
  function wall() {
    const G = ['Tout', ...new Set(EV.filter((e) => !e.annule).map((e) => e.g))];
    $('.filtres').innerHTML = G.map(
      (g) => `<button data-f="${esc(g)}" aria-pressed="${g === filtre}">${esc(g)}</button>`,
    ).join('');
    $('.mur').innerHTML =
      EV.map((e, i) => (!e.annule && (filtre === 'Tout' || e.g === filtre) ? card(i) : '')).join('') +
      '<button class="depot" data-depot><svg viewBox="0 0 48 48"><path d="M24 34V12M14 21l10-10 10 10M8 38h32"/></svg><b>Votre affiche ici</b><span>Portrait, carrée ou paysage, sans recadrage.</span></button>';
    reveal();
  }
  const seen = new IntersectionObserver(
    (l) =>
      l.forEach((x) => {
        if (x.isIntersecting) {
          x.target.classList.add('vu');
          seen.unobserve(x.target);
        }
      }),
    { rootMargin: '0px 0px -8% 0px' },
  );
  const reveal = () =>
    $$('.card,.depot,.rv').forEach((x, i) => {
      x.style.setProperty('--d', (i % 3) * 0.09 + 's');
      seen.observe(x);
    });
  document.addEventListener(
    'pointermove',
    (e) => {
      const c = e.target.closest?.('.card .pic,.tilt');
      if (!c || calm || e.pointerType !== 'mouse') return;
      const b = c.getBoundingClientRect();
      c.style.setProperty('--rx', ((e.clientY - b.top) / b.height - 0.5) * -11 + 'deg');
      c.style.setProperty('--ry', ((e.clientX - b.left) / b.width - 0.5) * 13 + 'deg');
      c.onpointerleave = () => {
        c.style.setProperty('--rx', '0deg');
        c.style.setProperty('--ry', '0deg');
      };
    },
    { passive: true, ...on },
  );

  // ---------- Vue 3D réutilisable (fiche et choix des places) ----------
  function view(cv, o = {}) {
    const cx = cv.getContext('2d'),
      v = {
        cam: null,
        to: null,
        yaw: 0,
        z: 1,
        foc: null,
        seatV: null,
        hov: null,
        W: 0,
        H: 0,
        pan: 0,
        px: 0,
        t0: 0,
      };
    let P;
    v.size = () => {
      const b = cv.getBoundingClientRect();
      if (!b.width) return;
      if (b.width === v.W && b.height === v.H) return;
      v.W = b.width;
      v.H = b.height;
      const d = Math.min(2, devicePixelRatio || 1);
      cv.width = v.W * d;
      cv.height = v.H * d;
      v.dp = d;
    };
    v.pad = () => (o.pad && v.W > 900 ? 380 : 0);
    v.draw = (now, hl, e) => {
      v.size();
      if (!v.W) return;
      const t = calm ? 1 : now,
        w = v.W - v.pad(),
        x = v.seatV
          ? Hall.cams.siege(v.seatV, w, v.H)
          : v.foc
            ? Hall.cams.bloc(v.foc, w, v.H)
            : Hall.cams.vue(w, v.H, v.yaw + (o.auto && !calm ? Math.sin(t * 0.22) * 0.55 : 0), v.z, hl.u, hl.arene, hl.mx);
      if ((v.foc || v.seatV) && v.yaw) {
        const a = v.yaw * 0.35,
          q = v.seatV ? x.t : x.e,
          r = v.seatV ? x.e : v.foc.c,
          dx = q[0] - r[0],
          dz = q[2] - r[2];
        q[0] = r[0] + dx * Math.cos(a) + dz * Math.sin(a);
        q[2] = r[2] - dx * Math.sin(a) + dz * Math.cos(a);
      }
      if (v.foc && !v.seatV) x.f *= v.z;
      v.cam = v.cam
        ? Hall.mix(v.cam, x, calm ? 1 : 0.07)
        : o.intro && !calm
          ? Hall.cams.face(w, v.H, hl.u, hl.mx)
          : x;
      P = v.P = Hall.projector(v.cam, w / 2, v.H * (o.cy || 0.5));
      cx.setTransform(v.dp, 0, 0, v.dp, 0, 0);
      cx.clearRect(0, 0, v.W, v.H);
      Hall.stage(cx, P, e.img, t, LUM, 1, true, hl.scene, hl.arene);
      for (const b of hl.B) b.lift += ((v.hov === b ? 1 : 0) - b.lift) * 0.16;
      const s0 = v.seatV,
        vrai = s0 ? 1 : 0;
      // Depuis une place, les sièges prennent peu à peu leur vraie couleur.
      v.reel = v.reel === undefined || calm ? vrai : v.reel + (vrai - v.reel) * 0.07;
      const op = {
          W: v.W,
          H: v.H,
          a: 1,
          calm,
          sieges: { type: hl.sieges, reel: v.reel },
          sel: o.sel ? o.sel() : null,
          // Depuis une place, on voit la salle telle qu'elle est.
          dim: s0 ? null : o.dim || (v.foc ? (s) => s.b !== v.foc : null),
        };
      // Assis, les portes sont derrière le public ; d'en haut, elles restent lisibles.
      if (s0) Hall.portes(cx, P, hl, w);
      let ecran = hl.arene;
      // Profondeur du décor dressé parmi les places.
      const seuil = (ecran?.bout?.z ?? 0) * (v.cam.t[2] - v.cam.e[2]);
      for (const s of Hall.ordre(hl, v.cam)) {
        // Les places plus proches passent devant la scène ou les écrans suspendus.
        if (ecran && s.d < seuil) {
          Hall.decor(cx, P, e.img, LUM, t, hl.arene);
          ecran = null;
        }
        s.k += ((v.hov === s ? 1 : 0) - s.k) * 0.2;
        if (s !== s0) Hall.seat(cx, s, P, t, op);
      }
      if (ecran) Hall.decor(cx, P, e.img, LUM, t, hl.arene);
      if (!s0 && !v.foc) Hall.portes(cx, P, hl, w);
      cx.globalAlpha = 1;
      if (o.labels && !v.foc && !s0) {
        cx.textAlign = 'center';
        for (const b of hl.B) {
          const q = P(b.c[0], b.c[1] + 30, b.c[2]),
            full = b.free < 12,
            sm = v.W < 700 ? 0.72 : 1;
          cx.font = `800 ${(v.hov === b ? 19 : 15) * sm}px "Bricolage Grotesque",Arial`;
          const w2 = (v.hov === b ? 20 : 15) * sm;
          cx.fillStyle = v.hov === b ? '#FFFFFF' : 'rgba(28,4,8,.82)';
          cx.beginPath();
          if (b.debout) {
            const l = cx.measureText(Hall.court(b)).width + w2 * 1.6;
            cx.roundRect(q[0] - l / 2, q[1] - w2, l, w2 * 2, w2);
          } else cx.arc(q[0], q[1], w2, 0, 7);
          cx.fill();
          cx.fillStyle = v.hov === b ? '#E31837' : full ? '#FF93A3' : '#FFF';
          cx.fillText(Hall.court(b), q[0], q[1] + 5.5 * sm);
        }
      }
    };
    v.pick = (hl, x, y) => {
      if (!P) return null;
      let m = v.foc ? 26 : 30,
        f = null;
      for (const s of hl.S) {
        if (v.foc && s.b !== v.foc) continue;
        const q = P(s.x, s.y, s.z);
        if (q[3] < 14) continue;
        const d = Math.hypot(q[0] - x, q[1] - y);
        if (d < m) {
          m = d;
          f = s;
        }
      }
      if (v.foc && !f) {
        for (const s of hl.S) {
          const q = P(s.x, s.y, s.z);
          if (q[3] < 14 || s.b === v.foc) continue;
          if (Math.hypot(q[0] - x, q[1] - y) < 20) return s.b;
        }
        return null;
      }
      return f && (v.foc ? f : f.b);
    };
    return v;
  }

  // ---------- Pages ----------
  let V = null,
    mini = null,
    teaser = null,
    peek = null;
  const pages = {
    accueil() {
      wall();
    },
    evenement() {
      const e = EV[S.e],
        hl = laSalle();
      let cat = -1;
      $('#evenement').innerHTML =
        `<div class="ev" style="${vars(e)}"><svg class="ondes" viewBox="-500 -500 1000 1000" aria-hidden="true">${Array.from({ length: 9 }, (_, i) => `<circle r="${190 + i * 38}" stroke-width="${9 - i * 0.6}" stroke="${i % 2 ? 'var(--acc)' : 'var(--hi)'}" stroke-dasharray="0 ${18 + i}" style="--t:${46 + i * 7}s;--s:${i % 2 ? 1 : -1};--i:${i}"/>`).join('')}</svg>
        <div class="ev-c"><div class="tilt">${cover(S.e, 'vt')}</div></div><div class="ev-t"><p class="when">${date(e)}, ${e.h}</p><h1>${esc(e.n)}</h1>${e.annule ? `<p class="annule"><b>Cet événement est annulé.</b> ${esc(e.annule)}</p>` : `<p>${esc(e.x)}</p>`}<div class="buy">${e.annule ? '<button class="btn" data-home>Voir les autres événements</button>' : `<button class="btn" data-go="places">${e.ferme ? (e.libre ? 'Voir les catégories' : 'Découvrir la salle') : 'Choisir mes places'}</button>`}<span id="libres"></span></div><div id="revente"></div><div id="attendre"></div>${e.mine || e.annule ? '' : `<div class="autour">${partage(e, date(e))}</div>`}</div></div>
        <div class="salle"><div class="salle-t"><h2>${e.libre ? 'Comparez les catégories' : 'Comparez la vue avant de choisir'}</h2><p>${e.libre ? 'Les places ne sont pas numérotées : vous vous installez librement dans votre catégorie. Vue indicative.' : 'Touchez une catégorie : la caméra s’assoit à votre place.'}</p><div class="vues">${e.c.map((c, i) => `<button data-cat="${i}" aria-pressed="false"><i style="background:${e.col[i]}"></i><span>${esc(c)}</span><b>${F(e.p[i])}</b></button>`).join('')}</div>${e.annule ? '' : `<button class="btn or" data-go="places">${e.libre ? (e.ferme ? 'Voir les catégories' : 'Choisir mes places') : 'Ouvrir le plan de salle'}</button>`}</div><div class="salle-v"><canvas id="teaser" aria-label="Vue animée de la salle"></canvas><p id="leg">Vue d’ensemble</p></div></div>
        <div class="infos"><div><span>Lieu</span><b>${esc(e.l)}</b>${e.mine || e.annule ? '' : lienCarte(e)}</div><div><span>Ouverture des portes</span><b>${e.o}</b>${e.mine || e.annule ? '' : lienAgenda(e)}</div><div><span>Votre billet</span><b>QR code sur le téléphone</b></div><div><span>Organisé par</span><b>${esc(e.org)}</b></div></div>`;
      if (e.mine || e.ferme || PRISES.has(e.slug)) libres();
      revente();
      teaser = view($('#teaser'), { auto: true, dim: (s) => cat >= 0 && !s.sold && s.cat !== cat });
      $$('[data-cat]').forEach(
        (b) =>
          (b.onclick = () => {
            const i = +b.dataset.cat;
            cat = cat === i ? -1 : i;
            $$('[data-cat]').forEach((x, k) => x.setAttribute('aria-pressed', k === cat));
            teaser.seatV =
              cat < 0
                ? null
                : hl.S.find((s) => s.cat === cat && !s.sold && Math.abs(s.a) < 0.3 && s.row !== 1) ||
                  hl.S.find((s) => s.cat === cat);
            $('#leg').textContent =
              cat < 0
                ? 'Vue d’ensemble'
                : teaser.seatV.debout
                  ? vueDe(teaser.seatV)
                  : `Vue depuis le bloc ${teaser.seatV.b.id}, rang ${teaser.seatV.row}`;
          }),
      );
    },
    places() {
      const e = EV[S.e],
        hl = laSalle();
      S.seats = e.ferme ? [] : S.seats.filter((s) => hl.S.includes(s));
      $('#places').innerHTML =
        `<canvas id="plan" aria-label="Salle en 3D.${e.libre || e.ferme ? '' : ' Le bouton Choisir pour moi place automatiquement.'}"></canvas><p id="hint" aria-live="polite"></p><div id="tip" hidden></div><div class="tools"><button id="allmap" hidden>Toute la salle</button><button id="zin" aria-label="Zoomer">+</button><button id="zout" aria-label="Dézoomer">−</button></div>
        <aside><button class="mini" data-go="evenement"><span>${cover(S.e, 'vt')}</span><span><b>${esc(e.n)}</b>${date(e, { day: 'numeric', month: 'long' })}, ${e.h}</span></button>
        <button class="peek" id="peekb"><canvas id="peek"></canvas><span id="peekt">${e.libre ? 'Vue indicative' : 'Survolez un siège pour voir la scène'}</span></button>
        ${e.libre || e.ferme ? '' : `<div class="auto"><span>Choisir pour moi</span><div>${[1, 2, 3, 4].map((n) => `<button data-auto="${n}" aria-label="${n} place${n > 1 ? 's' : ''}">${n}</button>`).join('')}</div></div>`}${
          e.libre && !e.ferme
            ? `<ul class="quantites">${e.c.map((c, i) => `<li><i style="background:${e.col[i]}"></i><span><b>${esc(c)}</b><span>${F(e.p[i])}${e.fois[i] ? ', en plusieurs fois possible' : ''}</span><small data-reste="${i}"></small></span><button data-moins="${i}" aria-label="Retirer une place ${esc(c)}">−</button><output data-nb="${i}" aria-label="Places ${esc(c)}">0</output><button data-plus="${i}" aria-label="Ajouter une place ${esc(c)}">+</button></li>`).join('')}</ul>`
            : `<ul class="key">${e.c.map((c, i) => `<li><i style="background:${e.col[i]}"></i><span>${esc(c)}${e.fois[i] ? '<small>Payable en plusieurs fois</small>' : ''}</span><b>${F(e.p[i])}</b></li>`).join('')}</ul>`
        }<div id="reventes"></div><ul id="sel"></ul><div id="sum"></div><button class="btn or" id="topay" data-go="paiement"></button></aside>`;
      V = view($('#plan'), { pad: true, labels: true, intro: true, cy: 0.54, sel: () => S.seats });
      mini = view($('#peek'), { sel: () => S.seats });
      peek =
        S.seats.at(-1) ||
        (e.libre && hl.S.find((s) => Math.abs(s.a) < 0.1)) ||
        [hl.B[7], ...hl.B].flatMap((b) => b?.seats ?? []).find((s) => !s.sold) ||
        hl.S.at(-1);
      mini.seatV = peek;
      bind(hl, e);
      side();
      hint();
      revente();
    },
    paiement(erreur) {
      const e = EV[S.e],
        o = S.order;
      if (S.done) return bought();
      const rendu =
        o.refund &&
        (o.refund.done
          ? `Nous vous avons remboursé ${F(o.refund.amountXof)}${o.refund.at ? ` le ${date({ d: o.refund.at.slice(0, 10) })}` : ''}.`
          : `Nous vous remboursons ${F(o.refund.amountXof)}, frais compris. Vous n’avez rien à faire : cette page vous dira quand c’est fait.`);
      if (o.cancelled)
        return message(
          'Cet événement est annulé',
          `${esc(o.cancelled)} ${rendu || 'Vos billets ne sont plus valables, et vous n’aviez rien payé.'}`,
        );
      const arret = fini(o, F);
      if (arret) return message(...arret);
      if (o.refund?.done) return message('Vous êtes remboursé', rendu);
      if (o.status === 'refund')
        return message(
          'Ces places ne sont plus libres',
          'Votre paiement est arrivé après la fin de la réservation. Nous avons bien reçu l’argent et nous allons vous rembourser.',
        );
      const reference = new URLSearchParams(location.search).get('reference');
      if (reference) return verifie(reference);
      const enCours = o.status === 'plan',
        tranche = enCours || (S.tranche && !!o.offer);
      if (!enCours && o.status !== 'pending')
        return message(
          'Le temps est écoulé',
          'Vos places ont été remises en vente. Vous pouvez en choisir d’autres.',
          true,
        );
      const gratuit = !o.totalXof;
      if (!PAY[S.pay]) S.pay = 0;
      $('#paiement').innerHTML =
        `<form id="payform">${enCours ? suiviTranches(o, o.seats.map(placeDe).join(' ; '), F) : `<p class="hold">${o.seats.length > 1 ? 'Places gardées' : 'Place gardée'} pendant <b id="clock"></b></p><h1 class="somme">${[...F(o.totalXof)].map((c, i) => `<i style="--n:${i}">${c}</i>`).join('')}</h1>${choix(o, tranche, S.verse, F)}${carteAssurance(o, F)}`}<div class="methods${LOGOS ? ' logos' : ''}" role="radiogroup" aria-label="Moyen de paiement">${gratuit ? '' : PAY.map(([n, c, k], i) => `<label style="--c:${c};--k:${k}"><input type="radio" name="pay" id="pay${i}" value="${i}" ${i === S.pay ? 'checked' : ''}><span class="way">${mark(WAYS[i])}<span${LOGOS ? ' class="vh"' : ''}>${n}</span></span></label>`).join('')}</div>
        <div class="ligne">${enCours ? verser(o, S.verse, F) : `<label class="tel mail" for="mail"><span>${o.seats.length > 1 ? 'E-mail pour recevoir vos billets' : 'E-mail pour recevoir votre billet'}${o.emailRequired || tranche ? '' : ' (facultatif)'}</span><input id="mail" type="email" autocomplete="email" maxlength="200" placeholder="nom@exemple.com" value="${esc(S.mail)}" ${o.emailRequired || tranche ? 'required' : ''}><small>${tranche ? 'Vous y recevrez aussi le suivi de vos versements.' : 'Il sert aussi à les retrouver si vous changez de téléphone.'}</small></label>`}<label class="tel" for="tel"><span>${gratuit ? 'Votre numéro' : 'Numéro Mobile Money'}</span><input id="tel" inputmode="tel" autocomplete="off" placeholder="07 00 00 00 00" value="${esc(S.tel)}"></label><p class="cardnote" hidden>Vous passerez par une page bancaire sécurisée.</p><button class="btn">${gratuit ? 'Confirmer' : tranche ? 'Verser' : o.insurance ? `Payer ${F(o.totalXof)}` : 'Payer'}</button></div><p class="demo" role="status"></p>${TEXTES_VISIBLES ? `<p class="demo">En ${gratuit ? 'confirmant' : 'payant'}, vous acceptez les <a href="/conditions-de-vente" target="_blank">conditions de vente</a>.</p>` : ''}${enCours ? details(o, F) : ''}</form>
        <div class="recap"><div>${cover(S.e, 'vt')}</div><ul><li><b>${esc(e.n)}</b></li>${o.seats.map((s) => `<li><span>${placeDe(s)}</span><span>${F(s.fullXof ?? s.priceXof)}</span></li>`).join('')}<li><span>${o.resale ? 'Frais de revente' : 'Frais de commande'}</span><span>${F(o.feeXof)}</span></li>${o.insurance?.on ? `<li><span>Assurance</span><span>${F(o.insurance.premiumXof)}</span></li>` : ''}${o.resale ? '<li class="rendu">Billet en revente, confirmé par 8Tickets. Il sera à votre nom et ne pourra pas être revendu.</li>' : ''}</ul>${enCours ? '' : codePromo(o, F)}</div>`;
      if (enCours)
        brancherSuivi($('#paiement'), o, (n, erreur) => {
          if (page !== 'paiement' || S.order?.token !== o.token) return;
          if (n) commande(n);
          S.verse = 0;
          swap(() => pages.paiement(erreur));
        });
      if ($('#verse'))
        $('#verse').oninput = (x) => {
          S.verse = Number(x.target.value.replace(/\D/g, '')) || 0;
        };
      brancherPromo($('#promo'), o.token, (n) => {
        S.promo = n.promo ?? '';
        commande(n);
        swap(() => pages.paiement());
      });
      brancherAssurance($('#assurer'), o.token, (n) => {
        if (page !== 'paiement' || S.order?.token !== o.token) return;
        commande(n);
        swap(() => {
          pages.paiement();
          $('[name=assurance]')?.focus({ preventScroll: true });
        });
      });
      horloge();
      const ferme = !gratuit && !PAY.length;
      $('#payform .btn').disabled = ferme;
      const note = $('.demo'),
        dire = (t, grave) => {
          note.textContent = t;
          note.style.cssText = grave ? 'color:#B3112B;font-weight:600' : '';
        };
      const sync = () => {
        if (gratuit || ferme) {
          $('#paiement').style.cssText = '--c:#E31837;--k:#fff';
          return dire(
            ferme ? 'Le paiement est momentanément indisponible. Réessayez dans quelques minutes.' : '',
            ferme,
          );
        }
        const c = WAYS[S.pay].code === 'card';
        dire(
          WAYS[S.pay].test
            ? 'Mode test : le paiement est simulé, rien n’est débité.'
            : `Vous terminerez sur la page sécurisée de ${WAYS[S.pay].provider}.`,
        );
        $('.tel[for=tel]').hidden = c;
        $('.cardnote').hidden = !c;
        $('#paiement').style.cssText = `--c:${PAY[S.pay][1]};--k:${PAY[S.pay][2]}`;
      };
      sync();
      if (erreur) dire(erreur, true);
      // Le choix est fait : la prochaine commande repart sur « en une fois ».
      if (enCours) S.tranche = false;
      $('#payform').onchange = (x) => {
        if (x.target.name === 'facon') {
          S.tranche = x.target.value === 'plusieurs';
          S.verse = 0;
          return swap(() => {
            pages.paiement();
            $('[name=facon]:checked')?.focus();
          });
        }
        if (x.target.name === 'pay') {
          S.pay = +x.target.value;
          sync();
          save();
        }
      };
      $('#tel').oninput = (x) => {
        S.tel = x.target.value;
        save();
      };
      if ($('#mail'))
        $('#mail').oninput = (x) => {
          S.mail = x.target.value;
        };
      $('#payform').onsubmit = (x) => {
        x.preventDefault();
        payer();
      };
    },
  };
  const hint = (m) => {
    const h = $('#hint');
    if (h)
      h.textContent =
        m ||
        (V.seatV
          ? 'Voici ce que vous verrez. Glissez pour regarder autour.'
          : V.foc
            ? `Bloc ${V.foc.id}, ${V.foc.free} places libres. Touchez un siège.`
            : EV[S.e].ferme
              ? 'La vente est fermée pour le moment. Glissez pour tourner.'
              : EV[S.e].libre
                ? 'Touchez une catégorie pour ajouter une place. Vue indicative.'
                : 'Touchez un bloc pour vous approcher. Glissez pour tourner.');
    const a = $('#allmap');
    a.hidden = !(V.foc || V.seatV);
    a.textContent = V.seatV ? 'Quitter le siège' : 'Toute la salle';
  };
  const setPeek = (s) => {
    peek = s;
    mini.seatV = s;
    $('#peekt').textContent = vueDe(s);
  };
  function toggle(s) {
    if (EV[S.e].ferme) return hint('La vente est fermée pour le moment.');
    const i = S.seats.indexOf(s);
    if (i >= 0) S.seats.splice(i, 1);
    else {
      if (S.seats.length >= 8) return hint('Huit places maximum par commande.');
      S.seats.push(s);
      setPeek(s);
    }
    S.done = false;
    side();
  }
  /** Debout ou sans numéro, pas de siège à choisir : chaque appui ajoute une place. */
  function ajoute(b) {
    const s = b.seats.find((s) => !s.sold && !S.seats.includes(s));
    if (s) toggle(s);
  }
  function bind(hl, e) {
    const cv = $('#plan'),
      tip = $('#tip'),
      pts = new Map();
    let mv = 0,
      pin = 0;
    const at = (x) => {
        const b = cv.getBoundingClientRect();
        return [x.clientX - b.left, x.clientY - b.top];
      },
      zoom = (f) => {
        V.z = Math.min(2.2, Math.max(0.8, V.z * f));
      };
    cv.onpointerdown = (x) => {
      pts.set(x.pointerId, at(x));
      mv = 0;
      pin = 0;
    };
    cv.onpointermove = (x) => {
      const [a, b] = at(x),
        o = pts.get(x.pointerId);
      if (o) {
        mv += Math.abs(a - o[0]) + Math.abs(b - o[1]);
        pts.set(x.pointerId, [a, b]);
        if (pts.size === 2) {
          const [p, q] = [...pts.values()],
            d = Math.hypot(p[0] - q[0], p[1] - q[1]);
          if (pin) zoom(d / pin);
          pin = d;
        } else if (mv > 6) {
          const y = V.yaw - (a - o[0]) * 0.005;
          // Public tout autour : on peut faire le tour complet de la salle.
          V.yaw = hl.arene && !hl.arene.bout && !V.foc && !V.seatV ? y : Math.max(-1.3, Math.min(1.3, y));
          try {
            cv.setPointerCapture(x.pointerId);
          } catch {}
        }
        tip.hidden = true;
        return;
      }
      if (V.seatV) {
        V.hov = null;
        tip.hidden = true;
        return;
      }
      const h = V.pick(hl, a, b);
      V.hov = h && !h.sold ? h : null;
      cv.style.cursor = V.hov ? 'pointer' : 'grab';
      const seat = h && h.row;
      if (seat && !h.sold && h !== peek) setPeek(h);
      tip.hidden = !h;
      if (h) {
        tip.textContent = seat
          ? h.off
            ? 'Pas en vente'
            : h.sold
              ? 'Déjà vendu'
              : `Rang ${h.row}, siège ${h.num}, ${F(e.p[h.cat])}`
          : h.debout
            ? h.nom
              ? `${h.nom}, ${F(e.p[h.seats[0].cat])}, ${h.free} places`
              : `${h.id}, debout, ${h.free} places`
            : `Bloc ${h.id}, ${h.free} places`;
        tip.style.transform = `translate(${Math.min(V.W - 210, Math.max(6, a - 85))}px,${Math.max(6, b - 62)}px)`;
      }
    };
    cv.onpointerup = (x) => {
      if (!pts.delete(x.pointerId)) return;
      pin = 0;
      if (mv > 9 || V.seatV) return;
      const h = V.pick(hl, ...at(x));
      if (!h) return;
      if (h.row) {
        if (!h.sold) toggle(h);
      } else if (h.debout) {
        ajoute(h);
      } else {
        V.foc = h;
        V.yaw = 0;
        V.z = 1;
        V.hov = null;
        hint();
      }
    };
    cv.onpointercancel = (x) => pts.delete(x.pointerId);
    cv.onpointerleave = () => {
      V.hov = null;
      tip.hidden = true;
    };
    cv.addEventListener(
      'wheel',
      (x) => {
        x.preventDefault();
        zoom(Math.exp(-x.deltaY * 0.0015));
      },
      { passive: false },
    );
    $('#zin').onclick = () => zoom(1.25);
    $('#zout').onclick = () => zoom(0.8);
    $('#allmap').onclick = () => {
      if (V.seatV) V.seatV = null;
      else V.foc = null;
      V.yaw = 0;
      V.z = 1;
      hint();
    };
    $('#peekb').onclick = () => {
      if (!peek) return;
      V.seatV = V.seatV === peek ? null : peek;
      V.yaw = 0;
      hint();
      if (V.W <= 900) scrollTo({ top: 0, behavior: smooth });
    };
  }
  function auto(n) {
    const hl = laSalle(),
      // Scène à un bout : ni trop loin, ni trop de côté.
      note = ({ x, z }) => {
        const d = z - hl.arene.bout.z;
        return Math.hypot(x, d) * (1 + 1.5 * Math.atan2(Math.abs(x), d) ** 2);
      };
    let best,
      sc = 1e9;
    for (const b of hl.B)
      for (let i = 0; i + n <= b.seats.length; i++) {
        const g = b.seats.slice(i, i + n);
        // Côte à côte : même rang, et aucun siège retiré entre deux.
        if (g.some((s, k) => s.sold || s.row !== g[0].row || s.num !== g[0].num + k)) continue;
        // Une place assise d'abord ; debout seulement s'il n'y a rien d'autre.
        const m = (hl.arene?.bout ? note(g[0]) : hl.arene ? Math.hypot(g[0].x, g[0].z) : (hl.libre ? Math.hypot(g[0].x, g[0].z) : g[0].R) + Math.abs(g[0].x) * 1.2) + (b.debout ? 1e6 : 0);
        if (m < sc) {
          sc = m;
          best = [b, g];
        }
      }
    if (best) {
      S.seats = [...best[1]];
      S.done = false;
      V.seatV = null;
      V.foc = best[0].debout ? null : best[0];
      V.yaw = 0;
      V.z = 1;
      setPeek(best[1][0]);
      side();
      hint();
    }
  }
  function side() {
    const e = EV[S.e],
      n = S.seats.length;
    if (e.libre && !e.ferme)
      laSalle().B.forEach((b, i) => {
        const k = S.seats.filter((s) => s.b === b).length;
        $(`[data-nb="${i}"]`).textContent = k;
        $(`[data-moins="${i}"]`).disabled = !k;
        $(`[data-plus="${i}"]`).disabled = n >= 8 || k >= b.free;
        $(`[data-reste="${i}"]`).textContent = !b.free
          ? 'Complet'
          : `${b.free.toLocaleString('fr-FR')} place${b.free > 1 ? 's' : ''} restante${b.free > 1 ? 's' : ''}`;
      });
    $('#sel').innerHTML = n && !e.libre
      ? S.seats
          .map(
            (s) =>
              `<li><span><b>${label(s)}</b>${esc(e.c[s.cat])}, ${F(e.p[s.cat])}</span><button data-vue="${s.id}" aria-label="Voir depuis ${label(s)}">Vue</button><button data-rm="${s.id}" aria-label="Retirer ${label(s)}">×</button></li>`,
          )
          .join('')
      : '';
    // Il a choisi des places neuves : le bouton pour payer reste sous le doigt.
    $('#reventes').hidden = n > 0;
    $('#sum').innerHTML = n
      ? `<span>${total() ? `Frais inclus, ${F(FEE)}` : 'Entrée gratuite'}</span><strong>${F(total())}</strong>`
      : '';
    const b = $('#topay');
    b.disabled = !n;
    b.textContent = e.ferme ? 'Vente fermée' : n ? `Payer ${n} place${n > 1 ? 's' : ''}` : 'Choisissez une place';
  }
  // ---------- Commande et paiement ----------
  const place = (id) => {
    const [, bloc, rang, siege] = id.match(/^([A-Z]{1,2}(?: \p{L}+)?)(\d+)-(\d+)$/u) ?? [];
    return bloc ? `Bloc ${bloc}, rang ${rang}, siège ${siege}` : `${esc(id.split('/')[0])}, debout`;
  };
  /** Place d'une commande : sans numéro, la catégorie suffit. */
  const placeDe = (s) => (/^Libre [A-H]\//.test(s.id) ? `${esc(s.category)}, placement libre` : place(s.id));
  /** Deux commandes se valent si elles ont les mêmes places, ou autant par zone sans numéro. */
  const cle = (ids) => ids.map((id) => (EV[S.e].libre ? laZone(id) : id)).sort().join();
  function commande(o) {
    const i = EV.findIndex((e) => e.slug === o.event);
    if (i !== S.e) hall = null;
    Object.assign(S, { e: i, order: o, done: o.status === 'paid', end: Date.now() + o.expiresIn * 1000 });
    const ids = o.seats.map((s) => s.id);
    // Une place en revente ne vient pas du plan : rien à y montrer comme choisi.
    if (o.resale) S.seats = [];
    else if (EV[i].libre) {
      // Le serveur attribue ses propres numéros : seul le nombre par zone compte ici.
      const avant = S.seats;
      S.seats = laSalle().B.flatMap((b) =>
        [...b.seats]
          .sort((s, q) => avant.includes(q) - avant.includes(s))
          .slice(0, ids.filter((id) => laZone(id) === b.id).length),
      );
    } else S.seats = laSalle().S.filter((s) => ids.includes(s.id));
    occupe(laSalle());
    if (S.done || o.status === 'plan')
      try {
        localStorage.setItem('8t-billet', o.token);
      } catch {}
  }
  let occupé = false;
  /** Retient les places choisies, puis ouvre la page de paiement. */
  async function reserve() {
    const e = EV[S.e],
      o = S.order,
      ids = S.seats.map((s) => s.id).sort();
    if (!ids.length) return page === 'places' ? hint('Choisissez d’abord une place.') : nav('places');
    if (e.mine)
      return page === 'places' ? hint('Ceci est un essai : ces places ne sont pas en vente.') : nav('places');
    if (S.done) return nav('paiement');
    const same =
      o?.status === 'pending' &&
      o.event === e.slug &&
      S.end - Date.now() > 5000 &&
      cle(o.seats.map((s) => s.id)) === cle(ids);
    if (same) return nav('paiement');
    if (occupé) return;
    occupé = true;
    const b = $('#topay');
    if (b) {
      b.disabled = true;
      b.textContent = 'Un instant…';
    }
    try {
      S.tranche = false;
      S.verse = 0;
      let n = await send('/orders', 'POST', { event: e.slug, seats: ids, replaces: o?.token, from: venuDe(e.slug) });
      // Il change de places : son code promo le suit, s'il vaut encore.
      if (S.promo && n.promos) n = await send(`/orders/${n.token}/promo`, 'POST', { code: S.promo }).catch(() => n);
      commande(n);
      nav('paiement');
    } catch (err) {
      await actualise(S.e).catch(() => {});
      if (page === 'places') {
        side();
        hint(err.message);
        if (V.W <= 900) scrollTo({ top: 0, behavior: smooth });
      }
    } finally {
      occupé = false;
    }
  }
  async function payer() {
    const o = S.order,
      m = o.totalXof ? WAYS[S.pay] : { code: 'orange' },
      enCours = o.status === 'plan',
      somme = enCours || (S.tranche && o.offer) ? verse($('#payform')) : 0;
    S.verse = somme;
    wait(
      'Ouverture du paiement',
      o.totalXof ? `Vous allez payer avec ${m.name}.` : 'Nous préparons vos billets.',
      somme || undefined,
    );
    try {
      const { url } = await send(`/orders/${o.token}/${somme ? 'instalments' : 'pay'}`, 'POST', {
        ...(somme && { amountXof: somme }),
        method: m.code,
        phone: m.code === 'card' ? undefined : S.tel || undefined,
        email: S.mail.trim() || undefined,
      });
      if (url) return location.assign(url);
      commande(await send(`/orders/${o.token}`, 'GET'));
      swap(bought);
    } catch (err) {
      // Places changées, date passée, complet : la page montre où en est vraiment la commande.
      if (enCours) {
        const n = await send(`/orders/${o.token}`, 'GET').catch(() => null);
        if (n && S.order?.token === n.token) commande(n);
      }
      if (page === 'paiement') pages.paiement(err.message);
    }
  }
  /** Au retour du prestataire : on attend que le serveur ait vérifié la transaction. */
  async function verifie(reference) {
    const { token } = S.order,
      ici = () => page === 'paiement' && location.pathname.includes(token) && !stopper.signal.aborted;
    wait('Vérification du paiement', 'Cela prend quelques secondes.', S.verse || undefined);
    for (let i = 0; ici(); i++) {
      const o = await send(`/orders/${token}/confirm`, 'POST', { reference }).catch(() => null);
      if (!ici()) return;
      if (o && (o.failed || o.recorded || o.status === 'paid' || o.status === 'refund')) {
        history.replaceState(null, '', url('paiement'));
        commande(o);
        return swap(() =>
          pages.paiement(
            o.failed && ['pending', 'plan'].includes(o.status) ? 'Le paiement n’a pas abouti. Vous pouvez réessayer.' : '',
          ),
        );
      }
      if (i === 8)
        $('.wait p').textContent =
          'C’est plus long que prévu. Gardez cette page ouverte, elle se mettra à jour toute seule.';
      await new Promise((r) => setTimeout(r, i < 8 ? 2500 : 8000));
    }
  }
  function message(titre, texte, choisir) {
    $('#paiement').innerHTML =
      `<div class="wait"><h1>${titre}</h1><p>${texte}</p><button class="btn or" ${choisir ? 'data-go="places"' : 'data-home'}>${choisir ? 'Choisir d’autres places' : 'Voir les événements'}</button></div>`;
  }
  function wait(titre, texte, somme = S.order.totalXof) {
    $('#paiement').innerHTML =
      `<div class="wait" role="status"><div class="orb">${Array.from({ length: 48 }, (_, i) => `<i style="--a:${i * 7.5}deg;--n:${i}"></i>`).join('')}<b>${F(somme)}</b></div><h1>${titre}</h1><p>${texte}</p></div>`;
  }
  /** Boutons Apple et Google Wallet, selon l'appareil et ce que le serveur sait faire. */
  async function portefeuilles() {
    const { token } = S.order,
      base = `/orders/${token}/tickets`,
      ios =
        /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1),
      android = /Android/.test(navigator.userAgent),
      a = await send(base, 'GET').catch(() => ({})),
      zone = $('.ok .garder');
    if (!zone || S.order?.token !== token) return;
    if (a.apple && !android)
      zone.insertAdjacentHTML(
        'beforeend',
        `<a class="btn" href="/api${base}/apple">Ajouter à Apple Wallet</a>`,
      );
    if (a.google && !ios) {
      zone.insertAdjacentHTML('beforeend', '<button class="btn">Ajouter à Google Wallet</button>');
      const b = zone.lastElementChild,
        note = $('.ok .note');
      b.onclick = async () => {
        b.disabled = true;
        note.hidden = true;
        try {
          location.assign((await send(`${base}/google`)).url);
        } catch (err) {
          note.textContent = err.message;
          note.hidden = false;
        }
        b.disabled = false;
      };
    }
  }
  const jourHeure = (iso) =>
    `${new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Africa/Abidjan', day: 'numeric', month: 'long' })} à ${iso.slice(11, 16).replace(':', ' h ')}`;
  function bought() {
    track(3);
    const e = EV[S.e],
      o = S.order,
      seats = o.seats,
      n = seats.length,
      vente = vendus(o, F),
      rendu = rembourses(o, F),
      // Plus aucun billet à montrer : tous revendus, ou remboursés par l'assurance.
      v =
        vente && rendu
          ? {
              titre: `${rendu.titre}, billet revendu`,
              texte: `${rendu.texte} ${vente.texte}`,
              tous: rendu.nombre + seats.filter((s) => s.resale?.state === 'sold').length === n,
            }
          : vente || (rendu && { ...rendu, tous: rendu.nombre === n });
    document.body.style.cssText = ROUGE;
    $('#paiement').style.cssText = '';
    document.body.classList.add('surcouleur');
    $('#paiement').innerHTML =
      `<div class="ok"><h1>${v?.tous ? v.titre : n > 1 ? 'Vos billets sont prêts' : 'Votre billet est prêt'}</h1>${v ? `<p>${v.tous ? '' : `<b>${v.titre}.</b> `}${v.texte}</p>` : ''}${v?.tous ? '<p>L’ancien billet ne marche plus.</p>' : `<p>${o.receivedFrom == null ? '' : `<b>${recuDe(o)}</b><br>`}${o.secured ? `Ouvrez-${n > 1 ? 'les' : 'le'} sur le téléphone que vous aurez à l’entrée : ${n > 1 ? 'ils ne s’affichent' : 'il ne s’affiche'} que sur un seul. Le QR code apparaîtra le ${jourHeure(o.revealAt)}.` : `Montrez le QR code à l’entrée. Portes à ${e.o}.`}${S.order.sentTo ? `<br>${n > 1 ? 'Ils sont' : 'Il est'} aussi envoyé${n > 1 ? 's' : ''} à ${esc(S.order.sentTo)}.` : ''}</p>`}<div class="out">${seats.map((s, i) => `<div style="--i:${i};--r:${(i - (n - 1) / 2) * 2.4}deg">${ticket(S.e, placeDe(s), s.qr, s.resale?.state === 'sold' ? 'Revendu' : s.insurance?.state === 'accepted' ? 'Remboursé' : s.sent ? 'Envoyé' : o.secured ? 'QR code sur votre téléphone' : '', s.entrance)}</div>`).join('')}</div>${v?.tous ? '' : `<div class="garder"><a class="btn" href="/billet/${S.order.token}">${o.secured ? `Ouvrir ${n > 1 ? 'mes billets' : 'mon billet'}` : 'Présenter à l’entrée'}</a><a class="btn" href="/api/orders/${S.order.token}/tickets/pdf" download>Télécharger ${o.secured ? 'le reçu' : 'en PDF'}</a></div>`}<p class="note" role="alert" hidden></p>${seats.some((s) => s.insurance?.state === 'sent') ? `<p class="empeche">Demande de remboursement envoyée. <a href="/billet/${o.token}">La suivre</a></p>` : seats.some((s) => s.insurance?.canAsk) ? `<p class="empeche">Un empêchement ? Votre billet est assuré. <a href="/billet/${o.token}">Demander le remboursement</a></p>` : seats.some((s) => s.resale?.state === 'possible') ? `<p class="empeche">Un empêchement ? <a href="/billet/${o.token}">Revendre ${n > 1 ? 'un billet' : 'mon billet'}</a></p>` : ''}${v?.tous ? '' : `<div class="autour">${lienAgenda(e)}${lienCarte(e)}${partage(e, date(e))}</div>`}<button class="btn ligne2" data-home>Voir d’autres événements</button></div>`;
    document.body.dataset.ok = 1;
    portefeuilles();
  }

  // ---------- Billets perdus ----------
  const perdu = $('#retrouve');
  /** Le billet n'apparaît jamais sur la seule foi d'un numéro : un code part à l'e-mail de l'achat. */
  const recuDe = (o) => (o.receivedFrom ? `Reçu de ${esc(o.receivedFrom)}` : 'Reçu d’un ami');
  function retrouver() {
    let id;
    const forme = $('form', perdu),
      vue = (html, suite) => {
        forme.innerHTML = `${html}<p class="erreur" role="alert"></p><div class="gestes">${suite ? `<button class="btn or">${suite}</button>` : ''}<button type="button" class="fermer">Fermer</button></div>`;
        $('.fermer', forme).onclick = () => perdu.close();
        $('input,.trouves a', forme)?.focus();
      },
      envoi = (quoi) => async (x) => {
        x.preventDefault();
        const b = $('.btn', forme),
          err = $('.erreur', forme);
        if (b.disabled) return;
        b.disabled = true;
        err.textContent = '';
        try {
          await quoi($('input', forme).value);
        } catch (e) {
          err.textContent = e.message;
        }
        b.disabled = false;
      };
    const contact = () => {
      vue(
        `<h2 id="rt">J’ai déjà un billet</h2><p>Entrez l’e-mail ou le numéro de l’achat. Un ami vous a envoyé un billet ? Entrez l’e-mail où vous l’avez reçu. Un code y sera envoyé.</p><p>Un billet que vous avez envoyé ne revient pas ici.</p><label class="n">E-mail ou numéro de téléphone<input name="contact" autocomplete="email" autocapitalize="none" maxlength="200"></label>`,
        'Recevoir le code',
      );
      forme.onsubmit = envoi(async (v) => {
        const r = await send('/retrievals', 'POST', { contact: v });
        id = r.id;
        code(r);
      });
    };
    const code = (r) => {
      const ou = r.sentTo.map((m) => `<b>${esc(m)}</b>`).join(' et ');
      vue(
        `<h2 id="rt">Entrez le code</h2><p>${r.sure ? `Nous l’avons envoyé à ${ou}.` : `Si des billets à venir sont liés à ${ou}, le code vient d’y être envoyé.`} Regardez aussi dans les indésirables.</p><label class="n">Code à 6 chiffres<input name="code" class="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9"></label>`,
        'Voir mes billets',
      );
      $('.gestes', forme).insertAdjacentHTML('beforeend', '<button type="button" class="autre">Je n’ai rien reçu</button>');
      $('.autre', forme).onclick = contact;
      forme.onsubmit = envoi(async (v) => {
        const { orders } = await send(`/retrievals/${id}`, 'POST', { code: v });
        if (orders.length === 1) return ouvre(orders[0].token);
        const l = orders.map((o) => {
          const e = EV.find((e) => e.slug === o.event);
          return `<a href="/commande/${esc(o.token)}">${e ? `<b>${esc(e.n)}</b><span>${date(e, { day: 'numeric', month: 'long' })}, ${e.h}</span>` : '<b>Événement en cours</b>'}${o.receivedFrom == null ? '' : `<span>${recuDe(o)}</span>`}</a>`;
        });
        vue(`<h2 id="rt">Vos billets</h2><nav class="trouves" aria-label="Vos billets">${l.join('')}</nav>`, '');
        forme.onsubmit = null;
      });
    };
    const ouvre = (token) => {
      perdu.close();
      history.pushState(null, '', `/commande/${token}`);
      show();
    };
    forme.onclick = (x) => {
      const a = x.target.closest('.trouves a');
      if (!a || x.metaKey || x.ctrlKey || x.shiftKey) return;
      x.preventDefault();
      ouvre(a.pathname.split('/')[2]);
    };
    contact();
    if (!perdu.open) perdu.showModal();
  }
  perdu.onclick = (x) => {
    if (x.target === perdu) perdu.close();
  };

  // ---------- Dépôt d'affiche ----------
  // Entrée des organisateurs : un clic à côté du panneau le ferme.
  const organiser = $('#organiser');
  if (organiser)
    organiser.onclick = (x) => {
      if (x.target === organiser || x.target.closest('[data-ferme]')) organiser.close();
    };
  const dlg = $('#depot'),
    fi = $('#fichier'),
    nom = $('#nom'),
    msg = $('#depmsg');
  /** Une image de l'ordinateur devient un événement d'essai ; rien n'est envoyé. */
  async function essai(f, n) {
    const e = {
      ...EV[0],
      n: n || 'Votre événement',
      org: 'Votre structure',
      g: 'Votre essai',
      x: 'Voici votre affiche en situation. Le texte, la date et les prix sont des exemples.',
      src: URL.createObjectURL(f),
      mine: 1,
      ferme: false,
      slug: 'essai',
      img: null,
      wait: null,
    };
    const j = EV.findIndex((x) => x.mine);
    e.pos = j < 0 ? EV.length : j;
    dress(e);
    await prepare(e);
    return e;
  }
  async function depose(f) {
    if (!f) return;
    msg.textContent = '';
    try {
      auHero(await essai(f, nom.value.trim().slice(0, 48)));
    } catch {
      msg.textContent = 'Cette image ne s’ouvre pas. Essayez un fichier JPG, PNG ou WebP.';
    }
  }
  function auHero(e) {
    const i = EV.findIndex((x) => x.mine);
    if (i >= 0) EV[i] = e;
    else EV.push(e);
    filtre = 'Tout';
    dlg.close();
    wall();
    loops.hero(EV.indexOf(e));
  }
  fi.onchange = () => {
    depose(fi.files[0]);
    fi.value = '';
  };
  const zone = $('.zone');
  zone.ondragover = (e) => {
    e.preventDefault();
    zone.classList.add('sur');
  };
  zone.ondragleave = () => zone.classList.remove('sur');
  zone.ondrop = (e) => {
    e.preventDefault();
    zone.classList.remove('sur');
    depose(e.dataTransfer.files[0]);
  };
  $('#ferme').onclick = () => dlg.close();
  dlg.onclick = (e) => {
    if (e.target === dlg) dlg.close();
  };

  // ---------- Salle des organisateurs et pied de page ----------
  const fin = [
    telecharger($('#app'), { EV, esc, date, prix: (e) => (Math.min(...e.p) ? 'dès <b>' + F(Math.min(...e.p)) + '</b>' : '<b>Gratuit</b>'), calm, on }),
    vedette($('.orga'), { affiches: () => EV.filter((e) => e.img && !e.mine && !e.annule).slice(0, 5), essai, accueil: auHero, calm, on }),
    pied($('footer'), { calm }),
  ];
  try {
    $('#mesbillets').hidden = !localStorage.getItem('8t-billet');
  } catch {}

  // ---------- Navigation ----------
  let trackV = -1,
    vers = 0; // étape de l'accueil à rejoindre en y arrivant
  function track(v) {
    if (Math.abs(v - trackV) < 0.001) return;
    trackV = v;
    const el = $('.track');
    el.style.setProperty('--v', v / 4);
    $$('button', el).forEach((b, i) => {
      b.classList.toggle('on', Math.round(v) === i);
      b.classList.toggle('past', i < Math.round(v));
    });
  }
  function swap(fn, clean) {
    if (calm || !document.startViewTransition || document.hidden) {
      fn();
      clean && clean();
      return;
    }
    const t = document.startViewTransition(fn);
    t.ready.catch(() => {});
    t.finished.catch(() => {}).then(() => clean && clean());
  }
  // /, /evenement/<nom>, /evenement/<nom>/places, /commande/<jeton>
  const url = (to, i = S.e) =>
    to === 'accueil'
      ? '/'
      : to === 'paiement'
        ? `/commande/${S.order.token}`
        : `/evenement/${EV[i].slug}${to === 'evenement' ? '' : '/places'}`;
  function route() {
    const [, a, slug, sub] = location.pathname.split('/'),
      i = EV.findIndex((e) => e.slug === slug);
    if (a === 'commande' && slug) return { to: 'paiement', i: S.e, token: slug };
    return a === 'evenement' && i >= 0
      ? { to: sub === 'places' ? sub : 'evenement', i }
      : { to: 'accueil', i: S.e };
  }
  const nav = (to) => {
    history.pushState(null, '', url(to));
    show();
  };
  const go = (to) => (to === 'paiement' ? reserve() : nav(to));
  function show() {
    const { to, i, token } = route();
    if (token && S.order?.token !== token) {
      send(`/orders/${token}`, 'GET').then(
        (o) => {
          if (EV.some((e) => e.slug === o.event)) commande(o);
          else return location.reload();
          show();
        },
        () => nav('accueil'),
      );
      return;
    }
    if (i !== S.e) {
      S.e = i;
      S.promo = '';
      S.seats = [];
      S.done = false;
      hall = null;
    }
    if (to !== 'accueil') ready(EV[i]);
    if (to === 'evenement' || to === 'places') actualise(i).catch(() => {});
    document.title = to === 'accueil' ? '8Tickets, le maestro de la billetterie' : `${EV[i].n} | 8Tickets`;
    const affiche = () => {
      page = to;
      delete document.body.dataset.ok;
      document.body.dataset.page = to;
      document.body.classList.remove('nuit');
      document.body.classList.toggle('surcouleur', to === 'accueil' || to === 'evenement');
      if (to === 'places') document.body.classList.add('nuit');
      $$('main>section').forEach((s) => (s.hidden = s.id !== to));
      scrollTo({ top: 0, behavior: 'instant' });
      document.body.style.cssText = vars(EV[to === 'accueil' ? act : S.e]);
      if (to !== 'accueil') track({ evenement: 0, places: 1, paiement: 2 }[to]);
      pages[to]();
      if (vers && to === 'accueil') loops.step(vers);
      vers = 0;
      save();
    };
    page
      ? swap(affiche, () =>
          $$('[data-vt]').forEach((x) => {
            x.style.viewTransitionName = '';
            delete x.dataset.vt;
          }),
        )
      : affiche();
  }
  const save = () => {
    try {
      sessionStorage.setItem(
        '8t',
        JSON.stringify(
          EV[S.e].mine
            ? {}
            : {
                slug: EV[S.e].slug,
                // Déjà payées, elles ne sont plus à choisir.
                ids: S.done ? [] : S.seats.map((s) => s.id),
                pay: S.pay,
                order: S.order?.status === 'pending' ? S.order.token : undefined,
              },
        ),
      );
    } catch {}
  };
  document.addEventListener(
    'click',
    (x) => {
      const b = x.target.closest(
        '[data-ev],[data-go],[data-rm],[data-vue],[data-auto],[data-plus],[data-moins],[data-home],[data-step],[data-f],[data-depot],[data-mur],[data-retrouver],[data-orga]',
      );
      if (!b) return;
      if (b.tagName === 'A') {
        if (x.metaKey || x.ctrlKey || x.shiftKey) return; // nouvel onglet
        x.preventDefault();
      }
      const d = b.dataset;
      if (d.ev) {
        if (S.e !== +d.ev || S.done) S.seats = [];
        if (S.e !== +d.ev || EV[+d.ev].mine) hall = null;
        if (S.e !== +d.ev) S.promo = '';
        S.done = false;
        S.e = +d.ev;
        const a = $('.cov', b);
        if (a) {
          a.dataset.vt = 1;
          a.style.viewTransitionName = 'affiche';
        }
        nav('evenement');
      } else if (d.go) go(d.go);
      else if (d.rm) {
        S.seats = S.seats.filter((s) => s.id !== d.rm);
        side();
      } else if (d.vue) {
        const s = S.seats.find((s) => s.id === d.vue);
        setPeek(s);
        V.seatV = s;
        V.yaw = 0;
        hint();
        if (V.W <= 900) scrollTo({ top: 0, behavior: smooth });
      } else if (d.plus) ajoute(laSalle().B[+d.plus]);
      else if (d.moins) toggle(S.seats.findLast((s) => s.b === laSalle().B[+d.moins]));
      else if (d.auto) auto(+d.auto);
      else if ('home' in d) {
        if (S.done) {
          S.seats = [];
          S.done = false;
          S.order = null;
        }
        if (page === 'accueil') scrollTo({ top: 0, behavior: smooth });
        else nav('accueil');
      } else if (d.step) {
        const i = +d.step;
        if (page === 'accueil') loops.step(i);
        else if (i < 3) go(['evenement', 'places', 'paiement'][i]);
        else if (i === 3) billets();
        else {
          vers = i;
          nav('accueil');
        }
      } else if (d.f) {
        filtre = d.f;
        const im = $$('.card');
        im.forEach((c) => (c.style.viewTransitionName = 'c' + c.dataset.ev));
        swap(
          () => {
            wall();
            $$('.card,.depot').forEach((c) => {
              c.classList.add('vu');
              if (c.dataset.ev) c.style.viewTransitionName = 'c' + c.dataset.ev;
            });
          },
          () => $$('.card').forEach((c) => (c.style.viewTransitionName = '')),
        );
      } else if ('mur' in d) $('#prog').scrollIntoView({ behavior: smooth });
      else if ('retrouver' in d) retrouver();
      else if ('orga' in d) organiser.showModal();
      else if ('depot' in d) {
        msg.textContent = '';
        dlg.showModal();
      }
    },
    on,
  );
  /** Étape « Billet » : rouvre le dernier achat fait sur cet appareil, ou aide à le retrouver. */
  function billets() {
    let token = S.done && S.order.token;
    try {
      token ||= localStorage.getItem('8t-billet');
    } catch {}
    if (!token) return retrouver();
    if (location.pathname.includes(token)) return;
    history.pushState(null, '', `/commande/${token}`);
    show();
  }
  const suivi = setInterval(() => {
    if (page === 'places' && !document.hidden) {
      actualise(S.e).catch(() => {});
      revente();
    }
  }, 15000);
  // Retour arrière depuis la page du prestataire : le navigateur ressort la page telle quelle.
  addEventListener('pageshow', (x) => x.persisted && page === 'paiement' && location.reload(), on);
  function horloge() {
    const c = $('#clock');
    if (!c || page !== 'paiement') return;
    const s = Math.max(0, Math.round((S.end - Date.now()) / 1000));
    c.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    if (!s) {
      S.seats = [];
      S.order = null;
      nav('places');
    }
  }
  const timer = setInterval(horloge, 500);
  let raf = 0;
  function tick(ms) {
    raf = requestAnimationFrame(tick);
    const t = ms / 1000;
    if (page === 'accueil') {
      loops.accueil(t);
      for (const f of fin) f(t);
    } else if (page === 'evenement' && teaser && EV[S.e].img) {
      const b = $('#teaser').getBoundingClientRect();
      if (b.top < innerHeight && b.bottom > 0) teaser.draw(t, laSalle(), EV[S.e]);
    } else if (page === 'places' && V && EV[S.e].img) {
      V.draw(t, laSalle(), EV[S.e]);
      mini.draw(t, laSalle(), EV[S.e]);
    }
  }
  (async () => {
    $('.track').innerHTML = ['Événement', 'Places', 'Paiement', 'Billet', 'Entrée']
      .map((s, i) => `<button data-step="${i}"><span>${s}</span></button>`)
      .join('');
    if (order) commande(order);
    await Promise.all([
      ready(EV[0]),
      ready(EV[route().i]),
      Promise.race([
        document.fonts.load('800 40px "Bricolage Grotesque"'),
        new Promise((r) => setTimeout(r, 2500)),
      ]),
    ]);
    if (stopper.signal.aborted) return;
    let d = {};
    try {
      d = JSON.parse(sessionStorage.getItem('8t')) || {};
    } catch {}
    S.pay = PAY[d.pay] ? d.pay : 0;
    if (!order) {
      S.e = route().i;
      if (d.slug === EV[S.e].slug) {
        // Une réservation encore ouverte reste celle de l'acheteur après un rechargement.
        const o = d.order && (await send(`/orders/${d.order}`, 'GET').catch(() => null));
        if (o?.status === 'pending') commande(o);
        S.seats = laSalle().S.filter((s) => d.ids?.includes(s.id));
      }
    }
    if (stopper.signal.aborted) return;
    home();
    addEventListener('popstate', show, on);
    show();
    raf = requestAnimationFrame(tick);
    for (const i of HERO()) await ready(EV[i]); // les autres affiches arrivent en arrière-plan
  })();
  brancherPartage(root, on);
  $('#versmur').onclick = () => $('#prog').scrollIntoView({ behavior: smooth });

  return () => {
    stopper.abort();
    cancelAnimationFrame(raf);
    clearInterval(timer);
    clearInterval(suivi);
    seen.disconnect();
    root.innerHTML = shell;
    document.body.style.cssText = '';
    delete document.body.dataset.ok;
  };
}
