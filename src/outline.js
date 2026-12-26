/* Contours : remet les segments bout à bout, et replie les cartes dont le
 * fichier dessine les deux faces côte à côte (.pcb de téléphones, consoles).
 *
 * Dans ces fichiers, chaque face est vue de son propre côté : l'une est donc
 * le miroir de l'autre. La moitié de gauche (ou du haut) est le dessus. Un
 * même fichier peut contenir plusieurs cartes, par exemple les deux étages
 * d'un iPhone.
 */
var SondeOutline = (function () {
  'use strict';

  const TOUCH = 2; // écart toléré entre deux segments qui se suivent, en mils
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const isClosed = (path) => path.length > 3 && dist(path[0], path[path.length - 1]) <= TOUCH;

  // -------------------------------------------------------------- boucles

  function loops(segs) {
    const list = [];
    const seen = new Set();
    for (const [x1, y1, x2, y2] of segs) {
      if (Math.hypot(x2 - x1, y2 - y1) < 0.001) continue;
      const a = Math.round(x1 * 100) + ',' + Math.round(y1 * 100);
      const b = Math.round(x2 * 100) + ',' + Math.round(y2 * 100);
      const id = a < b ? a + ' ' + b : b + ' ' + a;
      if (seen.has(id)) continue;
      seen.add(id);
      list.push([[x1, y1], [x2, y2]]);
    }

    const cells = new Map();
    const cell = (v) => Math.floor(v / TOUCH);
    list.forEach((s, i) => s.forEach((p, end) => {
      const id = cell(p[0]) + ',' + cell(p[1]);
      if (!cells.has(id)) cells.set(id, []);
      cells.get(id).push([i, end]);
    }));
    const used = new Uint8Array(list.length);

    // Le bout libre le plus proche, et non le premier venu : les arrondis sont
    // faits de segments plus courts que l'écart toléré.
    const follow = (p) => {
      let best = null;
      for (let cx = cell(p[0]) - 1; cx <= cell(p[0]) + 1; cx++) {
        for (let cy = cell(p[1]) - 1; cy <= cell(p[1]) + 1; cy++) {
          for (const [i, end] of cells.get(cx + ',' + cy) || []) {
            if (used[i]) continue;
            const d = dist(list[i][end], p);
            if (d <= TOUCH && (!best || d < best.d)) best = { d, i, end };
          }
        }
      }
      return best;
    };

    const done = [];
    let open = [];
    for (let s = 0; s < list.length; s++) {
      if (used[s]) continue;
      used[s] = 1;
      const path = list[s].slice();
      let closed = false;
      for (let turn = 0; turn < 2 && !closed; turn++) {
        for (;;) {
          const end = path[path.length - 1];
          const next = follow(end);
          const back = path.length > 3 ? dist(end, path[0]) : Infinity;
          if (back <= TOUCH && (!next || back <= next.d)) {
            closed = true;
            break;
          }
          if (!next) break;
          used[next.i] = 1;
          path.push(list[next.i][1 - next.end]);
        }
        if (!closed) path.reverse();
      }
      (closed ? done : open).push(path);
    }
    // Raccords ajoutés par Sonde : le fichier ne les contient pas, on le dira.
    const added = [];
    open = bridge(open, done, added);
    const out = done.concat(open);
    out.added = added;
    out.closed = done.length;
    return out;
  }

  // Certains exports oublient les arrondis : on relie les bouts les plus proches.
  function bridge(open, done, added) {
    if (!open.length || open.length > 200) return open;
    const all = box([].concat(...open, ...done));
    const size = Math.max(all.x1 - all.x0, all.y1 - all.y0);
    let limit = size * 0.08;
    for (;;) {
      let best = null;
      for (let i = 0; i < open.length; i++) {
        const a = open[i];
        if (a.length > 2) {
          const d = dist(a[0], a[a.length - 1]);
          if (d <= limit && (!best || d < best.d)) best = { d, i, j: i };
        }
        for (let j = i + 1; j < open.length; j++) {
          const b = open[j];
          for (const ea of [0, 1]) {
            for (const eb of [0, 1]) {
              const d = dist(ea ? a[a.length - 1] : a[0], eb ? b[b.length - 1] : b[0]);
              if (d <= limit && (!best || d < best.d)) best = { d, i, j, ea, eb };
            }
          }
        }
      }
      if (!best) {
        // Toujours aucun contour fermé : il manque un grand morceau, on ferme quand même.
        if (done.length || limit >= size) return open;
        limit = size;
        continue;
      }
      const a = open[best.i];
      if (best.i === best.j) {
        added.push([a[a.length - 1], a[0]]);
        done.push(a.concat([a[0].slice()]));
        open = open.filter((p) => p !== a);
        continue;
      }
      const b = open[best.j];
      if (!best.ea) a.reverse();
      if (best.eb) b.reverse();
      open = open.filter((p) => p !== a && p !== b);
      added.push([a[a.length - 1], b[0]]);
      open.push(a.concat(b));
    }
  }

  function box(pts) {
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const [x, y] of pts) {
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
    }
    return b;
  }

  function inside(path, x, y) {
    let hit = false;
    for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
      const [xi, yi] = path[i];
      const [xj, yj] = path[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  }

  function toEdge(path, x, y) {
    let best = Infinity;
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1];
      const dx = path[i][0] - ax;
      const dy = path[i][1] - ay;
      const l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return best;
  }

  // -------------------------------------------------------------- pliage

  // Centre de chaque composant, d'après ses broches.
  function centers(raw) {
    const sum = raw.parts.map(() => [0, 0, 0]);
    for (const p of raw.pins) {
      const s = sum[p.part];
      if (!s) continue;
      s[0] += p.x;
      s[1] += p.y;
      s[2]++;
    }
    return sum.map(([x, y, n]) => (n ? [x / n, y / n, n] : null));
  }

  const within = (b, x, y, m) => x >= b.x0 - m && x <= b.x1 + m && y >= b.y0 - m && y <= b.y1 + m;

  // Cherche les moitiés de cartes. Renvoie null si rien ne se replie avec certitude.
  function plan(raw) {
    const shapes = loops(raw.segs).filter(isClosed).map((path) => ({ path, box: box(path), holes: [], pins: 0 }));
    if (shapes.length < 2) return null;
    const mids = centers(raw).filter(Boolean).concat(raw.nails.map((n) => [n.x, n.y, 1]));
    const contains = (a, b) => {
      if (a === b || !within(a.box, b.box.x0, b.box.y0, 1) || !within(a.box, b.box.x1, b.box.y1, 1)) return false;
      const step = Math.max(1, Math.floor(b.path.length / 9));
      let n = 0;
      let k = 0;
      for (let i = 0; i < b.path.length; i += step, n++) if (inside(a.path, b.path[i][0], b.path[i][1])) k++;
      return k > n / 2;
    };
    const holdsPins = (s) => mids.reduce((n, m) => n + (within(s.box, m[0], m[1], 0) && inside(s.path, m[0], m[1]) ? m[2] : 0), 0);

    // Un cadre de feuille : rectangle dont toutes les broches sont dans les formes qu'il entoure.
    const real = shapes.filter((s) => {
      if (s.path.length > 6) return true;
      const kids = shapes.filter((k) => contains(s, k));
      if (kids.length < 2) return true;
      const mine = holdsPins(s);
      const theirs = kids.filter((k) => !kids.some((o) => contains(o, k))).map(holdsPins);
      return theirs.filter(Boolean).length < 2 || theirs.reduce((a, b) => a + b, 0) < mine * 0.98;
    });
    const area = (s) => (s.box.x1 - s.box.x0) * (s.box.y1 - s.box.y0);
    const outer = real.filter((s) => !real.some((o) => contains(o, s)));
    for (const s of real) {
      if (outer.includes(s)) continue;
      const owner = outer.find((o) => contains(o, s));
      if (owner) owner.holes.push(s.path);
    }
    const biggest = Math.max(...outer.map(area));
    for (const s of outer) s.pins = holdsPins(s);
    const boards = outer.filter((s) => s.pins || area(s) > biggest * 0.05);

    const found = [];
    for (let i = 0; i < boards.length; i++) {
      for (let j = i + 1; j < boards.length; j++) {
        const p = match(boards[i], boards[j]);
        if (p) found.push(p);
      }
    }
    // À égalité, on commence par le bord : des cartes identiques se suivent deux par deux.
    found.sort((a, b) => a.score - b.score || a.first - b.first);
    const taken = new Set();
    const pairs = [];
    for (const p of found) {
      if (taken.has(p.top) || taken.has(p.bottom)) continue;
      taken.add(p.top);
      taken.add(p.bottom);
      pairs.push(p);
    }
    if (!pairs.length) return null;
    return { pairs, single: boards.filter((b) => !taken.has(b)) };
  }

  // Deux moitiés : mêmes dimensions, voisines, et l'une est le miroir de l'autre.
  function match(a, b) {
    const size = (s) => [s.box.x1 - s.box.x0, s.box.y1 - s.box.y0];
    const [aw, ah] = size(a);
    const [bw, bh] = size(b);
    const gapW = Math.abs(aw - bw);
    const gapH = Math.abs(ah - bh);
    if (gapW > Math.max(3, aw * 0.002) || gapH > Math.max(3, ah * 0.002)) return null;
    const reach = Math.max(300, Math.min(aw, ah) * 0.3);
    for (const axis of ['x', 'y']) {
      const side = axis === 'x' ? 'y' : 'x';
      const [lo, hi] = a.box[axis + 0] <= b.box[axis + 0] ? [a, b] : [b, a];
      const gap = hi.box[axis + 0] - lo.box[axis + 1];
      if (gap < -1 || gap > reach) continue;
      const shared = Math.min(lo.box[side + 1], hi.box[side + 1]) - Math.max(lo.box[side + 0], hi.box[side + 0]);
      if (shared < 0.8 * (lo.box[side + 1] - lo.box[side + 0])) continue;
      const folded = hi.path.map(([x, y]) => mirror(lo, hi, axis, x, y));
      // Une encoche peut différer d'une moitié à l'autre, pas davantage.
      if (Math.min(follows(folded, lo.path), follows(lo.path, folded)) < 0.85) continue;
      const [top, bottom] = axis === 'x' ? [lo, hi] : [hi, lo];
      return { axis, top, bottom, score: Math.round(gap + 10 * (gapW + gapH)), first: lo.box[axis + 0] };
    }
    return null;
  }

  // Part du tour de a qui passe sur le tour de b, relevée en 150 points réguliers.
  function follows(a, b) {
    let total = 0;
    for (let i = 1; i < a.length; i++) total += dist(a[i - 1], a[i]);
    const step = total / 150;
    let next = step / 2;
    let done = 0;
    let hits = 0;
    let n = 0;
    for (let i = 1; i < a.length; i++) {
      const l = dist(a[i - 1], a[i]);
      for (; next < done + l; next += step, n++) {
        const t = (next - done) / l;
        if (toEdge(b, a[i - 1][0] + (a[i][0] - a[i - 1][0]) * t, a[i - 1][1] + (a[i][1] - a[i - 1][1]) * t) < 6) hits++;
      }
      done += l;
    }
    return n ? hits / n : 0;
  }

  // Rabat un point de la moitié « from » sur la moitié « to ».
  function mirror(to, from, axis, x, y) {
    return axis === 'x'
      ? [to.box.x0 + from.box.x1 - x, y + to.box.y0 - from.box.y0]
      : [x + to.box.x0 - from.box.x0, to.box.y0 + from.box.y1 - y];
  }

  // Sens de numérotation des puces : antihoraire quand on les regarde de face.
  // side : ne compter que les composants de cette face. Sans numéros de broche,
  // l'ordre du fichier en tient lieu.
  function winding(raw, side) {
    const byPart = raw.parts.map(() => []);
    for (const p of raw.pins) if (byPart[p.part]) byPart[p.part].push(p);
    const votes = { ccw: 0, cw: 0 };
    byPart.forEach((pins, i) => {
      if (pins.length < 6 || (side && raw.parts[i].side !== side)) return;
      const grid = balls(pins);
      if (grid) votes[grid > 0 ? 'ccw' : 'cw']++;
      if (grid || pins.length > 200) return;
      const bare = pins.every((p) => !p.num);
      const list = bare ? pins : pins.filter((p) => /^\d+$/.test(p.num)).sort((a, b) => a.num - b.num);
      if (list.length < pins.length * 0.8) return;
      let turn = 0;
      list.forEach((p, i) => {
        const q = list[(i + 1) % list.length];
        turn += p.x * q.y - q.x * p.y;
      });
      const b = box(list.map((p) => [p.x, p.y]));
      const full = (b.x1 - b.x0) * (b.y1 - b.y0);
      if (full < 1 || Math.abs(turn / 2) < full * 0.55) return;
      votes[turn > 0 ? 'ccw' : 'cw']++;
    });
    return votes;
  }

  // Puce à billes : vue de face, avec A1 en haut à gauche, les chiffres vont vers la
  // droite et les lettres vers le bas. 1 si c'est le cas, -1 en miroir, 0 si on ne sait pas.
  const ROWS = 'ABCDEFGHJKLMNPRTUVWY';
  function balls(pins) {
    const list = [];
    for (const p of pins) {
      const m = /^([A-HJ-NPRT-WY]{1,2})(\d{1,2})$/.exec(p.num);
      if (m) list.push([[...m[1]].reduce((n, c) => n * 20 + ROWS.indexOf(c) + 1, 0), +m[2], p.x, p.y]);
    }
    if (list.length < 6 || list.length < pins.length * 0.8) return 0;
    const mean = [0, 1, 2, 3].map((k) => list.reduce((n, v) => n + v[k], 0) / list.length);
    const lean = (a, b) => list.reduce((n, v) => n + (v[a] - mean[a]) * (v[b] - mean[b]), 0);
    const [row, col] = [[lean(0, 2), lean(0, 3)], [lean(1, 2), lean(1, 3)]];
    const size = Math.hypot(...row) * Math.hypot(...col);
    const turn = size ? (col[0] * row[1] - col[1] * row[0]) / size : 0;
    return turn < -0.9 ? 1 : turn > 0.9 ? -1 : 0;
  }

  // Quelle moitié est le dessus ? Les pistes le disent : les broches d'une face sont
  // toutes reliées sur la première couche de cuivre, celles de l'autre sur la dernière.
  function byCopper(raw, pair) {
    const ends = new Map();
    for (const list of raw.traces.values()) {
      for (let i = 0; i + 5 < list.length; i += 6) {
        if (list[i + 4] !== 1 && list[i + 4] !== 2) continue;
        for (const k of [0, 2]) {
          const id = Math.round(list[i + k]) + ',' + Math.round(list[i + k + 1]);
          ends.set(id, (ends.get(id) || 0) | list[i + 4]);
        }
      }
    }
    const votes = { top: [0, 0], bottom: [0, 0] };
    for (const p of raw.pins) {
      const layer = ends.get(Math.round(p.x) + ',' + Math.round(p.y));
      if (layer !== 1 && layer !== 2) continue;
      for (const half of ['top', 'bottom']) if (within(pair[half].box, p.x, p.y, 1)) votes[half][layer - 1]++;
    }
    const straight = votes.top[0] + votes.bottom[1];
    const crossed = votes.top[1] + votes.bottom[0];
    if (straight + crossed < 20) return 0;
    return straight > 4 * crossed ? 1 : crossed > 4 * straight ? -1 : 0;
  }

  // Replie la carte sur place. swap échange le dessus et le dessous.
  function fold(raw, found, swap) {
    let sure = 0;
    for (const p of found.pairs) {
      const copper = byCopper(raw, p);
      if (copper) sure++;
      if (copper < 0) [p.top, p.bottom] = [p.bottom, p.top];
    }
    raw.sided = sure === found.pairs.length ? 'copper' : 'layout';
    const votes = winding(raw);
    const flip = votes.cw >= 8 && votes.cw > 6 * votes.ccw;
    const places = [];
    const boards = found.pairs.map((p) => {
      const [top, bottom] = swap ? [p.bottom, p.top] : [p.top, p.bottom];
      const b = { shape: top, dx: 0, axis: p.axis };
      places.push({ shape: top, board: b, side: 'T' }, { shape: bottom, board: b, side: 'B' });
      return b;
    }).concat(found.single.map((shape) => {
      const b = { shape, dx: 0 };
      places.push({ shape, board: b, side: 'T' });
      return b;
    }));

    // Les moitiés du dessous laissent des trous : on rapproche les cartes.
    boards.sort((a, b) => a.shape.box.x0 - b.shape.box.x0);
    const space = Math.max(...boards.map((b) => b.shape.box.x1 - b.shape.box.x0)) * 0.05;
    boards.forEach((b, i) => {
      const box = b.shape.box;
      const before = boards.slice(0, i).filter((o) => o.shape.box.y0 < box.y1 && o.shape.box.y1 > box.y0);
      if (before.length) b.dx = Math.max(...before.map((o) => o.shape.box.x1 + o.dx)) + space - box.x0;
    });
    const all = box([].concat(...boards.map((b) => [[b.shape.box.x0 + b.dx, b.shape.box.y0], [b.shape.box.x1 + b.dx, b.shape.box.y1]])));

    const place = (x, y) => {
      const near = places.filter((p) => within(p.shape.box, x, y, 5));
      if (near.length === 1) return near[0];
      if (near.length) return near.find((p) => inside(p.shape.path, x, y)) || near[0];
      const away = (b) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1));
      return places.reduce((best, p) => (away(p.shape.box) < away(best.shape.box) ? p : best));
    };
    const move = (p, x, y) => {
      const [nx, ny] = p.side === 'B' ? mirror(p.board.shape, p.shape, p.board.axis, x, y) : [x, y];
      const fx = nx + p.board.dx;
      return [flip ? all.x0 + all.x1 - fx : fx, ny];
    };
    // Un miroir inverse l'angle des pastilles ; deux miroirs s'annulent.
    const odd = (p) => (p.side === 'B') !== flip;
    const shift = (item, p) => {
      [item.x, item.y] = move(p, item.x, item.y);
      if (item.pad && odd(p)) item.pad.rot = -item.pad.rot;
      item.side = item.through ? 'O' : p.side;
    };

    const mids = centers(raw);
    const home = mids.map((m) => (m ? place(m[0], m[1]) : null));
    const pierced = raw.parts.map(() => true);
    for (const pin of raw.pins) {
      if (!pin.through) pierced[pin.part] = false;
      shift(pin, home[pin.part]);
    }
    raw.parts.forEach((part, i) => {
      if (!home[i]) return;
      part.side = pierced[i] ? 'O' : home[i].side;
      if (part.rot && odd(home[i])) part.rot = -part.rot;
      for (let k = 0; part.body && k + 1 < part.body.length; k += 2) [part.body[k], part.body[k + 1]] = move(home[i], part.body[k], part.body[k + 1]);
    });
    for (const n of raw.nails) shift(n, place(n.x, n.y));
    for (const list of raw.traces.values()) {
      for (let i = 0; i + 5 < list.length; i += 6) {
        const p = place((list[i] + list[i + 2]) / 2, (list[i + 1] + list[i + 3]) / 2);
        [list[i], list[i + 1]] = move(p, list[i], list[i + 1]);
        [list[i + 2], list[i + 3]] = move(p, list[i + 2], list[i + 3]);
      }
    }
    for (const list of raw.vias.values()) {
      for (let i = 0; i + 2 < list.length; i += 3) [list[i], list[i + 1]] = move(place(list[i], list[i + 1]), list[i], list[i + 1]);
    }
    if (swap) {
      const turn = (n) => ((n & 1) << 1) | (n >> 1);
      for (const list of raw.traces.values()) for (let i = 4; i < list.length; i += 6) list[i] = turn(list[i]);
      for (const list of raw.vias.values()) for (let i = 2; i < list.length; i += 3) list[i] = turn(list[i]);
    }
    raw.segs = [];
    for (const b of boards) {
      const p = { side: 'T', board: b };
      for (const path of [b.shape.path].concat(b.shape.holes)) {
        const pts = path.map(([x, y]) => move(p, x, y));
        for (let i = 1; i < pts.length; i++) raw.segs.push([...pts[i - 1], ...pts[i]]);
      }
    }
    raw.flat = false;
    raw.boards = boards.length;
    return raw;
  }

  return { loops, plan, fold, winding, within, inside, toEdge };
})();
