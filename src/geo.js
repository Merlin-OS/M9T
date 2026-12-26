/* Repère unique : tout ce qui passe de la carte à l'écran, ou l'inverse, passe ici.
 *
 * Repère de la carte : mils, axe Y vers le haut, vu de dessus. Le dessous est la
 * même carte retournée autour de l'axe vertical de l'écran. La transformation est
 * affine et réversible ; aucune coordonnée d'écran n'est jamais enregistrée.
 */
var SondeGeo = (function () {
  'use strict';

  // view : { x, y, scale, rot, side }. rot compte des quarts de tour.
  function matrix(view, width, height) {
    const m = view.side === 'B' ? -1 : 1;
    const c = [1, 0, -1, 0][view.rot];
    const s = [0, 1, 0, -1][view.rot];
    const a = c * m * view.scale;
    const b = s * m * view.scale;
    const cc = s * view.scale;
    const d = -c * view.scale;
    return { a, b, c: cc, d, e: width / 2 - a * view.x - cc * view.y, f: height / 2 - b * view.x - d * view.y };
  }
  const toScreen = (m, x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  function toWorld(m, sx, sy) {
    const det = m.a * m.d - m.b * m.c;
    const dx = sx - m.e;
    const dy = sy - m.f;
    return [(m.d * dx - m.c * dy) / det, (m.a * dy - m.b * dx) / det];
  }

  // Coins d'une pastille rectangulaire, ou null pour une pastille ronde.
  function corners(pin) {
    if (!pin.pad || pin.pad.round) return null;
    const { w, h, rot, dx, dy } = pin.pad;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
      const u = (i * w) / 2;
      const v = (j * h) / 2;
      return [pin.x + dx + u * c - v * s, pin.y + dy + u * s + v * c];
    });
  }

  // Axe d'une pastille oblongue : deux bouts et un rayon.
  function capsule(pin) {
    const { w, h, rot, dx, dy } = pin.pad;
    const r = Math.min(w, h) / 2;
    const l = Math.max(w, h) / 2 - r;
    const a = w >= h ? rot : rot + Math.PI / 2;
    const ux = Math.cos(a) * l;
    const uy = Math.sin(a) * l;
    return { x1: pin.x + dx - ux, y1: pin.y + dy - uy, x2: pin.x + dx + ux, y2: pin.y + dy + uy, r };
  }

  // Distance d'un point au bord de la pastille : négative à l'intérieur.
  function distance(pin, x, y) {
    if (!pin.pad) return Math.hypot(x - pin.x, y - pin.y) - pin.r;
    const { w, h, rot, round, dx, dy } = pin.pad;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const px = x - pin.x - dx;
    const py = y - pin.y - dy;
    const u = Math.abs(px * c + py * s);
    const v = Math.abs(-px * s + py * c);
    if (round) {
      const r = Math.min(w, h) / 2;
      return Math.hypot(Math.max(0, u - (w / 2 - r)), Math.max(0, v - (h / 2 - r))) - r;
    }
    const qx = u - w / 2;
    const qy = v - h / 2;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
  }

  function inside(box, x, y) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = box[i];
      const b = box[(i + 1) % 4];
      const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
      if (c && sign && Math.sign(c) !== sign) return false;
      if (c) sign = Math.sign(c);
    }
    return true;
  }
  const area = (b) => Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1]) * Math.hypot(b[2][0] - b[1][0], b[2][1] - b[1][1]);

  // Point d'un segment le plus proche de (x, y).
  function closest(x, y, x0, y0, x1, y1) {
    const l = (x1 - x0) ** 2 + (y1 - y0) ** 2;
    const t = l ? Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / l)) : 0;
    return [x0 + t * (x1 - x0), y0 + t * (y1 - y0)];
  }

  // Quadrillage : retrouve ce qui touche une zone sans parcourir toute la carte.
  function grid(items, extent, size) {
    const cells = new Map();
    const key = (i, j) => i * 131071 + j;
    const at = (v) => Math.floor(v / size);
    items.forEach((item, n) => {
      const [x0, y0, x1, y1] = extent(item);
      for (let i = at(x0); i <= at(x1); i++) {
        for (let j = at(y0); j <= at(y1); j++) {
          const k = key(i, j);
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push(n);
        }
      }
    });
    const mark = new Uint32Array(items.length);
    let turn = 0;
    return function query(x0, y0, x1, y1) {
      const wide = (at(x1) - at(x0) + 1) * (at(y1) - at(y0) + 1);
      if (wide > cells.size) return items;
      turn++;
      const found = [];
      for (let i = at(x0); i <= at(x1); i++) {
        for (let j = at(y0); j <= at(y1); j++) {
          for (const n of cells.get(key(i, j)) || []) {
            if (mark[n] === turn) continue;
            mark[n] = turn;
            found.push(n);
          }
        }
      }
      return found.sort((a, b) => a - b).map((n) => items[n]);
    };
  }

  // Ajoute à la carte ses deux quadrillages, un pour les broches et un pour les composants.
  function index(board) {
    const b = board.bounds;
    const span = Math.max(b.x1 - b.x0, b.y1 - b.y0, 1);
    const size = Math.max(span / 400, Math.min(span / 8, Math.sqrt(((b.x1 - b.x0) * (b.y1 - b.y0) * 6) / Math.max(board.pins.length, 1)) || 1));
    const reach = (p) => (p.pad ? Math.hypot(p.pad.w, p.pad.h) / 2 + Math.hypot(p.pad.dx, p.pad.dy) : p.r);
    board.pinsIn = grid(board.pins, (p) => [p.x - reach(p), p.y - reach(p), p.x + reach(p), p.y + reach(p)], size);
    board.partsIn = grid(board.parts, (p) => p.extent, size * 2);
  }

  // Ce qui se trouve sous un point de la carte, sur la face affichée.
  // unit : taille d'un pixel en mils ; slack : tolérance en pixels ; ok : visible ou non.
  function hit(board, side, x, y, unit, slack, ok) {
    const on = (t) => (board.flat || t.side === 'O' || t.side === side) && (!ok || ok(t));
    const extra = slack * unit;
    let part = null;
    for (const p of board.partsIn(x, y, x, y)) if (on(p) && inside(p.box, x, y) && (!p.shape || p.shape.some((path) => SondeOutline.inside(path, x, y))) && (!part || area(p.box) < area(part.box))) part = p;
    let pin = null;
    let best = Infinity;
    for (const p of board.pinsIn(x - extra, y - extra, x + extra, y + extra)) {
      if (!on(p)) continue;
      // De loin, une broche de moins de 2 pixels ne peut pas être visée : on prend le composant.
      if (p.part && p.r < 2 * unit && part) continue;
      const d = distance(p, x, y);
      if (d > extra) continue;
      // Dans plusieurs pastilles à la fois : la plus petite, puis celle dont le centre est le plus près.
      const score = d <= 0 ? Math.log2(1 + p.r) * 0.5 + Math.hypot(p.x - x, p.y - y) / (1 + p.r) - 1e6 : d;
      if (score < best) {
        best = score;
        pin = p;
      }
    }
    if (pin) return { pin, part: pin.part };
    return part ? { pin: null, part } : null;
  }

  return { matrix, toScreen, toWorld, corners, capsule, distance, closest, inside, area, grid, index, hit };
})();
