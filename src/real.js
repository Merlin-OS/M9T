/* Vue réaliste : la carte dessinée comme si on l'avait prise en photo.
 *
 * Les positions, les tailles, les pistes et les trous viennent du fichier. Les matières
 * et les couleurs sont déduites de la famille et des broches de chaque composant : le
 * fichier ne les donne pas. Rien d'électrique n'est inventé : pas de repère de polarité,
 * et le point d'une puce n'apparaît que si le fichier nomme sa broche 1.
 *
 * La lumière vient toujours du haut à gauche de l'écran, même carte pivotée ou retournée.
 */
var SondeReal = (function () {
  'use strict';

  const TAU = Math.PI * 2;
  const INK = { mask: '#14181a', body: '#2a2d30', edge: '#0b0d0e' };
  const TIN = '#c2c6c4';
  const GOLD = '#cfa85a';
  // fond, arête éclairée, arête à l'ombre
  const MATTER = {
    chip: ['#2b2e31', '#666b70', '#0a0b0c'],
    base: ['#24453a', '#5c8474', '#0c1a15'], // support d'un processeur
    res: ['#1c1e20', '#53585b', '#08090a'],
    cap0: ['#a88c6b', '#d8c2a3', '#5d4a34'],
    cap1: ['#97806a', '#c9b49d', '#4f4031'],
    cap2: ['#b89d78', '#e4cfae', '#695539'],
    coil: ['#55585a', '#8d9193', '#1e2021'],
    block: ['#302f2d', '#74716a', '#0b0a0a'], // condensateur au tantale
    metal: ['#b3b8b7', '#f1f4f3', '#5d6261'],
    plastic: ['#34393c', '#858c8f', '#0b0d0e'],
    ivory: ['#d6cfba', '#f7f3e6', '#80795f'],
    gold: [GOLD, '#f3dca4', '#7a5d25'],
  };
  const ORDER = Object.keys(MATTER);

  const family = (part) => SondeBoard.family(part);
  const spot = (p) => (p.pad ? [p.x + p.pad.dx, p.y + p.pad.dy] : [p.x, p.y]);

  // Demi-étendue d'une pastille dans une direction.
  function half(p, ux, uy) {
    if (!p.pad) return p.r;
    const c = Math.cos(p.pad.rot);
    const s = Math.sin(p.pad.rot);
    return (Math.abs(ux * c + uy * s) * p.pad.w + Math.abs(-ux * s + uy * c) * p.pad.h) / 2;
  }

  // Rectangle : centre, axe et dimensions. Ses coins suivent l'ordre des cadres de board.js.
  const rect = (cx, cy, ux, uy, w, h) => ({ cx, cy, ux, uy, w, h });
  function corners({ cx, cy, ux, uy, w, h }) {
    const at = (i, j) => [cx + (ux * i * w - uy * j * h) / 2, cy + (uy * i * w + ux * j * h) / 2];
    return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
  }
  function boxRect(box) {
    const w = Math.hypot(box[1][0] - box[0][0], box[1][1] - box[0][1]) || 1;
    const h = Math.hypot(box[3][0] - box[0][0], box[3][1] - box[0][1]) || 1;
    return rect((box[0][0] + box[2][0]) / 2, (box[0][1] + box[2][1]) / 2, (box[1][0] - box[0][0]) / w, (box[1][1] - box[0][1]) / w, w, h);
  }
  const local = (r, x, y) => [(x - r.cx) * r.ux + (y - r.cy) * r.uy, -(x - r.cx) * r.uy + (y - r.cy) * r.ux];
  const inside = (r, x, y) => { const [a, b] = local(r, x, y); return Math.abs(a) < r.w / 2 && Math.abs(b) < r.h / 2; };

  // Même valeur, même teinte : comme des condensateurs sortis de la même bobine.
  function tint(part) {
    let n = 0;
    for (const c of part.value || '') n = (n * 31 + c.charCodeAt(0)) % 997;
    return 'cap' + (n % 3);
  }

  // Composant à deux broches : tout se règle sur l'axe qui les relie.
  function pair(part, kind) {
    const [p, q] = part.pins;
    const [px, py] = spot(p);
    const [qx, qy] = spot(q);
    const d = Math.hypot(qx - px, qy - py);
    if (d < 1) return null;
    const ux = (qx - px) / d;
    const uy = (qy - py) / d;
    const cx = (px + qx) / 2;
    const cy = (py + qy) / 2;
    if (part.size && 'rcl'.includes(kind)) return sized(part, kind, rect(cx, cy, ux, uy, part.size[0], part.size[1]), d);
    const pads = Math.min(half(p, ux, uy), half(q, ux, uy)) * 2;
    const wide = Math.min(half(p, -uy, ux), half(q, -uy, ux)) * 2;
    const box = boxRect(part.box);
    const turned = Math.abs(ux * box.ux + uy * box.uy) < 0.7;
    const long = turned ? box.h : box.w;
    const across = turned ? box.w : box.h;
    if (kind === 'c' && p.side === 'O' && q.side === 'O') {
      // Condensateur traversant : un cylindre vu de dessus.
      const r = (part.real ? Math.min(long, across) : Math.max(long, across)) / 2;
      return { mat: 'metal', body: rect(box.cx, box.cy, 1, 0, r * 2, r * 2), round: true, rise: 120, style: 'can' };
    }
    if (kind === 'l' && across > 70) return { mat: 'coil', body: rect(box.cx, box.cy, ux, uy, Math.max(long * 0.86, d), across * 0.94), rise: 45, style: 'coil' };
    if (kind === 'y') return { mat: 'metal', body: rect(box.cx, box.cy, ux, uy, long * 0.94, across * 0.94), rise: 25, style: 'lid' };
    if (kind === 'j') return { mat: 'plastic', body: rect(box.cx, box.cy, ux, uy, long * 0.96, across * 0.96), rise: 50, style: 'slot' };
    if (kind === 'd' || kind === 'q') {
      const mat = /^P?LED/i.test(part.name) ? 'ivory' : 'chip';
      return { mat, body: rect(cx, cy, ux, uy, Math.max(d - pads * 0.1, d * 0.6), Math.max(wide, across * 0.72)), rise: 22, style: 'chip' };
    }
    const w = Math.min(d + pads * 0.5, long);
    const h = wide * 0.9;
    const cap = Math.min(Math.max(pads * 0.45, w * 0.17), w * 0.32);
    const end = (k) => corners(rect(cx + ux * k * (w - cap) * 0.5, cy + uy * k * (w - cap) * 0.5, ux, uy, cap, h));
    return { mat: kind === 'c' ? tint(part) : kind === 'l' ? 'coil' : 'res', body: rect(cx, cy, ux, uy, w, h), ends: [end(-1), end(1)], rise: 14, style: 'small' };
  }

  // Condensateur à trois bornes : deux bouts, et la masse au milieu de chaque grand côté.
  function crossed(part, kind) {
    const c = SondeBoard.crossOf(part.pins);
    if (!c || !'cl'.includes(kind) || c.long < c.short * 1.3) return null;
    const { x, y, ux, uy } = c;
    const [w, h] = [c.long * 1.1, c.short * 1.1];
    const band = (k, s) => corners(rect(x + ux * k * w * 0.41 - uy * s * h * 0.4, y + uy * k * w * 0.41 + ux * s * h * 0.4, ux, uy, k ? w * 0.18 : w * 0.24, k ? h : h * 0.2));
    return { mat: kind === 'c' ? tint(part) : 'coil', body: rect(x, y, ux, uy, w, h), ends: [band(-1, 0), band(1, 0), band(0, -1), band(0, 1)], rise: 14, style: 'small' };
  }

  // Pièce dont la taille est connue : par le schéma, ou par l'écart de ses broches.
  function sized(part, kind, body, d) {
    const { cx, cy, ux, uy, w, h } = body;
    const big = Math.min(w, h) > 90;
    const tant = kind === 'c' && (part.spec && part.spec.type ? /TANT|POLY/.test(part.spec.type) : d >= 200);
    // La soudure dépasse un peu au bout de la pièce.
    const out = w / 2 + Math.min(h * 0.22, 14);
    const deep = Math.max((out - d / 2) * 2, w * 0.2);
    const wide = h * (kind === 'l' && big ? 0.5 : tant ? 0.6 : 0.96);
    const solder = [-1, 1].map((k) => corners(rect(cx + (ux * k * d) / 2, cy + (uy * k * d) / 2, ux, uy, deep, wide)));
    if (tant) {
      // Le trait clair marque le plus : la broche qui n'est pas à la masse, quand une seule l'est.
      const gnd = part.pins.map((p) => p.net.kind === 'gnd');
      return { mat: 'block', body, rise: 40, style: 'block', solder, plus: gnd[0] === gnd[1] ? 0 : gnd[0] ? 1 : -1 };
    }
    if (kind === 'l' && Math.min(w, h) > 45) return { mat: 'coil', body, rise: big ? 60 : 30, style: 'coil', solder };
    const cap = w * 0.22;
    const end = (k) => corners(rect(cx + ux * k * (w - cap) * 0.5, cy + uy * k * (w - cap) * 0.5, ux, uy, cap, h));
    return { mat: kind === 'c' ? tint(part) : kind === 'l' ? 'coil' : 'res', body, ends: [end(-1), end(1)], rise: 14, style: 'small', solder };
  }

  // Trois broches et plus : rangées sur les bords, ou billes sous la puce.
  function chip(part, kind) {
    const box = boxRect(part.box);
    const at = part.pins.map((p) => local(box, ...spot(p)));
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [a, b] of at) {
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
    }
    const tol = Math.max(4, Math.min(a1 - a0, b1 - b0) * 0.08);
    let onA = 0, onB = 0, edge = 0;
    for (const [a, b] of at) {
      const x = a - a0 < tol || a1 - a < tol;
      const y = b - b0 < tol || b1 - b < tol;
      onA += x;
      onB += y;
      edge += x || y;
    }
    const n = at.length;
    const slab = Math.min(a1 - a0, b1 - b0) < tol * 1.5; // une seule rangée
    const rim = edge / n > 0.72;
    const body = Object.assign({}, box);
    const cut = (lo, hi, size) => [(lo + hi) / 2, Math.max(hi - lo, size * 0.35)];
    const move = (a, b) => { body.cx += a * box.ux - b * box.uy; body.cy += a * box.uy + b * box.ux; };
    if (rim && !slab) {
      const twoB = onB / n > 0.88;
      const twoA = onA / n > 0.88;
      const [ma, w] = cut(a0, a1, box.w);
      const [mb, h] = cut(b0, b1, box.h);
      if (!twoB || twoA) { body.w = w; move(ma, 0); }
      if (!twoA || twoB) { body.h = h; move(0, mb); }
    }
    // Transistor de puissance : sa grosse broche est une plaque, en partie sous le boîtier.
    if (!part.real && n > 3 && n < 10 && 'qud'.includes(kind) && !slab) {
      const wide = part.pins.reduce((x, y) => (y.r > x.r ? y : x));
      const rest = Math.max(...part.pins.filter((p) => p !== wide).map((p) => p.r));
      const [a, b] = local(body, ...spot(wide));
      const along = Math.abs(a) > Math.abs(b);
      if (wide.guessed && wide.r > rest * 1.6 && Math.abs(along ? a : b) > (along ? body.w : body.h) * 0.4) {
        const [s, more] = [Math.sign(along ? a : b), wide.r];
        const [da, db] = along ? [(s * more) / 2, 0] : [0, (s * more) / 2];
        move(da, db);
        if (along) body.w += more;
        else body.h += more;
      }
    }
    // Bouton : un capot de métal et sa touche ronde.
    if (kind === 'x' && n > 1 && n <= 8 && /^S(W?\d|[VW][0-9A-Z]{3}$)/.test(part.name) && Math.min(box.w, box.h) > 60 && Math.max(box.w, box.h) < 420) return { mat: 'metal', body, rise: 30, style: 'key' };
    const heart = part.pins.filter((p) => p.net.rule === 'core').length;
    if (kind === 'y') return { mat: 'metal', body, rise: 25, style: 'lid' };
    if (kind === 'l') return { mat: 'coil', body: part.size ? box : body, rise: part.size ? 30 : 45, style: 'coil' };
    if (kind === 'c') return { mat: tint(part), body, rise: 18, style: 'chip' };
    if (kind === 'j') {
      const ratio = Math.max(box.w, box.h) / Math.min(box.w, box.h);
      const shell = ratio < 2.6 && Math.min(box.w, box.h) > (n >= 12 ? 180 : 400);
      // Petit connecteur dont le fichier ne donne pas le contour : il s'arrête à ses broches.
      if (!shell && !part.real && n < 12 && part.pins.every((p) => p.guessed)) {
        const r = Math.min(...part.pins.map((p) => p.r)) * 2.4;
        [body.cx, body.cy] = [box.cx + ((a0 + a1) / 2) * box.ux - ((b0 + b1) / 2) * box.uy, box.cy + ((a0 + a1) / 2) * box.uy + ((b0 + b1) / 2) * box.ux];
        [body.w, body.h] = [a1 - a0 + r, b1 - b0 + r];
      }
      return { mat: shell ? 'metal' : 'plastic', body: shell ? box : body, rise: 60, style: shell ? 'shell' : 'slot' };
    }
    if (kind === 'u' && !rim && n >= 150 && (heart >= 8 || n >= 500)) return { mat: 'base', body, rise: 34, style: 'cpu', hides: true };
    return { mat: 'chip', body, rise: Math.min(34, 12 + Math.min(body.w, body.h) * 0.08), style: 'chip', hides: !rim };
  }

  // Entretoise soudée à la carte, ou trou de vis cerclé d'or : autour de la broche la plus large.
  function ring(part, { boss, size: [w, hole] }) {
    const pin = part.pins.reduce((a, b) => (b.r > a.r ? b : a));
    const body = rect(...spot(pin), 1, 0, w, w);
    return { mat: boss ? 'metal' : 'gold', body, round: true, rise: boss ? 40 : 3, style: 'ring', hole, polys: [corners(body)] };
  }

  // Une seule broche : point de test, repère de cuivre, trou de vis. Quand le fichier donne sa
  // pastille, elle est dessinée telle quelle : disque, anneau percé ou ovale, pas un carré.
  function dot(part) {
    const [pin] = part.pins;
    const pad = pin.pad;
    const plain = { mat: 'gold', body: boxRect(part.box), rise: 6, style: 'pad', round: pin.guessed && !part.real };
    if (!pad || !pad.round || (part.real && Math.max(plain.body.w, plain.body.h) > 1.6 * Math.max(pad.w, pad.h))) return plain;
    const body = rect(...spot(pin), Math.cos(pad.rot || 0), Math.sin(pad.rot || 0), pad.w, pad.h);
    if (Math.abs(pad.w - pad.h) < 0.02 * pad.w) return pin.drill > 0 && pin.drill < pad.w ? ring(part, { boss: false, size: [pad.w, pin.drill] }) : { ...plain, body, round: true };
    const r = Math.min(pad.w, pad.h) / 2;
    const [a, b] = [body.w / 2 - r, body.h / 2 - r];
    const end = Array.from({ length: 24 }, (_, i) => (i / 24) * TAU).map((t) => [Math.cos(t), Math.sin(t)]).map(([c, s]) => [Math.sign(c) * a + c * r, Math.sign(s) * b + s * r]);
    return { ...plain, body, soft: true, round: false, polys: [end.map(([x, y]) => [body.cx + x * body.ux - y * body.uy, body.cy + x * body.uy + y * body.ux])] };
  }

  function lookOf(part) {
    const kind = family(part);
    const n = part.pins.length;
    let look = null;
    if (part.spec && part.spec.ring && !part.absent) return ring(part, part.spec.ring);
    if (part.shape) look = { mat: kind === 'j' ? 'plastic' : kind === 'x' ? 'metal' : 'chip', body: boxRect(part.label), rise: 30, style: 'free', polys: part.shape };
    else if (part.empty || (part.absent && n !== 2)) look = { mat: 'gold', body: boxRect(part.box), rise: 0, style: 'bare', polys: [] };
    else if (n === 1) look = dot(part);
    else if (n === 2) look = pair(part, kind);
    else if (n === 4) look = crossed(part, kind);
    // Non montée : il ne reste que ses pastilles.
    if (look && part.absent) look = { mat: 'gold', body: look.body, rise: 0, style: 'bare', polys: [], solder: look.solder };
    if (!look) look = chip(part, kind);
    if (!look.polys) look.polys = [corners(look.body)];
    // Repère de la broche 1, seulement si le fichier la nomme.
    if (look.style === 'chip' || look.style === 'cpu') {
      const one = n > 2 && part.pins.find((p) => /^(1|A0?1)$/i.test(p.num));
      if (one) {
        const [a, b] = local(look.body, ...spot(one));
        const gap = Math.min(look.body.w, look.body.h) * 0.13;
        look.one = [Math.sign(a || -1) * (look.body.w / 2 - gap), Math.sign(b || -1) * (look.body.h / 2 - gap), gap * 0.36];
      }
    }
    return look;
  }

  // Une fois par carte : l'aspect de chaque composant, et ce qui entoure d'autres pièces
  // (blindage, support de processeur), réduit à son cadre pour ne pas les cacher.
  const ready = new WeakMap();
  /* Le dessin d'un connecteur compte parfois son volet ouvert, qui passe au-dessus des voisines.
   * Deux corps ne peuvent pas se toucher : le sien s'arrête à la voisine, mais jamais avant ses
   * propres broches, ni de plus d'un tiers. */
  function trim(board, part, look) {
    const { body } = look;
    const span = (pts) => { const l = pts.map(([x, y]) => local(body, x, y)); const [a, b] = [l.map((v) => v[0]), l.map((v) => v[1])]; return [-Math.min(...a), Math.max(...a), -Math.min(...b), Math.max(...b)]; };
    const own = span(part.pins.flatMap((p) => { const [x, y] = spot(p); const e = p.pad ? Math.max(p.pad.w, p.pad.h) / 4 : 0; return [[x - e, y - e], [x + e, y + e]]; }));
    const edge = [body.w / 2, body.w / 2, body.h / 2, body.h / 2];
    const cut = edge.slice();
    for (const p of board.partsIn(...part.extent)) {
      if (p === part || !p.pins.length || (p.side !== part.side && !board.flat)) continue;
      const it = span(p.box);
      // Le bord par lequel la voisine entre le moins loin.
      const deep = [0, 1, 2, 3].map((i) => edge[i] + it[i ^ 1]);
      if (Math.min(...deep) <= 0) continue;
      const i = deep.indexOf(Math.min(...deep));
      const to = -it[i ^ 1] - 4;
      if (to >= own[i] && to > edge[i] - (i < 2 ? body.w : body.h) / 3) cut[i] = Math.min(cut[i], to);
    }
    if (cut.every((v, i) => v === edge[i])) return;
    const [a, b] = [(cut[1] - cut[0]) / 2, (cut[3] - cut[2]) / 2];
    look.body = { ...body, cx: body.cx + a * body.ux - b * body.uy, cy: body.cy + a * body.uy + b * body.ux, w: cut[0] + cut[1], h: cut[2] + cut[3] };
    look.polys = [corners(look.body)];
  }

  function prepare(board) {
    if (ready.has(board)) return ready.get(board);
    const looks = new Map();
    for (const part of board.parts) {
      const look = lookOf(part);
      const [x0, y0, x1, y1] = part.extent;
      if ((x1 - x0) * (y1 - y0) > 30000) {
        let held = 0;
        for (const p of board.partsIn(x0, y0, x1, y1)) {
          if (p === part || (p.side !== part.side && !board.flat)) continue;
          const [a, b, c, d] = p.extent;
          if ((c - a) * (d - b) < (x1 - x0) * (y1 - y0) * 0.5 && inside(look.body, (a + c) / 2, (b + d) / 2)) held++;
        }
        if (held > 2) Object.assign(look, { style: 'frame', mat: 'metal', hides: false, ends: null, polys: part.frame });
        else if (part.real && /^(shell|slot|chip)$/.test(look.style)) trim(board, part, look);
      }
      if (look.style === 'slot' || look.style === 'shell') {
        const plug = SondePlugs.of(part, look, spot);
        if (plug) Object.assign(look, { plug, mat: plug.mat, style: 'plug' });
      }
      look.size = Math.min(look.body.w, look.body.h);
      looks.set(part, look);
    }
    // Une puce d'alimentation touche aussi les lignes du processeur : seules les plus grosses
    // de la carte gardent l'aspect d'un processeur.
    const most = Math.max(0, ...[...looks.keys()].filter((p) => looks.get(p).style === 'cpu').map((p) => p.pins.length));
    for (const [part, look] of looks) if (look.style === 'cpu' && part.pins.length < most * 0.35) Object.assign(look, { style: 'chip', mat: 'chip' });
    // Processeur Apple M : ses mémoires sont sur le même support, là où arrivent leurs alimentations.
    for (const [part, look] of looks) {
      if (look.style !== 'cpu') continue;
      const ram = part.pins.filter((p) => p.net.kind === 'pwr' && /VDDQ|VDD2|DRAM/i.test(p.net.name)).map((p) => local(look.body, p.x, p.y));
      if (ram.length < 40) continue;
      const { w, h } = look.body;
      const share = [ram.filter(([a]) => a < -w * 0.16), ram.filter(([a]) => a > w * 0.16), ram.filter(([, b]) => b < -h * 0.16), ram.filter(([, b]) => b > h * 0.16)].map((x) => x.length / ram.length);
      const most = Math.max(...share);
      if (most > 0.6) look.sip = share.indexOf(most) + 1;
    }
    // Trous de fixation : ronds, assez grands, cerclés de métal comme sur une vraie carte.
    const rings = [];
    const box = board.bounds;
    for (const path of board.outline) {
      if (path.length < 8) continue;
      const cx = path.reduce((s, p) => s + p[0], 0) / path.length;
      const cy = path.reduce((s, p) => s + p[1], 0) / path.length;
      const far = path.map(([x, y]) => Math.hypot(x - cx, y - cy));
      const r = far.reduce((s, d) => s + d, 0) / far.length;
      if (r < 15 || r > Math.min(250, (box.x1 - box.x0) / 6) || far.some((d) => Math.abs(d - r) > r * 0.12)) continue;
      rings.push([cx, cy, r]);
    }
    const radii = board.pins.map((p) => p.r).sort((a, b) => a - b);
    const done = { looks, rings, copper: {}, grip: Math.max(3, radii[radii.length >> 1]) };
    ready.set(board, done);
    return done;
  }

  // Les vraies pistes de surface et les vias du fichier, sous le vernis.
  function copperOf(board, bit) {
    const store = prepare(board).copper;
    if (store[bit]) return store[bit];
    const lines = new Map();
    const vias = new Path2D();
    let count = 0;
    let holes = 0;
    for (const net of board.nets) {
      const t = net.traces;
      for (let i = 0; i < t.length; i += 6) {
        if (!(t[i + 4] & bit)) continue;
        const w = [4, 6, 9, 14, 24, 45, 90].find((k) => (t[i + 5] || 5) <= k * 1.25) || 150;
        if (!lines.has(w)) lines.set(w, new Path2D());
        const path = lines.get(w);
        path.moveTo(t[i], t[i + 1]);
        path.lineTo(t[i + 2], t[i + 3]);
        count++;
      }
      const v = net.vias;
      for (let i = 0; i < v.length; i += 3) {
        if (!(v[i + 2] & bit)) continue;
        vias.moveTo(v[i] + 5, v[i + 1]);
        vias.arc(v[i], v[i + 1], 5, 0, TAU);
        vias.moveTo(v[i] + 2, v[i + 1]);
        vias.arc(v[i], v[i + 1], 2, 0, TAU);
        holes++;
      }
    }
    return (store[bit] = { lines: [...lines].sort((a, b) => b[0] - a[0]), vias, count, holes });
  }

  // De près, les couleurs électriques reviennent sur les broches : 0 de loin, 1 de près.
  // « Près » se mesure à la taille des broches à l'écran : un téléphone n'est pas un PC.
  function xray(board, scale) {
    const t = Math.max(0, Math.min(1, (prepare(board).grip * scale - 3.4) / 4.4));
    return t * t * (3 - 2 * t);
  }
  // Une broche cachée sous son composant n'a pas de texte tant qu'on ne la voit pas.
  function hidden(board, p, scale) {
    if (!p.part || xray(board, scale) > 0.5) return false;
    const look = prepare(board).looks.get(p.part);
    return look.style !== 'frame' && inside(look.body, ...spot(p));
  }

  // Sens de la lumière dans le repère de la carte : vers le bas à droite de l'écran.
  function light(m) {
    const det = m.a * m.d - m.b * m.c;
    const x = (m.d - m.c) / det;
    const y = (m.a - m.b) / det;
    const n = Math.hypot(x, y);
    return [x / n, y / n];
  }

  const poly = (ctx, path) => {
    ctx.moveTo(path[0][0], path[0][1]);
    for (let i = 1; i < path.length; i++) ctx.lineTo(path[i][0], path[i][1]);
    ctx.closePath();
  };
  const noShadow = (ctx) => {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
  };

  // Grain du vernis : un bruit fixe, à l'échelle de l'écran, à peine visible.
  let grain = null;
  function grainOf(ctx) {
    if (grain) return grain;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const t = c.getContext('2d');
    const image = t.createImageData(128, 128);
    let s = 11;
    for (let i = 0; i < image.data.length; i += 4) {
      s = (s * 16807) % 2147483647;
      const v = s % 256;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
      image.data[i + 3] = 13;
    }
    t.putImageData(image, 0, 0);
    return (grain = ctx.createPattern(c, 'repeat'));
  }

  // Le circuit nu : vernis, pistes, vias, trous de fixation.
  function board(ctx, o) {
    const { rings } = prepare(o.board);
    const b = o.board.bounds;
    const [lx, ly] = light(o.m);
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const r = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2;
    const g = ctx.createLinearGradient(cx - lx * r, cy - ly * r, cx + lx * r, cy + ly * r);
    g.addColorStop(0, '#262c2e');
    g.addColorStop(0.45, '#171b1d');
    g.addColorStop(1, '#0f1213');
    ctx.fillStyle = g;
    ctx.shadowColor = o.quick ? 'rgb(0 0 0 / .22)' : 'rgb(0 0 0 / .5)';
    ctx.shadowBlur = o.quick ? 0 : 22 * o.dpr;
    ctx.shadowOffsetX = 5 * o.dpr;
    ctx.shadowOffsetY = 9 * o.dpr;
    ctx.fill(o.outline, 'evenodd');
    noShadow(ctx);
    if (!o.quick) {
      const grit = grainOf(ctx);
      grit.setTransform(new DOMMatrix([o.px / o.dpr, 0, 0, o.px / o.dpr, 0, 0]));
      ctx.fillStyle = grit;
      ctx.fill(o.outline, 'evenodd');
    }

    const copper = copperOf(o.board, o.bit);
    if (copper.count) {
      ctx.save();
      ctx.clip(o.outline, 'evenodd');
      ctx.strokeStyle = '#2f393c';
      for (const [w, path] of copper.lines) {
        // De très loin, les pistes fines ne sont plus qu'un voile : inutile de les tracer.
        if (w * o.scale < 0.35 && copper.count > 12000) continue;
        ctx.lineWidth = Math.max(w, 0.6 * o.px);
        ctx.globalAlpha = Math.min(1, 0.45 + w * o.scale * 0.4);
        ctx.stroke(path);
      }
      ctx.globalAlpha = 1;
      if (o.scale > 0.1 && (copper.holes < 15000 || o.scale > 0.3)) {
        ctx.fillStyle = '#465256';
        ctx.fill(copper.vias, 'evenodd');
      }
      ctx.restore();
    }

    if (rings.length) {
      ctx.beginPath();
      for (const [x, y, d] of rings) {
        ctx.moveTo(x + d * 1.42, y);
        ctx.arc(x, y, d * 1.42, 0, TAU);
        ctx.moveTo(x + d, y);
        ctx.arc(x, y, d, 0, TAU);
      }
      ctx.save();
      ctx.clip(o.outline, 'evenodd');
      ctx.fillStyle = GOLD;
      ctx.fill('evenodd');
      ctx.restore();
    }
    ctx.strokeStyle = '#4c5659';
    ctx.lineWidth = Math.max(4, 1.2 * o.px);
    ctx.stroke(o.outline);
  }

  // Les pastilles étamées ou dorées, avant les boîtiers qui en recouvrent une partie.
  function pads(ctx, o) {
    const { looks } = prepare(o.board);
    for (const gold of [false, true]) {
      ctx.beginPath();
      for (const p of o.pins) {
        const look = p.part && looks.get(p.part);
        if (look && look.hides && o.onSide(p.part)) continue; // sous la puce : invisible
        if (look && look.solder && o.onSide(p.part)) continue; // dessinée avec sa pièce, plus bas
        const plated = !p.part || family(p.part) === 'j' || look.style === 'pad' || (look.style === 'bare' && p.part.pins.length === 1);
        if (plated === gold) o.dot(p);
      }
      if (!gold) for (const part of o.parts) for (const path of looks.get(part).solder || []) poly(ctx, path);
      ctx.fillStyle = gold ? GOLD : TIN;
      ctx.fill();
    }
  }

  function bodies(ctx, o) {
    const { looks } = prepare(o.board);
    const [lx, ly] = light(o.m);
    const list = o.parts.map((part) => [part, looks.get(part)]).sort((a, b) => b[1].size - a[1].size);
    const solid = list.filter(([, k]) => k.style !== 'frame' && k.style !== 'bare');
    const outline = (k) => {
      if (k.round) {
        ctx.moveTo(k.body.cx + k.body.w / 2, k.body.cy);
        ctx.arc(k.body.cx, k.body.cy, k.body.w / 2, 0, TAU);
      } else for (const path of k.polys) poly(ctx, path);
    };

    // Ombres portées, par hauteur. Le navigateur les compte en pixels : elles suivent
    // donc la lumière de l'écran, quel que soit le sens de la carte.
    for (const [lo, hi, h] of [[0, 20, 12], [20, 50, 30], [50, 999, 62]]) {
      ctx.beginPath();
      let n = 0;
      for (const [, k] of solid) if (k.rise >= lo && k.rise < hi) { outline(k); n++; }
      if (!n) continue;
      const reach = h * o.scale * o.dpr;
      if (reach < (o.quick ? 1.5 : 0.6)) continue;
      ctx.shadowColor = o.quick ? 'rgb(0 0 0 / .45)' : 'rgb(0 0 0 / .75)';
      ctx.shadowBlur = o.quick ? 0 : Math.min(22 * o.dpr, reach * 0.8);
      ctx.shadowOffsetX = Math.min(8 * o.dpr, reach * 0.28);
      ctx.shadowOffsetY = Math.min(12 * o.dpr, reach * 0.4);
      ctx.fillStyle = '#0c0e0f';
      ctx.fill();
      noShadow(ctx);
    }

    // Blindages et supports : un cadre de métal, l'intérieur reste visible.
    ctx.beginPath();
    for (const [, k] of list) if (k.style === 'frame') outline(k);
    ctx.strokeStyle = '#7f8685';
    ctx.lineWidth = Math.max(14, 2 * o.px);
    ctx.stroke();
    ctx.strokeStyle = '#d5dad8';
    ctx.lineWidth = Math.max(5, 0.8 * o.px);
    ctx.stroke();

    for (const mat of ORDER) {
      const here = solid.filter(([, k]) => k.mat === mat);
      if (!here.length) continue;
      const [fill, lit, dim] = MATTER[mat];
      ctx.beginPath();
      for (const [, k] of here) outline(k);
      ctx.fillStyle = fill;
      ctx.fill();
      // Arêtes : claires vers la lumière, sombres à l'opposé.
      for (const bright of [false, true]) {
        ctx.beginPath();
        for (const [, k] of here) {
          if (k.round || k.size * o.scale < (o.quick ? 9 : 5)) continue;
          for (const path of k.polys) {
            let turn = 0;
            for (let i = 0; i < path.length; i++) { const a = path[i], b = path[(i + 1) % path.length]; turn += a[0] * b[1] - b[0] * a[1]; }
            for (let i = 0; i < path.length; i++) {
              const a = path[i];
              const b = path[(i + 1) % path.length];
              const facing = ((b[1] - a[1]) * lx - (b[0] - a[0]) * ly) * Math.sign(turn);
              if (facing < 0 !== bright) continue;
              ctx.moveTo(a[0], a[1]);
              ctx.lineTo(b[0], b[1]);
            }
          }
        }
        ctx.strokeStyle = bright ? lit : dim;
        ctx.lineWidth = Math.max(0.8 * o.px, Math.min(2.5, 1.6 * o.px));
        ctx.stroke();
      }
    }

    // Bouts métallisés des résistances, condensateurs et petites bobines.
    ctx.beginPath();
    for (const [, k] of solid) if (k.ends && k.body.w * o.scale > 3) for (const end of k.ends) poly(ctx, end);
    ctx.fillStyle = '#d3d7d5';
    ctx.fill();

    for (const [part, k] of solid) if (k.size * o.scale > (o.quick ? 15 : 11)) detail(ctx, o, part, k, lx, ly);
  }

  // Ce qui ne se voit que d'assez près : reflets, puce de silicium, fentes, point de repère.
  function detail(ctx, o, part, k, lx, ly) {
    const { cx, cy, ux, uy, w, h } = k.body;
    // Lumière dans le repère du composant.
    const ax = lx * ux + ly * uy;
    const ay = -lx * uy + ly * ux;
    const across = (Math.abs(ax) * w + Math.abs(ay) * h) / 2;
    const shine = (stops, s) => {
      const g = ctx.createLinearGradient(-ax * across * s, -ay * across * s, ax * across * s, ay * across * s);
      stops.forEach(([at, c]) => g.addColorStop(at, c));
      return g;
    };
    const box = (s, t) => ctx.rect((-w / 2) * s, (-h / 2) * t, w * s, h * t);
    const soft = (s, t, r) => { ctx.beginPath(); ctx.roundRect((-w / 2) * s, (-h / 2) * t, w * s, h * t, Math.min(w, h) * r); };
    ctx.save();
    ctx.transform(ux, uy, -uy, ux, cx, cy);
    if (k.style === 'chip') {
      ctx.beginPath();
      box(1, 1);
      ctx.fillStyle = shine([[0, 'rgb(255 255 255 / .16)'], [0.5, 'rgb(255 255 255 / .03)'], [1, 'rgb(0 0 0 / .28)']], 1);
      ctx.fill();
    } else if (k.style === 'cpu' && k.sip) {
      // Le capot de métal du processeur, et ses deux mémoires le long d'un bord.
      const upright = k.sip < 3;
      const way = k.sip % 2 ? -1 : 1;
      const slab = (r, stops, round) => {
        ctx.beginPath();
        ctx.roundRect(r.x - r.w / 2, r.y - r.h / 2, r.w, r.h, round);
        ctx.fillStyle = shine(stops, 1);
        ctx.fill();
        ctx.strokeStyle = 'rgb(8 14 12 / .8)';
        ctx.lineWidth = Math.max(1.2 * o.px, 4);
        ctx.stroke();
      };
      const lid = lidOf(k);
      slab(lid, [[0, '#f0f3f4'], [0.3, '#b4bcc0'], [0.52, '#dde3e5'], [1, '#7d868b']], 26);
      for (const j of [-1, 1]) {
        const r = upright ? { x: way * w * 0.325, y: j * h * 0.24, w: w * 0.29, h: h * 0.44 } : { x: j * w * 0.24, y: way * h * 0.325, w: w * 0.44, h: h * 0.29 };
        slab(r, [[0, '#3b3f42'], [1, '#17191a']], 4);
      }
    } else if (k.style === 'block') {
      // Boîtier moulé, bouts en métal, trait clair du côté du plus.
      ctx.beginPath();
      box(1, 1);
      ctx.fillStyle = shine([[0, 'rgb(255 255 255 / .2)'], [0.5, 'rgb(255 255 255 / .04)'], [1, 'rgb(0 0 0 / .3)']], 1);
      ctx.fill();
      ctx.beginPath();
      box(0.93, 0.88);
      ctx.fillStyle = shine([[0, '#46443f'], [1, '#2a2927']], 1);
      ctx.fill();
      if (k.plus) {
        ctx.beginPath();
        ctx.rect(k.plus * w * 0.36 - w * 0.045, -h * 0.44, w * 0.09, h * 0.88);
        ctx.fillStyle = '#b9b3a2';
        ctx.fill();
      }
    } else if (k.style === 'cpu') {
      // Le silicium poli, au centre de son support.
      const s = 0.56;
      const t = w > h * 1.25 ? 0.72 : 0.6;
      ctx.beginPath();
      box(1, 1);
      ctx.fillStyle = shine([[0, 'rgb(255 255 255 / .14)'], [1, 'rgb(0 0 0 / .3)']], 1);
      ctx.fill();
      ctx.beginPath();
      box(s, t);
      ctx.fillStyle = shine([[0, '#eef2f4'], [0.28, '#a9b3b9'], [0.5, '#dfe6ea'], [0.72, '#8b969d'], [1, '#6b757c']], s);
      ctx.fill();
      ctx.strokeStyle = '#1d2a26';
      ctx.lineWidth = Math.max(1.2 * o.px, 5);
      ctx.stroke();
    } else if (k.style === 'coil' && k.solder) {
      // Bobine moulée : un bloc gris mat, aux bords à peine cassés.
      soft(1, 1, 0.05);
      ctx.fillStyle = shine([[0, 'rgb(255 255 255 / .2)'], [0.5, 'rgb(255 255 255 / .05)'], [1, 'rgb(0 0 0 / .28)']], 1);
      ctx.fill();
      soft(0.94, 0.94, 0.05);
      ctx.fillStyle = shine([[0, '#5d6062'], [0.55, '#4b4e50'], [1, '#3c3f41']], 1);
      ctx.fill();
    } else if (k.style === 'coil') {
      soft(0.9, 0.9, 0.16);
      ctx.fillStyle = shine([[0, '#8a8e90'], [0.45, '#5b5f61'], [1, '#2f3234']], 0.9);
      ctx.fill();
      soft(0.56, 0.56, 0.28);
      ctx.fillStyle = shine([[0, '#3a3d3f'], [1, '#6e7274']], 0.56);
      ctx.fill();
    } else if (k.style === 'lid' || k.style === 'shell') {
      soft(0.94, 0.94, k.style === 'lid' ? 0.2 : 0.04);
      ctx.fillStyle = shine([[0, '#f2f5f4'], [0.3, '#b9bfbd'], [0.55, '#dce1df'], [1, '#858b89']], 1);
      ctx.fill();
      if (k.style === 'shell') {
        ctx.beginPath();
        box(0.72, 0.62);
        ctx.strokeStyle = 'rgb(40 45 44 / .45)';
        ctx.lineWidth = Math.max(px(o, 1), 4);
        ctx.stroke();
      }
    } else if (k.style === 'plug') {
      SondePlugs.draw(ctx, k.plug, [ax, ay], o.scale);
    } else if (k.style === 'slot') {
      const flat = w >= h;
      ctx.beginPath();
      box(flat ? 0.95 : 0.46, flat ? 0.46 : 0.95);
      ctx.fillStyle = shine([[0, '#060707'], [1, '#2c3032']], 0.6);
      ctx.fill();
      ctx.strokeStyle = 'rgb(190 198 196 / .35)';
      ctx.lineWidth = Math.max(o.px, 2);
      ctx.stroke();
    } else if (k.style === 'key') {
      soft(0.94, 0.94, 0.06);
      ctx.fillStyle = shine([[0, '#eef1f0'], [0.4, '#b4bab8'], [0.6, '#d3d8d6'], [1, '#8a908e']], 1);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, Math.min(w, h) * 0.27, 0, TAU);
      ctx.fillStyle = shine([[0, '#4a4e50'], [1, '#1c1f20']], 0.4);
      ctx.fill();
    } else if (k.style === 'ring') {
      const r = w / 2;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fillStyle = shine(k.mat === 'metal' ? [[0, '#f4f6f5'], [0.45, '#b3b9b7'], [0.6, '#d9dddc'], [1, '#7f8583']] : [[0, '#f7e3b1'], [0.5, '#cfa85a'], [1, '#8d6c2f']], 1);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, k.hole / 2, 0, TAU);
      ctx.fillStyle = k.mat === 'metal' ? '#15191a' : '#8f9a97';
      ctx.fill();
      ctx.strokeStyle = 'rgb(20 25 24 / .7)';
      ctx.lineWidth = Math.max(o.px, 3);
      ctx.stroke();
    } else if (k.style === 'can') {
      const r = w / 2;
      const g = ctx.createRadialGradient(-ax * r * 0.4, -ay * r * 0.4, r * 0.05, 0, 0, r);
      g.addColorStop(0, '#fbfdfc');
      g.addColorStop(0.55, '#c3c9c7');
      g.addColorStop(0.84, '#8f9694');
      g.addColorStop(0.86, '#3b4240');
      g.addColorStop(1, '#23292a');
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fillStyle = g;
      ctx.fill();
    } else if (k.style === 'small') {
      ctx.beginPath();
      box(1, 1);
      ctx.fillStyle = shine([[0, 'rgb(255 255 255 / .34)'], [0.4, 'rgb(255 255 255 / .04)'], [1, 'rgb(0 0 0 / .34)']], 1);
      ctx.fill();
    } else if (k.style === 'pad') {
      ctx.beginPath();
      if (k.round) ctx.arc(0, 0, k.body.w / 2, 0, TAU);
      else if (k.soft) ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) / 2);
      else box(1, 1);
      ctx.fillStyle = shine([[0, '#f7e3b1'], [0.5, '#cfa85a'], [1, '#8d6c2f']], 1);
      ctx.fill();
    }
    if (k.one && k.one[2] * o.scale > 0.9) {
      ctx.beginPath();
      ctx.arc(k.one[0], k.one[1], k.one[2], 0, TAU);
      ctx.fillStyle = k.style === 'cpu' ? GOLD : 'rgb(190 196 194 / .55)';
      ctx.fill();
    }
    ctx.restore();
  }
  const px = (o, n) => n * o.px;

  // Capot d'un processeur qui porte ses mémoires, dans le repère du composant.
  function lidOf({ sip, body: { w, h } }) {
    const way = sip % 2 ? 1 : -1;
    return sip < 3 ? { x: way * w * 0.165, y: 0, w: w * 0.61, h: h * 0.92 } : { x: 0, y: way * h * 0.165, w: w * 0.92, h: h * 0.61 };
  }

  // Marquage d'un boîtier : gravé en gris sur le noir, imprimé en sombre sur le métal.
  function marking(board, part, scale) {
    const look = prepare(board).looks.get(part);
    if (look.style === 'frame' || look.style === 'bare' || (look.hides && xray(board, scale) > 0.25)) return null;
    if (look.plug) return (SondePlugs.tag(look.plug) || {}).ink === 'light' ? 'rgb(226 229 225 / .8)' : 'rgb(28 34 36 / .8)';
    if (look.style === 'cpu' || look.mat === 'metal' || look.mat === 'ivory' || look.mat === 'gold') return 'rgb(28 34 36 / .78)';
    if (look.style === 'small' && String(look.mat).startsWith('cap')) return 'rgb(38 28 16 / .9)';
    return 'rgb(214 217 213 / .72)';
  }

  // Une petite pièce serait cachée par son propre nom : il n'est écrit que de très près.
  const tiny = (board, part) => { const k = prepare(board).looks.get(part); return ['small', 'bare', 'ring'].includes(k.style) || (!!k.plug && !SondePlugs.tag(k.plug)); };

  // Le nom gravé est au milieu du boîtier dessiné, même si le cadre du fichier est plus large.
  function face(board, part) {
    const look = prepare(board).looks.get(part);
    if (look.sip) {
      const lid = lidOf(look);
      const { cx, cy, ux, uy } = look.body;
      return corners(rect(cx + lid.x * ux - lid.y * uy, cy + lid.x * uy + lid.y * ux, ux, uy, lid.w, lid.h));
    }
    if (look.plug) {
      const at = SondePlugs.tag(look.plug);
      if (!at) return corners(look.body);
      const { cx, cy, ux, uy } = look.body;
      // Le connecteur peut être tourné d'un quart de tour dans son cadre.
      const [x, y, vx, vy] = look.plug.turn ? [-at.y, at.x, -uy, ux] : [at.x, at.y, ux, uy];
      return corners(rect(cx + x * ux - y * uy, cy + x * uy + y * ux, vx, vy, at.w, at.h));
    }
    if (look.plus) {
      // Le texte s'écrit à côté du trait de polarité.
      const { cx, cy, ux, uy, w, h } = look.body;
      const off = -look.plus * w * 0.1;
      return corners(rect(cx + ux * off, cy + uy * off, ux, uy, w * 0.74, h));
    }
    return ['chip', 'cpu', 'coil', 'block', 'lid', 'slot', 'shell'].includes(look.style) ? corners(look.body) : null;
  }
  // Part de cette face où le nom peut s'écrire : le silicium poli est plus petit que son support.
  const room = (board, part) => {
    const look = prepare(board).looks.get(part);
    return look.style === 'cpu' && !look.sip ? 0.55 : 1;
  };
  const forget = (board) => ready.delete(board);

  // Vignette de la carte entière, du côté de sa plus grosse puce, sur fond transparent.
  function picture(board, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const b = board.bounds;
    const main = board.parts.reduce((a, p) => (p.pins.length > a.pins.length ? p : a), board.parts[0]);
    const side = !board.flat && main.side === 'B' ? 'B' : 'T';
    const scale = Math.min((width - 24) / Math.max(1, b.x1 - b.x0), (height - 24) / Math.max(1, b.y1 - b.y0));
    const m = SondeGeo.matrix({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, scale, rot: 0, side }, width, height);
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.lineJoin = 'round';
    const outline = new Path2D();
    for (const path of board.outline) {
      path.forEach(([x, y], i) => (i ? outline.lineTo(x, y) : outline.moveTo(x, y)));
      outline.closePath();
    }
    const onSide = (o) => board.flat || o.side === side || o.side === 'O';
    const dot = (p) => ctx.rect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    const o = { board, m, px: 1 / scale, dpr: 1, scale, bit: board.flat ? 3 : side === 'T' ? 1 : 2, outline, onSide, dot, parts: board.parts.filter(onSide), pins: board.pins.filter(onSide) };
    SondeReal.board(ctx, o);
    pads(ctx, o);
    bodies(ctx, o);
    return canvas;
  }

  // À augmenter quand le dessin change : les vignettes de « Mes cartes » sont alors refaites.
  const VERSION = 5;
  /* Une pointe peut-elle toucher cette broche ? Pas une bille sous une puce, ni la grosse masse
   * soudée sous le ventre d'une puce dont seules les broches du bord dépassent. */
  function covered(board, pin) {
    const look = pin.part && prepare(board).looks.get(pin.part);
    if (!look || look.hides || family(pin.part) !== 'u' || look.style !== 'chip') return !!(look && look.hides);
    const [a, b] = local(look.body, ...spot(pin)).map(Math.abs);
    const half = pin.pad ? Math.max(pin.pad.w, pin.pad.h) / 2 : pin.r;
    return Math.min(look.body.w / 2 - a, look.body.h / 2 - b) > half + 2;
  }

  return { VERSION, covered, picture, INK, marking, tiny, room, forget, face, prepare, board, pads, bodies, xray, hidden, light };
})();
