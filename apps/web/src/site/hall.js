// Salle en 3D dessinée sur canvas 2D : scène à l'origine, public vers +z.
export const Hall = (() => {
  const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647,
    clamp = (v) => Math.min(1, Math.max(0, v));
  const RAD = Math.PI / 180,
    // Couleurs proposées pour les catégories ; les trois premières sont celles de la maquette.
    CAT = ['#E31837', '#FF93A3', '#FFFFFF', '#FFC24B', '#6FD3C7', '#8FA8FF', '#B78CFF', '#8BD46B'],
    TISSU = ['#3A0E17', '#45141F', '#320A12', '#501C27', '#3F1A21'];
  // Éventail devant la scène, en degrés, et écart entre deux rangs.
  const OUVERTURE = 120.5,
    RANG = 20,
    SIEGE = 17,
    // Debout : une personne tous les 13, un rang tous les 12.
    DEBOUT = [13, 12];
  /** Salle de la maquette : 910 places, trois couronnes de cinq blocs. */
  const STANDARD = {
    rings: [
      [216, 5],
      [378, 6],
      [548, 7],
    ].map(([start, n], k) => ({
      start,
      blocks: Array.from({ length: 5 }, (_, i) => ({
        id: 'ABCDEFGHIJKLMNO'[k * 5 + i],
        rows: Array.from({ length: n }, (_, j) => Math.floor((23.5 * RAD * (start + j * RANG) - 20) / SIEGE) + 1),
      })),
    })),
  };
  const ZONES = Object.fromEntries(
    STANDARD.rings.flatMap((g, k) => g.blocks.map((b) => [b.id, b.rows.map((_, j) => (k === 2 && j < 3 ? 1 : k))])),
  );
  /**
   * Position de chaque bloc et de chaque rang. Si un bloc est trop étroit pour ses
   * sièges, sa rangée recule : rien ne se chevauche jamais.
   */
  function layout(plan) {
    if (libre(plan)) return layoutLibre(plan);
    if (plan.scene === 'arene' || plan.scene === 'concert') return layoutArene(plan);
    if (plan.rangs === 'droits') return layoutDroit(plan);
    const EVENTAIL = plan.span ?? OUVERTURE;
    let end = 140;
    const blocks = [];
    plan.rings.forEach((g, k) => {
      const pas = EVENTAIL / g.blocks.length,
        w = (pas - 0.6) * RAD;
      let start = g.start ? Math.max(g.start, end + 60) : end + 76;
      for (const b of g.blocks)
        b.rows?.forEach((n, j) => (start = Math.max(start, ((n - 1) * SIEGE + 20) / w - j * RANG)));
      let last = start;
      g.blocks.forEach((b, i) => {
        const a = ((plan.span ? -EVENTAIL / 2 + 0.3 : -60) + i * pas + (pas - 0.6) / 2) * RAD;
        let rows;
        if (b.rows) rows = b.rows.map((n, j) => ({ R: start + j * RANG, n }));
        else {
          rows = [];
          for (let left = b.capacity, R = start; left > 0; R += DEBOUT[1]) {
            const n = Math.min(left, Math.max(1, Math.floor((w * R) / DEBOUT[0])));
            rows.push({ R, n });
            left -= n;
          }
        }
        const r1 = rows.at(-1).R;
        last = Math.max(last, r1);
        blocks.push({ id: b.id, debout: !b.rows, k, a, w, r0: start, r1, rows });
      });
      end = last;
    });
    return { blocks, fond: end, span: EVENTAIL };
  }
  /** Rangs droits, parallèles à la scène ; les blocs d'une rangée sont centrés, avec une allée entre eux. */
  function layoutDroit(plan) {
    const ALLEE = 52,
      large = (b) => Math.max(...b.rows) * SIEGE,
      total = (g) => g.blocks.reduce((n, b) => n + large(b) + ALLEE, -ALLEE),
      assis = plan.rings.filter((g) => g.blocks.every((b) => b.rows)),
      largeur = Math.max(assis.length ? Math.max(...assis.map(total)) : 900, 300);
    let end = 120;
    const blocks = [];
    plan.rings.forEach((g, k) => {
      const start = end + 66,
        debout = (largeur - ALLEE * (g.blocks.length - 1)) / g.blocks.length,
        ls = g.blocks.map((b) => (b.rows ? large(b) : debout));
      let x = -(ls.reduce((n, l) => n + l + ALLEE, -ALLEE) / 2),
        last = start;
      g.blocks.forEach((b, i) => {
        const l = ls[i],
          rows = b.rows ? b.rows.map((n, j) => ({ R: start + j * RANG, n })) : [];
        for (let left = b.rows ? 0 : b.capacity, R = start; left > 0; R += DEBOUT[1]) {
          const n = Math.min(left, Math.max(1, Math.floor(l / DEBOUT[0])));
          rows.push({ R, n });
          left -= n;
        }
        const r1 = rows.at(-1).R,
          c = x + l / 2;
        last = Math.max(last, r1);
        blocks.push({
          id: b.id,
          debout: !b.rows,
          droit: true,
          k,
          x: c,
          l,
          a: Math.atan2(c, (start + r1) / 2),
          r0: start,
          r1,
          rows,
        });
        x += l + ALLEE;
      });
      end = last;
    });
    return { blocks, fond: end, largeur, span: 0 };
  }
  /** Salle avec public tout autour : direction de chaque côté, en degrés (0 = vers la caméra). */
  const COTES = { face: 0, droite: 90, fond: 180, gauche: -90 },
    TERRAIN = { X: 475, Z: 255 },
    // Concert : milieu de la scène, au bout du terrain, et échelle de son décor.
    BOUT = { z: -562, k: 0.75, avant: -490 };
  /**
   * Le terrain au centre, des tribunes droites au bord, puis les gradins en arc
   * autour d'elles. Tout est repoussé vers l'extérieur jusqu'à ce que rien ne se touche.
   */
  function layoutArene(plan) {
    const ALLEE = 52,
      concert = plan.scene === 'concert',
      // En concert, le terrain est vu dans sa longueur : la scène est à un bout.
      [X, Z] = concert ? [TERRAIN.Z, TERRAIN.X] : [TERRAIN.X, TERRAIN.Z],
      blocks = [],
      arcs = [],
      bout = {},
      sol = {},
      auSol = (g) => concert && g.cote === 'sol',
      cote = (g) => (g.cote === 'sol' && !concert ? 'face' : (g.cote ?? 'face')),
      lateral = (g) => cote(g) === 'gauche' || cote(g) === 'droite',
      large = (g, b) => (b.rows ? Math.max(...b.rows) * SIEGE : (auSol(g) || lateral(g) ? 600 : 1000) / g.blocks.length),
      total = (g) => g.blocks.reduce((n, b) => n + large(g, b) + ALLEE, -ALLEE),
      // Sur le terrain, le public a plus de place : il occupe une bonne partie du sol.
      debout = (b, l, R0, k = 1) => {
        const rows = [];
        for (let left = b.capacity, R = R0; left > 0; R += DEBOUT[1] * k) {
          const e = DEBOUT[0] * k,
            n = Math.min(left, Math.max(1, Math.floor(l(R) / e)));
          rows.push({ R, n, e });
          left -= n;
        }
        return rows;
      },
      rings = plan.rings.map((g, k) => ({ ...g, k })),
      droit = (g) => g.rangs === 'droits' || auSol(g),
      // Le sol d'abord : les tribunes s'écartent pour lui laisser la place.
      droits = rings.filter(droit).sort((p, q) => auSol(q) - auSol(p)),
      demi = (choix) => Math.max(0, ...droits.filter(choix).map((g) => total(g) / 2)),
      flanc = demi(concert ? (g) => !lateral(g) : lateral),
      debut = (g) => {
        if (auSol(g)) return BOUT.avant + 70;
        if (concert) return lateral(g) ? Math.max(X + 100, flanc + 70) : cote(g) === 'fond' ? 800 : Math.max(Z + 60, (bout.sol ?? 0) + 60);
        return lateral(g) ? X + 60 : Math.max(Z + 100, flanc + 70);
      };
    let coin = Math.hypot(X, Z),
      fond = coin,
      haut = 0;
    for (const g of droits) {
      const c = cote(g),
        start = c in bout ? bout[c] + 60 : debut(g),
        base = auSol(g) ? 4 : sol[c] ? sol[c] + 26 : 10,
        pas = auSol(g) ? 0 : 10;
      let x = -total(g) / 2;
      // Concert : les tribunes de côté partent du fond de la salle et s'arrêtent à la scène.
      if (concert && lateral(g)) x = c === 'droite' ? -(Z + 200) : Z + 200 - total(g);
      for (const b of g.blocks) {
        const l = large(g, b),
          rows = (b.rows ? b.rows.map((n, j) => ({ R: start + j * RANG, n })) : debout(b, () => l, start, auSol(g) ? 1.4 : 1)).map((r, j) => ({
            ...r,
            y: b.rows || sol[c] ? base + j * pas : 4,
          })),
          r1 = rows.at(-1).R;
        blocks.push({ id: b.id, debout: !b.rows, droit: true, o: (COTES[c] ?? 0) * RAD, k: g.k, x: x + l / 2, l, a: (COTES[c] ?? 0) * RAD, r0: start, r1, rows });
        bout[c] = Math.max(bout[c] ?? -Infinity, r1);
        sol[c] = Math.max(sol[c] ?? 0, rows.at(-1).y);
        haut = Math.max(haut, sol[c]);
        coin = Math.max(coin, Math.hypot(Math.max(-x, x + l), r1));
        x += l + ALLEE;
      }
    }
    fond = Math.max(fond, coin);
    for (const g of rings.filter((r) => !droit(r))) {
      const span = g.span ?? 120,
        centre = COTES[cote(g)],
        pas = span / g.blocks.length,
        w = (pas - 0.6) * RAD,
        // Gradins déjà posés dans la même direction, même en partie.
        dessous = arcs.filter((q) => {
          const d = Math.abs(((q.centre - centre + 540) % 360) - 180);
          return d < (q.span + span) / 2;
        });
      let start = Math.max(coin + 70, ...dessous.map((q) => q.r1 + 60));
      for (const b of g.blocks) b.rows?.forEach((n, j) => (start = Math.max(start, ((n - 1) * SIEGE + 20) / w - j * RANG)));
      const base = Math.max(haut + 40, ...dessous.map((q) => q.y + 26)),
        arc = { centre, span, r0: start, r1: start, y: base, base };
      g.blocks.forEach((b, i) => {
        const rows = (b.rows ? b.rows.map((n, j) => ({ R: start + j * RANG, n })) : debout(b, (R) => w * R, start)).map((r, j) => ({ ...r, y: base + j * 12 })),
          { R: r1, y } = rows.at(-1);
        blocks.push({ id: b.id, debout: !b.rows, k: g.k, a: (centre - span / 2 + (i + 0.5) * pas) * RAD, w, r0: start, r1, rows });
        arc.r1 = Math.max(arc.r1, r1);
        arc.y = Math.max(arc.y, y);
      });
      arcs.push(arc);
      fond = Math.max(fond, arc.r1);
    }
    // Derrière la scène, le mur et les bancs vides de la salle restent visibles.
    const modele = arcs.find((q) => q.centre === 0);
    if (concert && modele && !arcs.some((q) => q.centre === 180)) arcs.push({ ...modele, centre: 180, vide: true });
    return {
      blocks,
      fond,
      span: 360,
      arene: { X, Z, arcs, toit: fond + 70, y: Math.max(haut, ...arcs.map((q) => q.y)) + 150, ...(concert && { bout: BOUT }) },
    };
  }
  /** Plan dessiné à la main : chaque bloc porte sa position (`pos`). */
  const libre = (plan) => !!plan.rings[0]?.blocks[0]?.pos;
  /**
   * Chaque bloc là où le super admin l'a posé. `pos` : milieu du premier rang (x, z),
   * direction du dossier en degrés (o), rayon du premier rang s'il est en arc (r),
   * largeur d'une zone debout (l), hauteur du premier rang autour d'un terrain (h).
   */
  function layoutLibre(plan) {
    const concert = plan.scene === 'concert',
      autour = concert || plan.scene === 'arene',
      [X, Z] = concert ? [TERRAIN.Z, TERRAIN.X] : [TERRAIN.X, TERRAIN.Z],
      blocks = [];
    let fond = autour ? Math.hypot(X, Z) : 1,
      large = 300,
      ciel = 0;
    plan.rings.forEach((g, k) => {
      const sol = concert && g.cote === 'sol';
      for (const b of g.blocks) {
        const { x, z, o, r, l: largeur = 300, h = 10 } = b.pos,
          a = o * RAD,
          [si, co] = [Math.sin(a), Math.cos(a)],
          // Tribune droite : distance le long de sa direction, puis décalage sur le côté.
          start = r ?? x * si + z * co,
          e = sol ? DEBOUT[0] * 1.4 : DEBOUT[0],
          siege = b.pos.e ?? SIEGE,
          cx = r ? x - r * si : 0,
          cz = r ? z - r * co : 0,
          rows = [];
        if (b.rows) b.rows.forEach((n, j) => rows.push({ R: start + j * (b.pos.p ?? RANG), n, dx: b.dec?.[j] ?? 0 }));
        else
          for (let left = b.capacity, R = start; left > 0; R += DEBOUT[1] * (sol ? 1.4 : 1)) {
            const n = Math.min(left, Math.max(1, Math.floor((r ? (largeur / r) * R : largeur) / e + 1e-3)));
            rows.push({ R, n, e });
            left -= n;
          }
        rows.forEach((q, j) => {
          if (autour) q.y = sol ? 4 : h + (b.rows || r || h > 10 ? j * (r ? 12 : 10) : 0);
          // Distance du milieu du rang à la scène : elle donne sa hauteur.
          else if (r) q.D = Math.hypot(cx + si * q.R, cz + co * q.R);
          ciel = Math.max(ciel, q.y ?? 0);
        });
        const r1 = rows.at(-1).R,
          l = b.rows ? Math.max(...rows.map((q) => q.n + 2 * Math.abs(q.dx))) * siege : largeur,
          f = { id: b.id, debout: !b.rows, k, a, o: a, r0: start, r1, rows, h, e: siege };
        if (r) {
          Object.assign(f, { cx, cz, w: b.rows ? Math.max(...rows.map((q) => ((q.n - 1 + 2 * Math.abs(q.dx)) * siege + 20) / q.R)) : largeur / r });
          fond = Math.max(fond, ...rows.map((q) => q.D ?? Math.hypot(cx + si * q.R, cz + co * q.R)));
        } else {
          const c = x * co - z * si;
          Object.assign(f, { droit: true, x: c, l });
          large = Math.max(large, 2 * (Math.abs(c) + l / 2));
          fond = Math.max(fond, autour ? Math.hypot(Math.abs(c) + l / 2, r1) : r1);
        }
        blocks.push(f);
      }
    });
    const plat = { blocks, fond, libre: true };
    if (!autour) return { ...plat, span: 180, ...(plan.rangs === 'droits' && { largeur: large }) };
    // Murs sous les gradins en arc restés autour du terrain ; un bloc déplacé n'en a plus.
    const arcs = [];
    plan.rings.forEach((_, k) => {
      const tour = blocks.filter((b) => b.k === k && !b.droit && Math.hypot(b.cx, b.cz) < 1.5).sort((p, q) => p.a - q.a),
        lien = (p, q) => p && q && Math.abs(p.r0 - q.r0) < 2 && q.a - p.a < (p.w + q.w) / 2 + 0.06;
      tour.forEach((b, i) => {
        const [p, q] = [tour[i - 1], tour[i + 1]],
          de = lien(p, b) ? (p.a + b.a) / 2 : b.a - b.w / 2,
          a2 = lien(b, q) ? (b.a + q.a) / 2 : b.a + b.w / 2;
        arcs.push({ centre: (de + a2) / 2 / RAD, span: (a2 - de) / RAD, r0: b.r0, r1: b.r1, base: b.h, y: b.rows.at(-1).y, libre: true });
      });
    });
    const devant = arcs.filter((q) => Math.abs(q.centre) < 90);
    if (concert && devant.length && !arcs.some((q) => Math.abs(q.centre) > 120)) {
      const q = devant.reduce((p, c) => (c.r0 < p.r0 ? c : p)),
        bords = devant.filter((c) => c.r0 === q.r0).flatMap((c) => [c.centre - c.span / 2, c.centre + c.span / 2]);
      arcs.push({ ...q, libre: false, centre: 180, span: Math.min(170, Math.max(...bords) - Math.min(...bords)), vide: true });
    }
    return { ...plat, span: 360, arene: { X, Z, arcs, toit: fond + 70, y: ciel + 150, ...(concert && { bout: BOUT }) } };
  }
  /** Le même plan, avec la position de chaque bloc écrite : il devient modifiable à la main. */
  function figer(plan) {
    if (libre(plan)) return plan;
    const { blocks, arene } = layout(plan),
      ici = new Map(blocks.map((b) => [b.id, b])),
      n = (v) => Math.round(v * 100) / 100;
    return {
      ...(plan.rangs && { rangs: plan.rangs }),
      ...(plan.scene && { scene: plan.scene }),
      ...(plan.portes && { portes: plan.portes }),
      rings: plan.rings.map((g) => ({
        ...(g.cote && { cote: g.cote }),
        blocks: g.blocks.map((b) => {
          const s = ici.get(b.id),
            o = s.droit ? (s.o ?? 0) : s.a,
            x = s.droit ? s.x : 0,
            [si, co] = [Math.sin(o), Math.cos(o)];
          return {
            ...b,
            pos: {
              x: n(si * s.r0 + co * x),
              z: n(co * s.r0 - si * x),
              o: n(o / RAD),
              ...(!s.droit && { r: n(s.r0) }),
              ...(s.debout && { l: n(s.droit ? s.l : s.w * s.r0) }),
              ...(arene && { h: n(s.rows[0].y) }),
            },
          };
        }),
      })),
    };
  }
  /** Contour d'un bloc vu de haut, avec une petite marge : [x, z] de chaque point. */
  function contour(b, marge = 8) {
    const o = b.droit ? (b.o ?? 0) : b.a,
      [si, co] = [Math.sin(o), Math.cos(o)];
    if (!b.debout) {
      // Bloc assis : le contour suit le bout de chaque rang, même quand ils sont inégaux.
      const e = b.e ?? SIEGE,
        bout = (q, R, sens) => {
          const u = ((sens * q.n) / 2 + (q.dx ?? 0)) * e;
          if (b.droit) return [si * R + co * (b.x + u), co * R - si * (b.x + u)];
          return [(b.cx ?? 0) + Math.sin(o + u / R) * R, (b.cz ?? 0) + Math.cos(o + u / R) * R];
        },
        cote = (sens) => b.rows.flatMap((q) => [bout(q, q.R - marge, sens), bout(q, q.R + marge, sens)]),
        // Le premier et le dernier rang d'un arc sont courbes.
        courbe = (q, R) => Array.from({ length: 7 }, (_, i) => bout({ ...q, n: q.n * ((i + 1) / 4 - 1) }, R, 1));
      return [...courbe(b.rows[0], Math.max(1, b.r0 - marge)), ...cote(1), ...courbe(b.rows.at(-1), b.r1 + marge).reverse(), ...cote(-1).reverse()];
    }
    if (b.droit) {
      const l = b.l / 2;
      return [[b.x - l, b.r0 - marge], [b.x + l, b.r0 - marge], [b.x + l, b.r1 + marge], [b.x - l, b.r1 + marge]].map(([x, R]) => [si * R + co * x, co * R - si * x]);
    }
    const n = 8,
      bord = (R, sens) => Array.from({ length: n + 1 }, (_, i) => {
        const a = o + sens * b.w * (i / n - 0.5);
        return [(b.cx ?? 0) + Math.sin(a) * R, (b.cz ?? 0) + Math.cos(a) * R];
      });
    return [...bord(Math.max(1, b.r0 - marge), 1), ...bord(b.r1 + marge, -1)];
  }
  /** Palais des congrès : demi-largeur de la scène, puis la salle, une demi-ellipse. */
  const DOME = { L: 360, z: 95, X: 1120, Z: 1037 };
  /** Bord de la scène, bombé vers le public, de gauche à droite. */
  const devant = () => Array.from({ length: 13 }, (_, i) => [((i / 6) - 1) * DOME.L, 110 - 41 * (i / 6 - 1) ** 2]);
  /** Place prise par la scène ou le terrain, vue de haut. */
  function emprise(plan) {
    const cadre = (x, z0, z1) => [[-x, z0], [x, z0], [x, z1], [-x, z1]];
    if (plan.scene === 'arene') return cadre(TERRAIN.X, -TERRAIN.Z, TERRAIN.Z);
    if (plan.scene === 'concert') return cadre(480 * BOUT.k, BOUT.z - 190 * BOUT.k, BOUT.z + 96 * BOUT.k);
    if (plan.scene === 'halle') return cadre(480, -60, 96);
    if (plan.scene === 'dome') return devant().concat([[DOME.L, -90], [-DOME.L, -90]]);
    if (plan.scene) return Array.from({ length: 24 }, (_, i) => [Math.sin((i / 12) * Math.PI) * 172, Math.cos((i / 12) * Math.PI) * 172 - 30]);
    return [[-150, 14], [150, 14], [128, 66], [70, 118], [0, 142], [-70, 118], [-128, 66]];
  }
  /** `zones` : catégorie de chaque rang, -1 si le rang n'est pas en vente. */
  function make(ei, { plan = STANDARD, zones = ZONES, colors = CAT } = {}) {
    const r = rng(911 + ei * 77),
      B = [],
      S = [],
      { blocks, fond, largeur, arene, libre: main } = layout(plan),
      fiche = Object.fromEntries(plan.rings.flatMap((g) => g.blocks.map((b) => [b.id, b]))),
      // Sièges retirés du plan : leur place reste vide, les autres gardent leur numéro.
      sans = Object.fromEntries(plan.rings.flatMap((g) => g.blocks.map((b) => [b.id, new Set(b.sans)]))),
      // Une grande salle est vue de plus loin, avec une pente plus douce.
      // Salle irrégulière : on vise le milieu de ce qu'il y a à voir, portes comprises, et tout doit tenir.
      bouts = plan.scene === 'dome' && main ? [...blocks.flatMap((b) => contour(b)), ...(plan.portes ?? []).map((p) => [p.x, p.z])] : [[0, 0]],
      mx = (Math.min(...bouts.map((p) => p[0])) + Math.max(...bouts.map((p) => p[0]))) / 2,
      u = largeur ? Math.max(1, largeur / 960, fond / 760) : Math.max(1, fond / (arene ? 590 : plan.scene === 'dome' ? 790 : 668), ...bouts.map(([x, z]) => (1.9 * Math.abs(x - mx) + 0.78 * z + 90) / 1440)),
      pente = fond > 668 ? (0.3 * 468) / (fond - 200) : 0.3,
      // Centres des blocs exacts de la maquette, pour les mêmes mouvements de caméra.
      maquette = !main && plan.rings.map((g) => g.start).join() === '216,378,548',
      // Rangs droits : parterre presque plat, puis de plus en plus haut vers le fond.
      haut = (R, plat) => {
        if (plat) return 4;
        return largeur ? 8 + 0.24 * fond * (Math.max(0, R - 186) / fond) ** 2 : 8 + (R - 200) * pente;
      };
    for (const g of blocks) {
      const sold = [0.2, 0.35, 0.55, 0.86, 0.4][Math.floor(r() * 5)],
        plat = g.debout && g.k === 0,
        b = { id: g.id, k: g.k, debout: g.debout, seats: [], lift: 0 };
      let m = 0,
        avant = 0;
      const { suite, inverse } = fiche[g.id];
      g.rows.forEach(({ R, n, D = R, e = DEBOUT[0], dx = 0, y = haut(D, plat) }, j) => {
        const cat = zones[g.id]?.[g.debout ? 0 : j] ?? -1;
        for (let s = 0; s < n; s++) {
          if (sans[g.id].has(`${j + 1}-${s + 1}`)) continue;
          const cote = ((inverse ? n - 1 - s : s) - (n - 1) / 2 + dx) * (g.debout ? e : (g.e ?? SIEGE)),
            l = g.x + cote,
            a = g.droit ? (g.o ?? 0) + Math.atan2(l, R) : g.a + cote / R,
            // Tribune droite d'un autre côté du terrain : on la fait tourner.
            [sx, sz] = !g.droit
              ? [(g.cx ?? 0) + Math.sin(a) * R, (g.cz ?? 0) + Math.cos(a) * R]
              : g.o
                ? [Math.sin(g.o) * R + Math.cos(g.o) * l, Math.cos(g.o) * R - Math.sin(g.o) * l]
                : [l, R],
            q = {
              x: sx,
              z: sz,
              y,
              R,
              a,
              b,
              row: g.debout ? 0 : j + 1,
              num: g.debout ? ++m : avant + s + 1,
              debout: g.debout,
              // Direction du dossier : le siège regarde la scène ou le terrain.
              o: g.droit ? (g.o ?? 0) : a,
              cat,
              col: colors[cat],
              // Pas en vente : dessinée, mais on ne peut pas la choisir.
              off: cat < 0,
              sold: r() < sold,
              id: g.debout ? `${g.id}/${m}` : g.id + (j + 1) + '-' + (avant + s + 1),
              k: 0,
              ph: r() * 6.28,
              tint: TISSU[Math.floor(r() * 5)],
            };
          b.seats.push(q);
          S.push(q);
        }
        if (suite) avant += n;
      });
      const R = maquette ? [265, 431, 616][g.k] : (g.r0 + g.r1) / 2;
      b.R = R;
      b.a = g.a;
      b.prof = Math.max(0, g.r1 - g.r0 - 120);
      b.droit = g.droit;
      b.c = g.droit ? [g.x, haut(R, plat), R] : [Math.sin(b.a) * R, haut(R, plat), Math.cos(b.a) * R];
      if (arene || main) {
        // Direction vers l'extérieur, pour placer la caméra derrière le bloc.
        b.n = [Math.sin(g.a), Math.cos(g.a)];
        if (arene) b.vise = arene.bout ? [0, 125, arene.bout.z] : [0, 165, 0];
        const x = g.droit ? g.x : 0,
          y = (q) => q.y ?? haut(q.D ?? q.R, plat);
        b.c = [(g.cx ?? 0) + b.n[0] * R + b.n[1] * x, (y(g.rows[0]) + y(g.rows.at(-1))) / 2, (g.cz ?? 0) + b.n[1] * R - b.n[0] * x];
      }
      b.free = b.seats.filter((s) => !s.sold && !s.off).length;
      B.push(b);
    }
    S.sort(largeur ? (p, q) => p.z - q.z : (p, q) => p.R - q.R);
    const portes = (plan.portes ?? []).map((p) => ({
      ...p,
      o: p.o !== undefined ? p.o * RAD : Math.atan2(p.x, p.z),
      // Une porte est à la hauteur des rangs voisins ; autour d'un terrain, au sol.
      y: arene ? 0 : Math.max(0, haut(Math.min(fond, largeur ? p.z : Math.hypot(p.x, p.z)), false)),
      titre: titrePorte(p),
    }));
    return { B, S, portes, ei, u, mx, scene: plan.scene, arene, libre: main, sieges: plan.scene === 'halle' ? 'fauteuil' : 'coque' };
  }
  /** « Entrée Business et First », « Entrée et sortie »… */
  const titrePorte = ({ type, nom = '' }) => ({ entree: 'Entrée', sortie: 'Sortie', mixte: 'Entrée et sortie' })[type] + (nom ? ` ${nom}` : '');
  /** Nom court d'un bloc : « C » pour « C Business ». */
  const court = (b) => (b.debout ? (b.nom ?? b.id) : b.id.split(' ')[0]);
  /** Les portes : une embrasure éclairée et son nom, qui reste dans l'image. */
  function portes(cx, P, hl, W, a = 1) {
    cx.save();
    cx.textAlign = 'center';
    const dessus = P.oeil > 480,
      r = W < 700 ? 11 : 15,
      t = W < 700 ? 10.5 : 12.5,
      // Les noms des blocs, à ne pas couvrir.
      noms = dessus ? hl.B.map((b) => P(b.c[0], b.c[1] + 30, b.c[2])) : [];
    for (const { x, y, z, o, type, nom, titre: entier } of hl.portes) {
      // D'en haut, la porte se tourne vers la caméra : vue par la tranche, elle disparaîtrait.
      const q0 = dessus ? Math.atan2(P.cam[0] - x, P.cam[2] - z) : o,
        [si, co] = [Math.sin(q0), Math.cos(q0)],
        pt = (u, h) => P(x + co * u, y + h, z - si * u),
        cadre = (l, h) => [pt(-l, 0), pt(-l, h), pt(l, h), pt(l, 0)],
        [bas, tete] = [pt(0, 0), pt(0, 74)];
      if ([...cadre(30, 70), tete].some((p) => p[3] < 30)) continue;
      cx.globalAlpha = a;
      cx.fillStyle = type === 'sortie' ? '#FF93A3' : '#E31837';
      poly(cx, cadre(30, 70));
      cx.fill();
      cx.fillStyle = '#FFF4DF';
      poly(cx, cadre(23, 62));
      cx.fill();
      // Hors de l'image, la porte ne laisse pas son nom sur le bord.
      if (tete[0] < -20 || tete[0] > W + 20) continue;
      // Petit écran : un nom court, sinon il couvre les blocs.
      const titre = W < 700 && type === 'mixte' && !nom ? 'Porte' : entier;
      cx.font = `600 ${t}px Inter,Arial`;
      const l = cx.measureText(titre).width / 2 + 9,
        m = Math.min(W - l - 4, Math.max(l + 4, tete[0])),
        places = dessus ? [bas[1] + t * 1.3, tete[1] - t] : [tete[1] - t],
        libre = places.find((v) => !noms.some((q) => Math.abs(q[0] - m) < l + r && Math.abs(q[1] - v) < t + r));
      // Une porte sans nom se passe d'étiquette plutôt que de cacher une lettre.
      if (libre === undefined && !nom) continue;
      const v = libre ?? places.at(-1);
      cx.fillStyle = 'rgba(28,4,8,.86)';
      cx.beginPath();
      cx.roundRect(m - l, v - t * 0.9, l * 2, t * 1.8, t * 0.9);
      cx.fill();
      cx.fillStyle = '#FFFFFF';
      cx.fillText(titre, m, v + t * 0.35);
    }
    cx.restore();
  }
  /** Public tout autour : les places de la plus lointaine à la plus proche de la caméra. */
  function ordre(hl, cam) {
    if (hl.sieges === 'fauteuil' && !hl.libre) {
      // Dans un rang, du plus loin au plus près de la caméra : un fauteuil cache son voisin.
      const x = cam.e[0];
      if (!(Math.abs(hl.vuDe - x) < 2)) {
        hl.vuDe = x;
        hl.S.sort((p, q) => p.z - q.z || Math.abs(q.x - x) - Math.abs(p.x - x));
      }
      return hl.S;
    }
    if (!hl.arene && !hl.libre) return hl.S;
    const dx = cam.t[0] - cam.e[0],
      dz = cam.t[2] - cam.e[2];
    for (const s of hl.S) s.d = s.x * dx + s.z * dz;
    hl.tri ??= [...hl.S];
    return hl.tri.sort((p, q) => q.d - p.d);
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    norm = (a) => {
      const l = Math.hypot(...a) || 1;
      return a.map((v) => v / l);
    },
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // Renvoie une fonction (x,y,z) -> [écranX, écranY, échelle, profondeur]
  function projector(c, X, Y) {
    const f = norm(sub(c.t, c.e)),
      r = norm(cross(f, [0, 1, 0])),
      u = cross(r, f),
      [ex, ey, ez] = c.e;
    const P = (x, y, z) => {
      const a = x - ex,
        b = y - ey,
        d = z - ez,
        w = Math.max(0.01, a * f[0] + b * f[1] + d * f[2]),
        k = c.f / w;
      return [
        X + (a * r[0] + b * r[1] + d * r[2]) * k,
        Y - (a * u[0] + b * u[1] + d * u[2]) * k,
        k,
        a * f[0] + b * f[1] + d * f[2],
      ];
    };
    P.oeil = ey; // hauteur de la caméra
    P.cam = c.e;
    return P;
  }
  const mix = (a, b, k) => ({
    e: a.e.map((v, i) => v + (b.e[i] - v) * k),
    t: a.t.map((v, i) => v + (b.t[i] - v) * k),
    f: a.f + (b.f - a.f) * k,
  });
  const cams = {
    face: (W, H, u = 1, mx = 0) => ({ e: [mx, 520 * u, 1250 * u], t: [mx, 110, 60], f: Math.min(H * 1.35, W * 1.15) }),
    vue: (W, H, yaw = 0, z = 1, u = 1, arene, mx = 0) => {
      const d = (900 * u) / z;
      return {
        e: [mx + Math.sin(yaw) * d, ((W < 700 ? 1250 : 770) * u) / z, (arene ? 0 : 330 * u) + Math.cos(yaw) * d],
        t: [mx, 30, arene ? 0 : (W < 700 ? 330 : 300) * u],
        f: Math.min(H * 1.2, W * (W < 700 ? 1.14 : 0.84)),
      };
    },
    bloc: (b, W, H) => {
      if (b.n) {
        const d = 235 + b.prof;
        return {
          e: [b.c[0] + b.n[0] * d, b.c[1] + 215 + b.prof, b.c[2] + b.n[1] * d],
          t: [b.c[0] - b.n[0] * 60, b.c[1] - 6, b.c[2] - b.n[1] * 60],
          f: Math.min(H * 1.15, W * 1.15),
        };
      }
      const R = b.R + 235 + b.prof;
      return {
        e: b.droit ? [b.c[0], b.c[1] + 215 + b.prof, R] : [Math.sin(b.a) * R, b.c[1] + 215 + b.prof, Math.cos(b.a) * R],
        t: b.droit ? [b.c[0] * 0.94, b.c[1] - 6, b.c[2] - 60] : [b.c[0] * 0.8, b.c[1] - 6, b.c[2] * 0.8],
        f: Math.min(H * 1.15, W * 1.15),
      };
    },
    siege: (s, W, H) => ({ e: [s.x, s.y + 27, s.z], t: s.b.vise ?? [0, 118, -60], f: Math.min(H * 0.95, W * 1.05) }),
  };
  const SC = { z: -70, y: 52, w: 400, h: 235 };
  const screenBox = (img) => {
    const q = img.width / img.height,
      w = Math.min(SC.w, SC.h * q),
      h = w / q;
    return { w, h, y: SC.y };
  };
  // Dessine une image sur une surface quelconque : P(u,v) -> [x,y]
  function quad(cx, img, P, a = 1, courbe = false) {
    if (a <= 0.01) return;
    const n = 26,
      m = 8,
      w = img.width / n,
      h = img.height / m;
    cx.save();
    cx.globalAlpha = a;
    const T = cx.getTransform();
    const flat = (() => {
      const p = P(0, 0),
        q = P(1, 0),
        r = P(0, 1),
        s = P(1, 1);
      return Math.hypot(q[0] + r[0] - p[0] - s[0], q[1] + r[1] - p[1] - s[1]) < 0.6;
    })();
    if (flat && !courbe) {
      const p = P(0, 0),
        q = P(1, 0),
        r = P(0, 1);
      cx.transform(
        (q[0] - p[0]) / img.width,
        (q[1] - p[1]) / img.width,
        (r[0] - p[0]) / img.height,
        (r[1] - p[1]) / img.height,
        p[0],
        p[1],
      );
      cx.drawImage(img, 0, 0);
    } else
      for (let j = 0; j < m; j++)
        for (let i = 0; i < n; i++) {
          const p = P(i / n, j / m),
            q = P((i + 1) / n, j / m),
            r = P(i / n, (j + 1) / m);
          cx.setTransform(T);
          cx.transform((q[0] - p[0]) / w, (q[1] - p[1]) / w, (r[0] - p[0]) / h, (r[1] - p[1]) / h, p[0], p[1]);
          const e = 1.2 / Math.max(0.2, Math.hypot(q[0] - p[0], q[1] - p[1]) / w);
          cx.drawImage(img, i * w, j * h, w, h, 0, 0, w + (i < n - 1 ? e : 0), h + (j < m - 1 ? e : 0));
        }
    cx.restore();
  }
  const poly = (cx, pts) => {
    cx.beginPath();
    pts.forEach((p, i) => (i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1])));
    cx.closePath();
  };
  const trait = (cx, pts) => {
    cx.beginPath();
    pts.forEach((p, i) => (i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1])));
    cx.stroke();
  };
  /** Anoumabo : la lagune et la ville derrière la scène, la grande voile et ses piliers. */
  function lagune(cx, P, t, a) {
    // Une facette derrière la caméra n'est pas dessinée.
    const face = (pts, c, o = 1) => {
      if (pts.some((p) => p[3] < 20)) return;
      cx.globalAlpha = a * o;
      cx.fillStyle = c;
      poly(cx, pts);
      cx.fill();
    };
    for (let i = -14; i < 14; i++) {
      const x = i * 260;
      face([P(x, 0, -340), P(x + 262, 0, -340), P(x + 262, 0, -1500), P(x, 0, -1500)], '#3A0A16');
      const h = 40 + ((i * i * 37 + i * 53 + 1100) % 110);
      face([P(x + 20, 0, -1500), P(x + 200, 0, -1500), P(x + 200, h, -1500), P(x + 20, h, -1500)], '#5A1420', 0.8);
      for (let k = 0; k < 3; k++) {
        const z = -430 - k * 300 - ((i * 71 + 1120) % 160),
          d = Math.sin(t * 0.6 + i * 2.1 + k) * 26,
          p = P(x + 40 + d, 0, z),
          q = P(x + 150 + d, 0, z);
        if (p[3] < 20 || q[3] < 20) continue;
        cx.globalAlpha = a * (0.22 + 0.14 * Math.sin(t + i + k * 2));
        cx.strokeStyle = '#FF93A3';
        cx.lineWidth = 1.6;
        trait(cx, [p, q]);
      }
    }
    // La voile : basse derrière la scène, tendue vers une pointe et deux ailes.
    const n = 16,
      bas = (s) => P(s * 250, 6, -330 + s * s * 50),
      haut = (s) => P(s * 390, 440 - 250 * Math.abs(s) ** 0.62, -250 + s * s * 130);
    for (let i = 0; i < n; i++) {
      const s = (i / n) * 2 - 1,
        e = ((i + 1) / n) * 2 - 1;
      face([bas(s), bas(e), haut(e), haut(s)], i % 2 ? '#E9D3CF' : '#F6E6E2', 0.34 + 0.2 * (1 - Math.abs(s)));
    }
    cx.globalAlpha = a * 0.9;
    cx.strokeStyle = '#FFFFFF';
    cx.lineWidth = 1.5;
    const bord = Array.from({ length: n * 2 + 1 }, (_, i) => haut(i / n - 1));
    if (bord.every((p) => p[3] > 20)) trait(cx, bord);
  }
  /** Les piliers plus proches que la scène se dessinent après elle. */
  function piliers(cx, P, a, devant) {
    for (const [x, z, h] of [
      [-262, -210, 265],
      [262, -210, 265],
      [-228, -8, 210],
      [228, -8, 210],
    ]) {
      const p = P(x, 0, z),
        q = P(x, h, z);
      if (p[3] < P(0, 0, -30)[3] !== devant) continue;
      if (p[3] < 20 || q[3] < 20) continue;
      cx.globalAlpha = a * 0.8;
      cx.strokeStyle = '#D9BDBB';
      cx.lineCap = 'round';
      cx.lineWidth = Math.max(1.5, 13 * p[2]);
      trait(cx, [p, q]);
    }
  }
  /** Parc des expositions : scène large, rideaux, mur d'écran et voûte de poutrelles semée d'ampoules. */
  function halle(cx, P, img, t, cols, a, screen) {
    // Vue d'en haut, seules les travées derrière la scène sont dessinées : elles cacheraient les places.
    const dedans = P.oeil < 480;
    for (let k = dedans ? 9 : 2; k >= 0; k--) {
      const z = -330 + k * 135,
        pts = Array.from({ length: 29 }, (_, i) => {
          const q = ((i / 28) * 2 - 1) * 90 * RAD;
          return [Math.sin(q) * 1080, 60 + Math.cos(q) ** 0.8 * 560, z];
        });
      for (let i = 0; i < 28; i++) {
        const p = P(...pts[i]),
          q = P(...pts[i + 1]),
          r = P(pts[i][0], pts[i][1] - 26, z),
          s = P(pts[i + 1][0], pts[i + 1][1] - 26, z);
        if (Math.min(p[3], q[3], r[3], s[3]) < 40) continue;
        cx.globalAlpha = a * 0.5;
        cx.strokeStyle = '#7A2A36';
        cx.lineWidth = 1.2;
        trait(cx, [r, p, q]);
        trait(cx, i % 2 ? [r, q] : [p, s]);
        trait(cx, [r, s]);
        if (i % 3 !== k % 3 || i < 3 || i > 25) continue;
        const l = Math.max(1, Math.min(7, 7 * r[2]));
        cx.fillStyle = '#FFF';
        cx.globalAlpha = a * 0.16;
        cx.beginPath();
        cx.arc(r[0], r[1], l * 2.4, 0, 7);
        cx.fill();
        cx.globalAlpha = a * (0.7 + 0.3 * Math.sin(t * 1.3 + i * 2 + k));
        cx.beginPath();
        cx.arc(r[0], r[1], l, 0, 7);
        cx.fill();
      }
    }
    plateau(cx, P, img, t, cols, a, screen);
  }
  /** Palais des congrès : murs ocre et coupole percés d'éclats de lumière, rideau doré. */
  function dome(cx, P, img, t, cols, a, screen) {
    const face = (pts, c, o = 1) => {
        if (pts.some((p) => p[3] < 8)) return;
        cx.globalAlpha = a * o;
        cx.fillStyle = c;
        poly(cx, pts);
        cx.fill();
      },
      // Toujours les mêmes éclats : `h` ne dépend que de leur place.
      h = (i, k, n) => (((i * 73 + k * 151 + n * 97 + i * k * 31) % 101) + 101) % 101 / 101,
      dedans = P.oeil < 480,
      n = 40,
      // k : 0 au pied du mur, 1 en haut du mur, puis la coupole jusqu'au centre.
      pt = (i, k) => {
        const q = (i / n) * 2 * Math.PI,
          v = Math.max(0, k - 1) / 6,
          r = Math.cos((v * Math.PI) / 2);
        // Derrière la scène, la salle s'arrête au mur du rideau.
        return P(Math.sin(q) * DOME.X * r, k < 1 ? k * 190 : 190 + 330 * Math.sin((v * Math.PI) / 2), Math.max(-150, DOME.z + Math.cos(q) * DOME.Z * r));
      };
    for (let k = dedans ? 6 : 0; k >= 0; k--)
      for (let i = 0; i < n; i++) {
        const c = [pt(i, k), pt(i + 1, k), pt(i + 1, k + 1), pt(i, k + 1)];
        // D'en haut, le mur le plus proche cacherait les places.
        const q = ((i + 0.5) / n) * 2 * Math.PI,
          v = k ? ((k - 0.5) / 6) * (Math.PI / 2) : 0,
          [ex, ey, ez] = [Math.sin(q) * Math.cos(v), Math.sin(v), Math.cos(q) * Math.cos(v)];
        if (!dedans && Math.cos(q) > 0.1) continue;
        // Un pan entre la caméra et la salle cacherait tout : on ne garde que ceux vus de l'intérieur.
        if ((ex * P.cam[0]) / DOME.X + (ey * (P.oeil - 190)) / 330 + (ez * (P.cam[2] - DOME.z)) / DOME.Z > 0.97) continue;
        face(c, (i + k) % 2 ? '#7A2A16' : '#863019');
        const e = (u, v) => pt(i + u, k + v),
          s = h(i, k, 1);
        if (s < 0.16) continue;
        const l = 0.5 + 0.12 * Math.sin(t * 0.8 + i * 1.7 + k);
        face([e(0.06 + 0.2 * h(i, k, 2), 0.5), e(0.5, 0.1 + 0.25 * h(i, k, 3)), e(0.94 - 0.2 * h(i, k, 4), 0.35 + 0.3 * s), e(0.45, 0.9 - 0.25 * h(i, k, 5))], s > 0.6 ? '#FFE3A6' : '#FFC97A', l + 0.3 * s);
      }
    const bord = devant(),
      L = DOME.L,
      ar = -90;
    const bas = bord.map(([x, z]) => P(x, 0, z)),
      haut = bord.map(([x, z]) => P(x, 22, z));
    face([...bas, ...[...haut].reverse()], '#2A0D08');
    face([...haut, P(L, 22, ar), P(-L, 22, ar)], '#6B3A1E');
    if (haut.every((p) => p[3] > 8)) {
      cx.globalAlpha = a;
      cx.lineWidth = 2;
      cx.strokeStyle = cols[1];
      trait(cx, haut);
    }
    // Rideau : des plis dorés qui frémissent.
    for (let i = 0; i < 36; i++) {
      const x = -L + i * 20,
        f = Math.sin(t * 0.9 + i * 0.7) * 2;
      face([P(x, 22, ar), P(x + 20, 22, ar), P(x + 20 + f, 285, ar), P(x + f, 285, ar)], ['#B9852F', '#E2B455', '#8F6220', '#D09F43'][i % 4]);
    }
    face([P(-L - 26, 285, ar), P(L + 26, 285, ar), P(L + 26, 318, ar), P(-L - 26, 318, ar)], '#4A190D');
    for (const s of [-1, 1]) face([P(s * L, 0, ar), P(s * (L + 26), 0, ar), P(s * (L + 26), 300, ar), P(s * L, 300, ar)], '#4A190D');
    if (!screen) return;
    const b = screenBox(img),
      z = ar + 8;
    face([P(-b.w / 2 - 7, 38, z), P(b.w / 2 + 7, 38, z), P(b.w / 2 + 7, 52 + b.h, z), P(-b.w / 2 - 7, 52 + b.h, z)], '#0D0103');
    if (P(-b.w / 2, 45, z)[3] < 8 || P(b.w / 2, 45, z)[3] < 8) return;
    quad(cx, img, (u, v) => P((u - 0.5) * b.w, 45 + (1 - v) * b.h, z), a);
  }
  /** Scène large : rideaux et mur d'écran, l'affiche au centre. */
  function plateau(cx, P, img, t, cols, a, screen) {
    const face = (pts, c, o = 1) => {
      if (pts.some((p) => p[3] < 8)) return;
      cx.globalAlpha = a * o;
      cx.fillStyle = c;
      poly(cx, pts);
      cx.fill();
    };
    const L = 480,
      av = 96,
      ar = -190;
    face([P(-L, 0, av), P(L, 0, av), P(L, 22, av), P(-L, 22, av)], '#2E0A12');
    face([P(-L, 22, av), P(L, 22, av), P(L, 22, ar), P(-L, 22, ar)], '#5A1420');
    const bord = [P(-L, 22, av), P(L, 22, av)];
    if (bord.every((p) => p[3] > 8)) {
      cx.globalAlpha = a;
      cx.lineWidth = 2;
      cx.strokeStyle = cols[1];
      trait(cx, bord);
    }
    face([P(-L, 22, ar), P(L, 22, ar), P(L, 300, ar), P(-L, 300, ar)], '#3A0A16');
    for (const s of [-1, 1])
      for (let i = 0; i < 9; i++) {
        const x = s * (318 + i * 18);
        face(
          [P(x, 22, ar + 6), P(x + s * 18, 22, ar + 6), P(x + s * 18, 292, ar + 6), P(x, 292, ar + 6)],
          i % 2 ? '#A31B31' : '#7E1426',
        );
      }
    if (!screen) return;
    const m = 300,
      y = 44,
      h = 226,
      z = ar + 10,
      e = Math.min(m * 2, (h * img.width) / img.height),
      eh = (e * img.height) / img.width;
    face([P(-m - 6, y - 6, z), P(m + 6, y - 6, z), P(m + 6, y + h + 6, z), P(-m - 6, y + h + 6, z)], '#0D0103');
    if (P(-m, y, z)[3] < 8 || P(m, y, z)[3] < 8) return;
    // Le mur est bien plus large qu'une affiche : elle est au centre, entre des panneaux de lumière.
    for (const c of [-1, 1])
      for (let i = 0; i < 6; i++) {
        const l = (m - e / 2) / 6,
          x = c * (e / 2 + i * l);
        face(
          [P(x, y, z), P(x + c * l, y, z), P(x + c * l, y + h, z), P(x, y + h, z)],
          '#E31837',
          0.1 + 0.32 * (1 - i / 6) * (0.75 + 0.25 * Math.sin(t * 1.4 - i)),
        );
      }
    cx.globalAlpha = a;
    quad(cx, img, (u, v) => P((u - 0.5) * e, y + (h + eh) / 2 - v * eh, z), a);
  }
  /** Palais des sports : parquet, murs aux panneaux rouges et coupole de poutres. */
  function arene(cx, P, t, a, { X, Z, arcs, toit, y: ciel, bout }) {
    const face = (pts, c, o = 1) => {
        if (pts.some((p) => p[3] < 8)) return;
        cx.globalAlpha = a * o;
        cx.fillStyle = c;
        poly(cx, pts);
        cx.fill();
      },
      ligne = (pts, c, l, o = 1) => {
        if (pts.some((p) => p[3] < 8)) return;
        cx.globalAlpha = a * o;
        cx.strokeStyle = c;
        cx.lineWidth = l;
        trait(cx, pts);
      },
      rond = (R, y, n = 48, de = 0, a2 = 360) =>
        Array.from({ length: n + 1 }, (_, i) => {
          const q = (de + ((a2 - de) * i) / n) * RAD;
          return P(Math.sin(q) * R, y, Math.cos(q) * R);
        }),
      // Un grand sol est découpé : seuls les morceaux derrière la caméra manquent.
      dalle = (x0, z0, x1, z1, c, n = 6) => {
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n; j++) {
            const [p, q] = [x0 + ((x1 - x0) * i) / n, x0 + ((x1 - x0) * (i + 1)) / n],
              [r, s] = [z0 + ((z1 - z0) * j) / n, z0 + ((z1 - z0) * (j + 1)) / n];
            face([P(p, 0, r), P(q, 0, r), P(q, 0, s), P(p, 0, s)], c);
          }
      };
    // Seules les faces tournées vers la caméra : le mur le plus proche ne cache rien.
    const mur = (R, q, y0, y1, c, o, l) => {
      const p = [q * RAD, (q + l) * RAD].map((v) => [Math.sin(v) * R, Math.cos(v) * R]),
        m = P(p[0][0], y0, p[0][1])[3],
        d = P(p[0][0] * 0.98, y0, p[0][1] * 0.98)[3];
      if (d > m) return;
      face([P(p[0][0], y0, p[0][1]), P(p[1][0], y0, p[1][1]), P(p[1][0], y1, p[1][1]), P(p[0][0], y1, p[0][1])], c, o);
    };
    if (P.oeil < 480) {
      // La coupole ne se voit que d'en bas : d'en haut, elle cacherait les places.
      const n = 36,
        pt = (i, k) => {
          const q = ((i * 360) / n) * RAD,
            R = toit * (1 - k / 6);
          return P(Math.sin(q) * R, ciel + 330 * Math.sin((k / 6) * 1.35), Math.cos(q) * R);
        };
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 6; k++)
          face([pt(i, k), pt(i + 1, k), pt(i + 1, k + 1), pt(i, k + 1)], (i + k) % 2 ? '#4A1822' : '#54202A', 0.9);
        mur(toit, i * 10, ciel - 105, ciel, '#6B2A35', 0.55, 10);
        mur(toit, i * 10 + 1.5, ciel - 90, ciel - 14, '#FFE3DF', 0.5, 7);
      }
      for (let i = 0; i < n; i++)
        for (let k = 0; k < 6; k++) {
          const p = pt(i, k),
            q = pt(i, k + 1);
          ligne([p, q], '#B4707A', Math.min(9, Math.max(1, 14 * p[2])), 0.75);
          if (k) ligne([p, pt(i + 1, k)], '#7C3843', 1.2, 0.8);
        }
      // Fanions suspendus.
      for (let i = 0; i < 72; i++) {
        const q = (i * 5 + Math.sin(t * 0.9 + i) * 0.3) * RAD,
          R = toit - 60,
          s = Math.sin(q),
          c = Math.cos(q),
          h = ciel - 34;
        face([P(s * R - c * 20, h, c * R + s * 20), P(s * R + c * 20, h, c * R - s * 20), P(s * R, h - 44, c * R)], ['#E31837', '#FFFFFF', '#FF93A3', '#FFC24B'][i % 4], 0.85);
      }
    }
    face(rond(arcs.length ? Math.min(...arcs.map((q) => q.r0)) - 40 : toit, -1), '#26070D');
    for (const q of arcs) {
      if (arcs.some((o) => o !== q && (q.libre ? Math.abs(o.centre - q.centre) < o.span / 2 : o.centre === q.centre) && o.r0 < q.r0)) continue;
      const n = Math.max(q.libre ? 1 : 4, Math.round(q.span / 8)),
        l = q.span / n;
      for (let i = 0; i < n; i++) {
        const d = q.centre - q.span / 2 + i * l;
        mur(q.r0 - 30, d, 0, q.base - 6, '#7A3A43', 0.8, l);
        mur(q.r0 - 31, d + l * 0.1, 12, q.base - 34, '#E31837', 0.8, l * 0.8);
        if (q.vide)
          for (let R = q.r0; R <= q.r1; R += RANG)
            ligne(
              [0.04, 0.35, 0.65, 0.96].map((v) => {
                const w = (d + l * v) * RAD;
                return P(Math.sin(w) * R, q.base + ((R - q.r0) / RANG) * 12, Math.cos(w) * R);
              }),
              '#5A3038',
              2,
              0.6,
            );
      }
    }
    if (bout) {
      // Le terrain est couvert pour le concert.
      dalle(-X - 60, bout.avant, X + 60, Z + 40, '#3A0D16');
      return;
    }
    dalle(-X - 40, -Z - 55, X + 40, Z + 55, '#4A111C');
    dalle(-X, -Z, X, Z, '#8E4B42');
    for (const c of [-1, 1]) dalle(c * X, -83, c * (X - 197), 83, '#E31837', 3);
    const blanc = (pts) => ligne(pts, '#FFFFFF', 1.6, 0.8),
      bord = [[-X, -Z], [X, -Z], [X, Z], [-X, Z], [-X, -Z]];
    for (let i = 0; i < 4; i++)
      for (let k = 0; k < 6; k++)
        blanc([k, k + 1].map((v) => P(bord[i][0] + ((bord[i + 1][0] - bord[i][0]) * v) / 6, 1, bord[i][1] + ((bord[i + 1][1] - bord[i][1]) * v) / 6)));
    blanc([P(0, 1, -Z), P(0, 1, Z)]);
    blanc(rond(61, 1));
    for (const c of [-1, 1])
      blanc(
        Array.from({ length: 25 }, (_, i) => {
          const q = (-90 + i * 7.5) * RAD;
          return P(c * (X - 53 - Math.cos(q) * 228), 1, Math.sin(q) * 228);
        }),
      );
  }
  /** L'affiche sur quatre écrans suspendus au-dessus du terrain. */
  function cube(cx, P, img, cols, a = 1) {
    // Vus d'en haut, les écrans descendent et rétrécissent pour ne cacher aucune place.
    const q = clamp((P.oeil - 480) / 500),
      L = 165 - 55 * q,
      y0 = 150 - 70 * q,
      y1 = 350 - 145 * q,
      r = img.width / img.height,
      w = Math.min(L * 2 - 14, (y1 - y0 - 14) * r),
      h = w / r,
      faces = [0, 90, 180, 270]
        .map((d) => {
          const s = Math.round(Math.sin(d * RAD)),
            c = Math.round(Math.cos(d * RAD));
          return { p: (u, y, e = 0) => P(s * (L + e) + c * u, y, c * (L + e) - s * u), d: P(s * L, y0, c * L)[3] };
        })
        .sort((p, q) => q.d - p.d);
    cx.save();
    for (const { p } of faces) {
      const pts = [p(-L, y0), p(L, y0), p(L, y1), p(-L, y1)];
      if (pts.some((q) => q[3] < 20)) continue;
      // Vue de dos : ses côtés sont inversés à l'écran.
      if ((pts[1][0] - pts[0][0]) * (pts[3][1] - pts[0][1]) - (pts[1][1] - pts[0][1]) * (pts[3][0] - pts[0][0]) >= 0) continue;
      cx.globalAlpha = a;
      cx.fillStyle = '#0D0103';
      poly(cx, pts);
      cx.fill();
      for (const c of [-1, 1]) {
        cx.globalAlpha = a * 0.35;
        cx.fillStyle = '#E31837';
        poly(cx, [p((c * w) / 2, y0 + 7), p(c * (L - 7), y0 + 7), p(c * (L - 7), y1 - 7), p((c * w) / 2, y1 - 7)]);
        cx.fill();
      }
      quad(cx, img, (u, v) => p((u - 0.5) * w, (y0 + y1 + h) / 2 - v * h), a);
      cx.globalAlpha = a;
      cx.strokeStyle = cols[1];
      cx.lineWidth = 1.6;
      poly(cx, pts);
      cx.stroke();
    }
    const dessus = [P(-L, y1, -L), P(L, y1, -L), P(L, y1, L), P(-L, y1, L)];
    if (P.oeil > y1 && dessus.every((p) => p[3] > 20)) {
      cx.globalAlpha = a;
      cx.fillStyle = '#3A0A16';
      poly(cx, dessus);
      cx.fill();
      cx.stroke();
    }
    cx.restore();
  }
  /** Ce qui se dresse au milieu des places : la scène du concert, ou les écrans suspendus. */
  function decor(cx, P, img, cols, t, { bout }) {
    if (!bout) return cube(cx, P, img, cols);
    const Q = (x, y, z) => P(x * bout.k, y * bout.k, z * bout.k + bout.z);
    cx.save();
    plateau(cx, Q, img, t, cols, 1, true);
    faisceaux(cx, Q, t, cols, 1);
    cx.restore();
  }
  function stage(cx, P, img, t, cols, a = 1, screen = true, scene, salle) {
    if (a <= 0.01) return;
    cx.save();
    if (salle) {
      arene(cx, P, t, a, salle);
      cx.restore();
      return;
    }
    if (scene === 'dome') {
      dome(cx, P, img, t, cols, a, screen);
      faisceaux(cx, P, t, cols, a);
      cx.restore();
      return;
    }
    if (scene === 'halle') {
      halle(cx, P, img, t, cols, a, screen);
      faisceaux(cx, P, t, cols, a);
      cx.restore();
      return;
    }
    if (scene === 'lagune') {
      lagune(cx, P, t, a);
      piliers(cx, P, a, false);
    }
    cx.globalAlpha = a;
    const arc = (R, y) =>
      Array.from({ length: 25 }, (_, i) => {
        const q = (-80 + (i * 160) / 24) * RAD;
        return P(Math.sin(q) * R, y, Math.cos(q) * R - 30);
      });
    if (scene) {
      const rond = (R, y) =>
          Array.from({ length: 48 }, (_, i) =>
            P(Math.sin((i / 24) * Math.PI) * R, y, Math.cos((i / 24) * Math.PI) * R - 30),
          ),
        pied = rond(172, 0),
        bord = rond(172, 20);
      if (pied.every((p) => p[3] > 5)) {
        cx.fillStyle = '#2E0A12';
        poly(cx, rond(196, 0));
        cx.fill();
        cx.fillStyle = '#120204';
        for (let i = 0; i < 48; i++) {
          poly(cx, [pied[i], pied[(i + 1) % 48], bord[(i + 1) % 48], bord[i]]);
          cx.fill();
        }
        cx.fillStyle = '#5A1420';
        poly(cx, bord);
        cx.fill();
        cx.lineWidth = 2;
        cx.strokeStyle = cols[1];
        cx.stroke();
      }
      if (screen) {
        // Écran courbe au fond de la scène : les blocs de côté le voient aussi.
        const e = screenBox(img),
          pt = (u, v, m = 0) => {
            const q = ((u - 0.5) * (e.w + m * 2)) / 168;
            return P(Math.sin(q) * 168, e.y - m + (1 - v) * (e.h + m * 2), -30 - Math.cos(q) * 168);
          };
        cx.fillStyle = '#0D0103';
        poly(cx, [
          ...Array.from({ length: 17 }, (_, i) => pt(i / 16, 0, 7)),
          ...Array.from({ length: 17 }, (_, i) => pt(1 - i / 16, 1, 7)),
        ]);
        cx.fill();
        quad(cx, img, pt, a, true);
      }
      if (scene === 'lagune') piliers(cx, P, a, true);
      faisceaux(cx, P, t, cols, a);
      cx.restore();
      return;
    }
    const lo = arc(172, 0),
      hi = arc(172, 20);
    cx.fillStyle = '#120204';
    poly(cx, [...lo, ...hi.slice().reverse()]);
    cx.fill();
    cx.fillStyle = '#5A1420';
    poly(cx, [...hi, P(190, 20, -80), P(-190, 20, -80)]);
    cx.fill();
    cx.lineWidth = 2;
    cx.strokeStyle = cols[1];
    cx.beginPath();
    hi.forEach((p, i) => (i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1])));
    cx.stroke();
    const b = screenBox(img);
    if (screen) {
      cx.fillStyle = '#0D0103';
      poly(cx, [
        P(-b.w / 2 - 7, b.y - 7, SC.z),
        P(b.w / 2 + 7, b.y - 7, SC.z),
        P(b.w / 2 + 7, b.y + b.h + 7, SC.z),
        P(-b.w / 2 - 7, b.y + b.h + 7, SC.z),
      ]);
      cx.fill();
      quad(cx, img, (u, v) => P((u - 0.5) * b.w, b.y + (1 - v) * b.h, SC.z), a);
    }
    faisceaux(cx, P, t, cols, a);
    cx.restore();
  }
  function faisceaux(cx, P, t, cols, a) {
    cx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 6; i++) {
      const x = -260 + i * 104,
        s = Math.sin(t * 0.7 + i * 1.9),
        p = P(x, 345, -50),
        tx = x * 0.5 + s * 230,
        tz = 190 + Math.cos(t * 0.5 + i * 2.3) * 190,
        q = P(tx - 46, 20, tz),
        r = P(tx + 46, 20, tz);
      if (q[3] < 20 || r[3] < 20) continue;
      const g = cx.createLinearGradient(p[0], p[1], (q[0] + r[0]) / 2, (q[1] + r[1]) / 2);
      g.addColorStop(0, cols[i % 2]);
      g.addColorStop(1, 'transparent');
      cx.globalAlpha = a * 0.3;
      cx.fillStyle = g;
      poly(cx, [p, q, r]);
      cx.fill();
    }
  }
  // Vraies couleurs, d'après photos : fauteuils du Parc des expositions, rouge orangé à
  // côtés de bois clair ; coques en plastique rouge dans les autres salles.
  const VRAIE = { fauteuil: '#CF4630', coque: '#C42B2D' },
    BOIS = '#DDA868',
    teintes = new Map();
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)),
    fondu = (a, b, q) => a.map((v, i) => v + (b[i] - v) * q),
    css = (c) => `rgb(${c.map(Math.round)})`;
  /** Couleurs d'un fauteuil : celle de sa catégorie sur le plan, la vraie depuis une place. */
  function teinte(type, col, vendu, reel) {
    const q = Math.round(reel * 20) / 20,
      cle = `${type}${col}${vendu}${q}`;
    let c = teintes.get(cle);
    if (!c) {
      const tissu = fondu(rgb(col), rgb(VRAIE[type]), q),
        bois = fondu(vendu ? [92, 58, 44] : rgb(BOIS), rgb(BOIS), q);
      c = {
        dos: css(tissu),
        haut: css(fondu(tissu, [255, 255, 255], 0.22)),
        assise: css(fondu(tissu, [20, 2, 5], 0.3)),
        couture: css(fondu(tissu, [20, 2, 5], 0.16)),
        bois: css(bois),
        cote: css(fondu(bois, [40, 16, 6], 0.35)),
      };
      teintes.set(cle, c);
    }
    return c;
  }
  // Le public : tenues, teints et coiffures variés, toujours les mêmes pour une place donnée.
  const TENUES = ['#2F4858', '#8A5A2B', '#D9C7A8', '#5B2A4E', '#2F6B4F', '#C08A2A', '#7D2B36', '#3D4A7A', '#A34A28'],
    PEAUX = ['#3A2116', '#4C2B1C', '#5F3926', '#744A31'],
    FOULARDS = ['#D98B2B', '#C4364A', '#3E7C8C', '#E3C16F'],
    NOIR = [21, 3, 6],
    DUREE = 1.3; // secondes pour s'installer
  /** Sur le plan, le public reste sombre pour que les places libres ressortent. */
  const ombre = (() => {
    const vus = new Map();
    return (c, reel) => {
      const q = Math.round(reel * 10) / 10,
        cle = c + q;
      if (!vus.has(cle)) vus.set(cle, css(fondu(rgb(c), [52, 16, 26], 0.55 - 0.4 * q)));
      return vus.get(cle);
    };
  })();
  /**
   * Une personne à sa place, en (x, y) à l'écran. `q` : de 0, elle arrive debout, à 1, elle est assise.
   * `deDos` : la caméra est derrière elle.
   */
  function personne(cx, s, x, y, k, { reel = 0, q = 1, choisi = false, deDos = true, debout = false } = {}) {
    const n = Math.floor(s.ph * 1000),
      // Elle descend, dépasse un peu, puis se cale.
      e = 1 + 2.4 * (q - 1) ** 3 + 1.4 * (q - 1) ** 2,
      haut = (1 - e) * 12 * k,
      alpha = cx.globalAlpha,
      teint = (c) => (choisi ? c : ombre(c, reel)),
      tenue = choisi ? '#E31837' : teint(TENUES[n % TENUES.length]),
      peau = teint(PEAUX[n % PEAUX.length]),
      cheveux = css(NOIR),
      style = choisi ? 0 : n % 6,
      ep = y - 9.5 * k - haut, // épaules
      tete = ep - 5.2 * k,
      bas = y + (debout ? 9 : 5) * k,
      rond = (c, dx, cy, rx, ry = rx) => {
        cx.fillStyle = c;
        cx.beginPath();
        cx.ellipse(x + dx * k, cy, rx * k, ry * k, 0, 0, 7);
        cx.fill();
      };
    if (q < 0.2) cx.globalAlpha = alpha * q * 5;
    // Buste et épaules.
    cx.fillStyle = tenue;
    cx.beginPath();
    cx.moveTo(x - 5.6 * k, bas);
    cx.lineTo(x - 6.3 * k, ep + 4.5 * k);
    cx.quadraticCurveTo(x - 6.2 * k, ep + 0.6 * k, x - 2 * k, ep);
    cx.lineTo(x + 2 * k, ep);
    cx.quadraticCurveTo(x + 6.2 * k, ep + 0.6 * k, x + 6.3 * k, ep + 4.5 * k);
    cx.lineTo(x + 5.6 * k, bas);
    cx.fill();
    if (k < 1.8) {
      // Petite taille : le visage reste visible sous les cheveux.
      rond(choisi ? '#8A5A40' : '#6E4030', 0, tete + 0.5 * k, 3.7);
      rond(style === 2 ? teint(FOULARDS[n % FOULARDS.length]) : cheveux, 0, tete - 1 * k, 3.6, 3);
      cx.globalAlpha = alpha;
      return;
    }
    // Cou, oreilles et tête.
    cx.fillStyle = peau;
    cx.fillRect(x - 1.5 * k, tete + 2 * k, 3 * k, 3.8 * k);
    rond(peau, -3.4, tete + 0.5 * k, 0.8, 1.1);
    rond(peau, 3.4, tete + 0.5 * k, 0.8, 1.1);
    if (style === 1) rond(cheveux, 0, tete - 0.8 * k, 5, 4.7); // afro
    rond(peau, 0, tete, 3.4, 4);
    if (style === 2) {
      // Foulard noué.
      const c = teint(FOULARDS[n % FOULARDS.length]);
      rond(c, 0, tete - (deDos ? 0.6 : 2.2) * k, 3.8, deDos ? 3.9 : 2.7);
      rond(c, 1.2, tete - 4.3 * k, 1.9, 1.5);
    } else if (deDos) {
      rond(cheveux, 0, tete - 0.5 * k, style === 1 ? 4.9 : 3.6, style === 1 ? 4.6 : 3.8);
      if (style === 3) {
        // Longues tresses.
        cx.fillStyle = cheveux;
        cx.beginPath();
        cx.roundRect(x - 3.5 * k, tete, 7 * k, 8 * k, 1.6 * k);
        cx.fill();
      }
      if (style === 4) rond(cheveux, 0, tete - 4.6 * k, 1.9, 1.7); // chignon
    } else {
      cx.fillStyle = cheveux;
      cx.beginPath();
      cx.ellipse(x, tete - 0.9 * k, 3.6 * k, 3.4 * k, 0, Math.PI, 0);
      cx.fill();
    }
    // Pli de la tenue dans le dos ; bras posés sur les genoux de face.
    cx.strokeStyle = 'rgba(0,0,0,.22)';
    cx.lineWidth = Math.max(0.6, 0.4 * k);
    cx.beginPath();
    for (const d of [-1, 1]) {
      cx.moveTo(x + d * 4.2 * k, ep + 4.5 * k);
      cx.lineTo(x + d * (deDos ? 4 : 2.6) * k, bas - 1.5 * k);
    }
    cx.stroke();
    cx.globalAlpha = alpha;
  }
  /** La même personne vue de loin : des épaules et une tête. */
  function silhouette(cx, s, x, y, k, reel) {
    const q = Math.round(reel * 10);
    if (s.vetu !== q) {
      s.vetu = q;
      s.tenue = ombre(TENUES[Math.floor(s.ph * 1000) % TENUES.length], reel);
    }
    cx.fillStyle = s.tenue;
    cx.fillRect(x - 4.8 * k, y - 3 * k, 9.6 * k, 8.5 * k);
    cx.fillStyle = '#5E3529';
    cx.beginPath();
    cx.arc(x, y - 6 * k, 3 * k, 0, 7);
    cx.fill();
  }
  /** Avancée de l'installation sur une place choisie. */
  const installe = (s, t, calm) => (calm ? 1 : clamp((t - (s.depuis ??= t)) / DUREE));
  /** Dossier aux coins arrondis : demi-largeurs et hauteurs du bas et du haut, plan `z`. */
  function dossier(cx, pt, col, [l0, y0, z0], [l1, y1, z1]) {
    const m = (q) => [l0 + (l1 - l0) * q, y0 + (y1 - y0) * q, z0 + (z1 - z0) * q],
      [lm, ym, zm] = m(0.72),
      a = pt(-l0, y0, z0),
      b = pt(-lm, ym, zm),
      c = pt(-l1, y1, z1),
      d = pt(-l1 * 0.5, y1, z1),
      e = pt(l1 * 0.5, y1, z1),
      f = pt(l1, y1, z1),
      g = pt(lm, ym, zm),
      h = pt(l0, y0, z0);
    cx.fillStyle = col;
    cx.beginPath();
    cx.moveTo(a[0], a[1]);
    cx.lineTo(b[0], b[1]);
    cx.quadraticCurveTo(c[0], c[1], d[0], d[1]);
    cx.lineTo(e[0], e[1]);
    cx.quadraticCurveTo(f[0], f[1], g[0], g[1]);
    cx.lineTo(h[0], h[1]);
    cx.fill();
  }
  /** Un siège tourné vers la scène ; plus il est près, plus il est détaillé. */
  function siege(cx, s, P, p, r, lift, t, o, on) {
    // Une place hors vente reste vide.
    const pris = s.sold && !s.off,
      k = p[2];
    const flou = o.dim && o.dim(s);
    if ((r < 3.4 || (pris && flou)) && !on) {
      // De loin : des formes simples, car il y a des milliers de places.
      if (pris) return silhouette(cx, s, p[0], p[1], k, o.sieges.reel);
      cx.fillStyle = o.sieges.reel < 0.03 && !s.off ? s.col : teinte(o.sieges.type, s.off ? '#5A3038' : s.col, false, o.sieges.reel).dos;
      cx.beginPath();
      cx.arc(p[0], p[1], r, 0, 7);
      cx.fill();
      return;
    }
    const { type, reel } = o.sieges,
      c = teinte(type, on ? '#FFFFFF' : pris ? s.tint : s.off ? '#5A3038' : s.col, !!pris, on ? 0 : reel),
      // Le public bouge à peine, chacun à son rythme.
      hop = pris && !o.calm ? (0.5 + 0.5 * Math.sin(t * 1.6 + s.ph)) * 0.8 * k : 0,
      assis = (deDos = true) =>
        (pris || on) && personne(cx, s, p[0], p[1] - hop - (on ? 2 * k : 0), k, { reel, deDos, choisi: on, q: on ? installe(s, t, o.calm) : 1 });
    if (r < 3.4) return personne(cx, s, p[0], p[1] + 3 * k, k * 1.2, { choisi: true, q: installe(s, t, o.calm) });
    if (r < 11 || flou) {
      assis();
      cx.fillStyle = type === 'coque' ? c.assise : c.bois;
      if (type === 'coque') cx.fillRect(p[0] - 7 * k, p[1] + 2 * k, 14 * k, 4 * k);
      else cx.fillRect(p[0] - 7.6 * k, p[1] - 2.5 * k, 15.2 * k, 8.5 * k);
      cx.fillStyle = c.dos;
      cx.beginPath();
      cx.roundRect(p[0] - 6.2 * k, p[1] - 8 * k, 12.4 * k, type === 'coque' ? 11.5 * k : 14 * k, [3 * k, 3 * k, k, k]);
      cx.fill();
      return;
    }
    const y = s.y + lift,
      [si, co] = [Math.sin(s.o), Math.cos(s.o)],
      // Repère du siège : x vers sa droite, z vers l'arrière.
      pt = (x, dy, z) => P(s.x + x * co + z * si, y + dy, s.z - x * si + z * co),
      face = (col, ...pts) => {
        cx.fillStyle = col;
        poly(cx, pts);
        cx.fill();
      },
      [ex, ez] = [P.cam[0] - s.x, P.cam[2] - s.z],
      deDos = ex * si + ez * co > 0,
      proche = ex * co - ez * si > 0 ? 1 : -1,
      ligne = (large, ...pts) => {
        cx.strokeStyle = c.couture;
        cx.lineWidth = Math.max(0.8, large * k);
        poly(cx, pts);
        cx.stroke();
      };
    if (type === 'coque') {
      const assise = () => {
          face(c.assise, pt(7.1 * proche, -4, 3), pt(7.1 * proche, -3.4, -8), pt(6.8 * proche, -6.4, -8), pt(6.8 * proche, -6.4, 3));
          face(c.haut, pt(-7.1, -4, 3), pt(7.1, -4, 3), pt(7.1, -3.4, -8), pt(-7.1, -3.4, -8));
          if (!deDos) face(c.assise, pt(-7.1, -3.4, -8), pt(7.1, -3.4, -8), pt(6.8, -6.6, -8), pt(-6.8, -6.6, -8));
        },
        coque = () => {
          // Le bord de la coque, puis sa face, un peu en retrait.
          const z = deDos ? 0 : -0.7;
          dossier(cx, pt, c.haut, [7.2, -5, 3 - 0.7 - z], [5.9, 8.8, 5 - 0.7 - z]);
          dossier(cx, pt, c.dos, [7, -5, 3 + z], [5.6, 8.4, 5 + z]);
          ligne(0.3, pt(-2.4, 5, 4.5 + z), pt(2.4, 5, 4.5 + z), pt(2.4, 0, 3.8 + z), pt(-2.4, 0, 3.8 + z));
        };
      if (deDos) {
        assise();
        assis();
        coque();
      } else {
        coque();
        assise();
        assis(false);
        if (pris || on) {
          // Jambes, du siège vers l'avant.
          cx.fillStyle = '#1B0A10';
          for (const d of [-3, 3]) {
            poly(cx, [pt(d - 2.2, -2, -1), pt(d + 2.2, -2, -1), pt(d + 2, -2.4, -9), pt(d + 2, -9, -9), pt(d - 2, -9, -9), pt(d - 2, -2.4, -9)]);
            cx.fill();
          }
        }
      }
      return;
    }
    // Côté de bois : flanc, dessus de l'accoudoir et tranche arrière.
    const cote = (d) => {
      const [a, b] = [6.5 * d, 7.9 * d],
        arriere = pt(b, 3, 4),
        avant = pt(b, 2.4, -7),
        bas = pt(b, -8, 4);
      face(c.cote, arriere, avant, pt(b, -8, -6), bas);
      face(c.bois, pt(a, 3, 4), arriere, avant, pt(a, 2.4, -7));
      face(c.bois, pt(a, 3, 4), arriere, bas, pt(a, -8, 4));
    };
    cote(-proche);
    face(c.assise, pt(-6.4, 0, 2), pt(6.4, 0, 2), pt(6.2, 0.6, -6.5), pt(-6.2, 0.6, -6.5));
    assis();
    dossier(cx, pt, c.haut, [6.4, -6, 0.6], [6.2, 9.6, 2.6]);
    dossier(cx, pt, c.dos, [6.4, -6, 3.2], [6.2, 9.4, 5]);
    ligne(0.35, pt(-6.3, 4.8, 4.5), pt(6.3, 4.8, 4.5));
    cote(proche);
  }
  function seat(cx, s, P, t, o) {
    const lift = s.k * 9 + s.b.lift * 10,
      p = P(s.x, s.y + lift, s.z);
    const bord = o.sieges ? 9 * p[2] : 0;
    if (p[3] < 14 || p[0] < -40 - bord || p[1] < -60 - bord || p[0] > o.W + 40 + bord || p[1] > o.H + 60 + bord) return;
    const k = p[2];
    let r = (s.debout ? 4.2 : 5.6) * k;
    const flou = o.dim && o.dim(s),
      assis = o.sieges && !s.debout && (!flou || s.sold) && (!s.off || o.sieges.reel > 0.5);
    if (o.sel && s.depuis !== undefined && !o.sel.includes(s)) s.depuis = undefined;
    if (assis && (s.sold || s.off)) {
      cx.globalAlpha = o.a * (flou ? 0.35 : 1);
      return siege(cx, s, P, p, r, lift, t, o, false);
    }
    if (s.off) {
      cx.fillStyle = '#5A3038';
      cx.globalAlpha = o.a * 0.45;
      cx.beginPath();
      cx.arc(p[0], p[1], Math.max(0.6, r * 0.7), 0, 7);
      cx.fill();
      return;
    }
    if (s.sold && o.sieges) {
      const saut = o.calm ? 0 : Math.abs(Math.sin(t * 3.1 + s.ph)) * 2.4 * k;
      cx.globalAlpha = o.a * (flou ? 0.35 : 1);
      if (r < 3.4) return silhouette(cx, s, p[0], p[1], k * 0.85, o.sieges.reel);
      return personne(cx, s, p[0], p[1] - saut, k * 0.85, { reel: o.sieges.reel, debout: true });
    }
    if (s.sold) {
      const hop = o.calm ? 0 : Math.abs(Math.sin(t * 3.1 + s.ph)) * 3.2;
      if (r < 3) {
        cx.fillStyle = s.tint;
        cx.globalAlpha = o.a * 0.85;
        cx.beginPath();
        cx.arc(p[0], p[1] - hop * k, r * 0.8, 0, 7);
        cx.fill();
        return;
      }
      const y = p[1] - hop * k;
      cx.globalAlpha = o.a;
      cx.fillStyle = s.tint;
      cx.beginPath();
      cx.moveTo(p[0] - 7.5 * k, y + 9 * k);
      cx.quadraticCurveTo(p[0] - 7.5 * k, y - 8 * k, p[0], y - 8 * k);
      cx.quadraticCurveTo(p[0] + 7.5 * k, y - 8 * k, p[0] + 7.5 * k, y + 9 * k);
      cx.fill();
      cx.fillStyle = '#150306';
      cx.beginPath();
      cx.arc(p[0], y - 13 * k, 4.7 * k, 0, 7);
      cx.fill();
      if (s.ph > 5.7) {
        cx.fillStyle = '#FFFFFF';
        cx.globalAlpha = o.a * (0.5 + 0.5 * Math.sin(t * 2 + s.ph * 9));
        cx.beginPath();
        cx.arc(p[0] + 8 * k, y - 21 * k, 1.8 * k, 0, 7);
        cx.fill();
      }
      return;
    }
    const c = s.col,
      on = o.sel && o.sel.includes(s);
    // Depuis une place, une place debout encore libre n'est qu'un repère au sol.
    cx.globalAlpha = o.a * (flou ? 0.3 : s.debout && !on && o.sieges ? 1 - 0.75 * o.sieges.reel : 1);
    if (on) {
      const q = P(s.x, s.y + 150, s.z),
        g = cx.createLinearGradient(0, p[1], 0, q[1]);
      g.addColorStop(0, 'rgba(255,255,255,.8)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      cx.fillStyle = g;
      cx.fillRect(p[0] - r * 0.9, q[1], r * 1.8, p[1] - q[1]);
      r *= 1.25;
    }
    cx.fillStyle = on ? '#FFF' : c;
    if (assis) siege(cx, s, P, p, r, lift, t, o, on);
    else if (on && o.sieges) personne(cx, s, p[0], p[1], k, { choisi: true, debout: true, q: installe(s, t, o.calm) });
    else if (r < 3.4 || s.debout) {
      cx.beginPath();
      cx.arc(p[0], p[1], r, 0, 7);
      cx.fill();
    } else {
      cx.beginPath();
      cx.roundRect(p[0] - r, p[1] - r * 1.5, r * 2, r * 2.1, r * 0.55);
      cx.fill();
      cx.fillStyle = 'rgba(0,0,0,.26)';
      cx.beginPath();
      cx.roundRect(p[0] - r, p[1] + r * 0.1, r * 2, r * 0.85, r * 0.4);
      cx.fill();
    }
    if (on || s.k > 0.4) {
      cx.globalAlpha = 1;
      cx.strokeStyle = '#FFFFFF';
      cx.lineWidth = 2.5;
      cx.beginPath();
      cx.arc(p[0], p[1] - r * 0.4, r * 1.9 + (on && !o.calm ? Math.sin(t * 4) * 2 : 0), 0, 7);
      cx.stroke();
    }
  }
  return { make, layout, libre, figer, contour, emprise, portes, titrePorte, court, STANDARD, projector, mix, cams, stage, ordre, decor, seat, personne, quad, screenBox, SC, CAT, clamp };
})();
