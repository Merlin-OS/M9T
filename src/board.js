/* Modèle de carte : à partir des données brutes d'un fichier, construit les
 * liens composant / broche / net et la géométrie à dessiner. Contient aussi
 * les calculs sur les mesures. Aucun accès à l'interface ici.
 */
var SondeBoard = (function () {
  'use strict';

  const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
  const byName = (a, b) => collator.compare(a.name, b.name);

  function netKind(name) {
    if (!name || /^\(?(NC|N\/C|UNCONNECTED|NO_?CONNECT)\)?$/i.test(name) || /^(NC[@_]|unconnected-\()/i.test(name)) return 'nc';
    // KiCad range les nets par feuille : /Alim/3V3. Seule la fin compte.
    const n = name[0] === '/' ? name.slice(name.lastIndexOf('/') + 1) : name;
    if (/^[ADPSC]?GND([_\-\d].*)?$/i.test(n) || /^VSS[A-Z]?$/i.test(n) || /^GND/i.test(n)) return 'gnd';
    // PP3V3_EN ou VBUS_DET commandent ou surveillent une alimentation, sans en être une.
    if (n.indexOf('/') < 1 && /[_-](EN|PG|PGOOD|PWRGD|DET|FB|SNS|SENSE|CTRL)\d*(_L|#)?$/i.test(n)) return 'sig';
    if (/^(\+|PP|[AD]?VCC|[AD]?VDD|VIN|VIO|VBAT|VBUS|VUSB|VSYS|VCORE|V\d|\d+([.,]\d+)?V)/i.test(n) || /_(VCC|VDD|VBUS|VBAT|VSYS)$/i.test(n)) return 'pwr';
    // Deux noms pour une même ligne : PP_VDD_MAIN/VDD_MAIN_SNS est bien l'alimentation.
    if (n.indexOf('/') > 0 && n.split('/').some((one) => netKind(one) === 'pwr')) return 'pwr';
    return 'sig';
  }

  // KiCad écrit RESET# sous la forme ~{RESET}, et « / » sous la forme {slash}.
  const clean = (name) => name.replace(/~\{([^{}]*)\}/g, '$1#').replace(/\{slash\}/g, '/');

  // Les fichiers donnent la diode en millivolts entiers, ou OL.
  function fileDiode(v) {
    const t = String(v === undefined || v === null ? '' : v).trim().replace(/\.$/, '');
    if (/^O\.?L$/i.test(t)) return 'OL';
    return /^\d+$/.test(t) ? (parseInt(t, 10) / 1000).toFixed(3).replace('.', ',') : '';
  }

  // Distance à la broche la plus proche, dans un même composant.
  function nearest(pins) {
    const s = pins.slice().sort((a, b) => a.x - b.x);
    for (let i = 0; i < s.length; i++) {
      let best = s[i].near === undefined ? Infinity : s[i].near;
      for (let j = i + 1; j < s.length && s[j].x - s[i].x < Math.max(best, s[j].near || 0, 1e-9) + 1e-9; j++) {
        const d = Math.hypot(s[j].x - s[i].x, s[j].y - s[i].y);
        if (d < 0.01) continue;
        if (d < best) best = d;
        if (s[j].near === undefined || d < s[j].near) s[j].near = d;
      }
      s[i].near = best;
    }
  }

  // Rayon d'une broche. Quand le fichier donne la forme de la pastille, elle est
  // gardée telle quelle ; sinon le rayon est estimé d'après l'écart entre broches.
  function radii(pins) {
    nearest(pins);
    for (const p of pins) {
      const near = Number.isFinite(p.near) ? p.near : 60;
      const guess = pins.length === 2 ? Math.min(near * 0.27, 60) : Math.min(near * 0.33, 40);
      p.guessed = !(p.pad || p.r > 0);
      p.r = p.pad ? Math.min(p.pad.w, p.pad.h) / 2 : Math.max(2, Math.min(p.r > 0 ? p.r : guess, near * 0.45));
      delete p.near;
    }
  }

  function hull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => {
      const h = [];
      for (const q of list) {
        while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 1e-9) h.pop();
        h.push(q);
      }
      h.pop();
      return h;
    };
    return half(p).concat(half(p.reverse()));
  }

  function rectAt(pts, ux, uy) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, y] of pts) {
      const a = x * ux + y * uy;
      const b = -x * uy + y * ux;
      if (a < a0) a0 = a;
      if (a > a1) a1 = a;
      if (b < b0) b0 = b;
      if (b > b1) b1 = b;
    }
    return { a0, a1, b0, b1, ux, uy, area: (a1 - a0) * (b1 - b0) };
  }

  // Coins de la zone de cuivre d'une broche.
  function padPoints(p) {
    if (p.pad && !p.pad.round) return SondeGeo.corners(p);
    if (p.pad) {
      const c = SondeGeo.capsule(p);
      return [[c.x1, c.y1, c.r], [c.x2, c.y2, c.r]].flatMap(([x, y, r]) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]]);
    }
    return [[p.x - p.r, p.y - p.r], [p.x + p.r, p.y - p.r], [p.x + p.r, p.y + p.r], [p.x - p.r, p.y + p.r]];
  }

  const boxOf = ({ a0, a1, b0, b1, ux, uy }, margin) => {
    const at = (a, b) => [a * ux - b * uy, a * uy + b * ux];
    return [at(a0 - margin, b0 - margin), at(a1 + margin, b0 - margin), at(a1 + margin, b1 + margin), at(a0 - margin, b1 + margin)];
  };

  // Cadre dessiné par le fichier (sérigraphie), s'il entoure bien les broches.
  function bodyBox(part) {
    const b = part.body;
    if (!b || b.length < 8) return null;
    const pts = [];
    for (let i = 0; i < b.length; i += 2) pts.push([b[i], b[i + 1]]);
    const rot = part.rot || 0;
    const ux = Math.cos(rot);
    const uy = Math.sin(rot);
    const drawn = rectAt(pts, ux, uy);
    const pads = rectAt(part.pins.flatMap(padPoints), ux, uy);
    if (drawn.a1 - drawn.a0 < 1 || drawn.b1 - drawn.b0 < 1) return null;
    // Un dessin à côté du composant, ou démesuré, n'est pas son boîtier.
    if (drawn.a0 > pads.a1 || drawn.a1 < pads.a0 || drawn.b0 > pads.b1 || drawn.b1 < pads.b0) return null;
    if (drawn.area > Math.max(pads.area, 400) * 25) return null;
    return { real: boxOf(drawn, 0), box: boxOf(rectAt(pts.concat(part.pins.flatMap(padPoints)), ux, uy), 0) };
  }

  const area = (path) => Math.abs(path.reduce((n, a, i) => n + a[0] * path[(i + 1) % path.length][1] - path[(i + 1) % path.length][0] * a[1], 0) / 2);

  // Vraie forme d'un composant dont le dessin est loin d'un rectangle (nappe, blindage en
  // L) : son cadre droit recouvrirait ses voisins, ou sortirait de la carte.
  function shapeOf(part) {
    const segs = [];
    for (let i = 0; i + 3 < part.body.length; i += 4) segs.push(part.body.slice(i, i + 4));
    if (segs.length < 3 || segs.length > 600) return null;
    const drawn = SondeOutline.loops(segs);
    const loops = drawn.slice(0, drawn.closed).filter((path) => area(path) > 1);
    const total = loops.reduce((n, path) => n + area(path), 0);
    if (!loops.length || total > area(part.real) * 0.8) return null;
    // Un petit composant dessiné en plusieurs morceaux garde son cadre d'un seul tenant.
    if (Math.max(...loops.map(area)) < total * 0.6) return null;
    const holds = (p) => loops.some((path) => SondeOutline.inside(path, p.x, p.y) || SondeOutline.toEdge(path, p.x, p.y) < p.r + 6);
    return part.pins.every(holds) ? loops : null;
  }

  // Où écrire le nom d'une telle forme : autour de son endroit le plus large.
  function labelBox(part) {
    const [x0, y0, x1, y1] = part.extent;
    const within = (x, y) => part.shape.some((path) => SondeOutline.inside(path, x, y));
    let best = null;
    for (let i = 1; i < 24; i++) {
      for (let j = 1; j < 24; j++) {
        const x = x0 + ((x1 - x0) * i) / 24;
        const y = y0 + ((y1 - y0) * j) / 24;
        if (!within(x, y)) continue;
        const r = Math.max(...part.shape.filter((path) => SondeOutline.inside(path, x, y)).map((path) => SondeOutline.toEdge(path, x, y)));
        if (!best || r > best.r) best = { x, y, r };
      }
    }
    if (!best) return part.box;
    const h = best.r * 0.9;
    const reach = (dx, dy) => {
      let d = best.r * 0.7;
      const step = Math.max(best.r * 0.2, 1);
      while (d < x1 - x0 + y1 - y0 && [-0.8, 0, 0.8].every((k) => within(best.x + dx * (d + step) - dy * h * k, best.y + dy * (d + step) + dx * h * k))) d += step;
      return d;
    };
    const [l, r, b, t] = [reach(-1, 0), reach(1, 0), reach(0, -1), reach(0, 1)];
    const [ax, bx, ay, by] = l + r >= b + t ? [l, r, h, h] : [h, h, b, t];
    return [[best.x - ax, best.y - ay], [best.x + bx, best.y - ay], [best.x + bx, best.y + by], [best.x - ax, best.y + by]];
  }

  // Sinon : plus petit rectangle, droit ou incliné, autour des broches. C'est une estimation.
  function partBox(pins) {
    // Rayon médian : une grosse pastille centrale ne doit pas gonfler le cadre.
    const r = pins.map((p) => p.r).sort((a, b) => a - b)[pins.length >> 1] || 10;
    const pts = pins.map((p) => [p.x, p.y]);
    let best = rectAt(pts, 1, 0);
    let margin = r * 1.5;
    if (pins.length > 1) {
      const h = hull(pts);
      const flat = h.length <= 2;
      for (let i = 0; i < h.length; i++) {
        const q = h[(i + 1) % h.length];
        const dx = q[0] - h[i][0];
        const dy = q[1] - h[i][1];
        const d = Math.hypot(dx, dy);
        if (d < 0.01) continue;
        const c = rectAt(pts, dx / d, dy / d);
        const tilt = Math.min(Math.abs(dx), Math.abs(dy)) / d;
        if (tilt < 0.02) continue;
        if (flat || c.area < best.area * 0.95) best = c;
      }
    } else margin = r * 1.4;
    const { ux, uy } = best;
    // Les pastilles dont on connaît la forme ne débordent jamais du cadre.
    const pads = pins.some((p) => p.pad) ? rectAt(pins.flatMap(padPoints), ux, uy) : best;
    const wide = { ux, uy, a0: Math.min(best.a0 - margin, pads.a0 - 2), a1: Math.max(best.a1 + margin, pads.a1 + 2), b0: Math.min(best.b0 - margin, pads.b0 - 2), b1: Math.max(best.b1 + margin, pads.b1 + 2) };
    return boxOf(wide, 0);
  }

  // Remet à l'endroit une carte enregistrée en miroir. Les puces se numérotent dans
  // le sens antihoraire vues de face : si presque toutes tournent à l'envers sur les
  // deux faces, c'est la carte entière qui est retournée.
  function orient(raw, turn) {
    const top = SondeOutline.winding(raw, 'T');
    const bottom = SondeOutline.winding(raw, 'B');
    const good = top.ccw + (raw.flat ? bottom.ccw : bottom.cw);
    const bad = top.cw + (raw.flat ? bottom.cw : bottom.ccw);
    raw.votes = { top, bottom, good, bad };
    const auto = bad >= 8 && bad > 6 * good;
    if (auto === !!turn) return;
    if (auto) SondeParsers.note(raw, 'mirrored', bad + ' puces sur ' + (good + bad));
    raw.turned = true;
    let lo = Infinity;
    let hi = -Infinity;
    const all = raw.pins.concat(raw.nails);
    for (const p of all) {
      lo = Math.min(lo, p.x);
      hi = Math.max(hi, p.x);
    }
    const sum = lo + hi;
    for (const p of all) {
      p.x = sum - p.x;
      if (p.pad) {
        p.pad.rot = -p.pad.rot;
        p.pad.dx = -p.pad.dx;
      }
    }
    for (const part of raw.parts) {
      for (let i = 0; part.body && i < part.body.length; i += 2) part.body[i] = sum - part.body[i];
      if (part.rot) part.rot = -part.rot;
    }
    for (const s of raw.segs) [s[0], s[2]] = [sum - s[0], sum - s[2]];
    for (const list of raw.traces.values()) for (let i = 0; i < list.length; i += 6) [list[i], list[i + 2]] = [sum - list[i], sum - list[i + 2]];
    for (const list of raw.vias.values()) for (let i = 0; i < list.length; i += 3) list[i] = sum - list[i];
  }

  function build(raw, fileName) {
    const board = {
      fileName, format: raw.format, unit: raw.unit, parts: [], pins: [], nets: [], bare: [], netByName: new Map(), partByName: new Map(),
      outline: [], outlineAdded: [], outlineGuessed: false, flat: raw.flat, boards: raw.boards || 1, foldable: false, swapped: false,
      turned: !!raw.turned, sided: raw.sided || '', votes: raw.votes, layered: raw.layered, diodes: 0, log: raw.log, expected: raw.expected, counts: raw.counts,
    };

    const names = new Set();
    const netFor = (name) => {
      const key = netKind(name) === 'nc' ? '' : name;
      let net = board.netByName.get(key);
      if (!net) {
        const shown = clean(key);
        net = { name: (names.has(shown) ? key : shown) || 'Non connecté', kind: netKind(name), pins: [], traces: [], vias: [], diode: '', volt: '', about: '' };
        names.add(net.name);
        board.netByName.set(key, net);
      }
      return net;
    };

    const tmp = raw.parts.map((p) => ({
      name: p.name || '?', side: p.side || 'T', mount: p.mount || 'smd',
      value: (p.value || '').trim(), desc: (p.desc || '').trim(), pkg: p.pkg || '', pins: [], box: null, core: null, body: p.body && p.body.length ? p.body : null, rot: p.rot || 0, real: null,
    }));
    const addPin = (src, part, side) => {
      const pin = {
        id: board.pins.length + 1, x: src.x, y: src.y, sx: src.sx, sy: src.sy, r: src.r || 0, pad: src.pad || null, side, part, net: null,
        num: src.num || '', name: clean(src.name || ''), test: !part && !src.orphan, orphan: !!src.orphan, probe: false, order: 0, diode: fileDiode(src.diode),
      };
      pin.net = netFor(src.net);
      pin.net.pins.push(pin);
      board.pins.push(pin);
      if (part) {
        part.pins.push(pin);
        pin.order = part.pins.length;
      }
      return pin;
    };
    for (const p of raw.pins) {
      const part = tmp[p.part];
      if (!part) p.orphan = true;
      // Les faux composants « ... » servent seulement à porter les points de test.
      const real = part && !part.name.startsWith('...');
      addPin(p, real ? part : null, p.side || (part ? part.side : 'T'));
    }
    // Un clou de test posé sur une broche de la même ligne n'est pas un point de plus :
    // il dit que cette broche est accessible. Sur une autre face ou une autre ligne,
    // c'est un point à part entière.
    const placed = new Map();
    const spot = (x, y) => Math.round(x) + ',' + Math.round(y);
    const stack = (p) => {
      const id = spot(p.x, p.y);
      if (!placed.has(id)) placed.set(id, []);
      placed.get(id).push(p);
    };
    board.pins.forEach(stack);
    for (const n of raw.nails) {
      if (n.via) continue;
      const side = n.side || 'T';
      const here = [];
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) here.push(...(placed.get(spot(n.x + dx, n.y + dy)) || []));
      const under = here.filter((p) => Math.hypot(p.x - n.x, p.y - n.y) <= 1.5 && (p.side === side || p.side === 'O'));
      const same = under.find((p) => p.net === netFor(n.net));
      if (same) {
        same.probe = true;
        continue;
      }
      if (under.length) SondeParsers.note(raw, 'nail-conflict', (n.net || 'sans net') + ' sur une broche de ' + under[0].net.name);
      stack(addPin(n, null, side));
    }
    for (const [name, list] of raw.traces) netFor(name).traces = list;
    for (const [name, list] of raw.vias) netFor(name).vias = list;

    for (const part of tmp) {
      if (!part.pins.length) {
        if (!part.name.startsWith('...')) board.bare.push(part);
        continue;
      }
      radii(part.pins);
      const drawn = bodyBox(part);
      part.real = drawn && drawn.real;
      part.box = drawn ? drawn.box : partBox(part.pins);
      part.extent = [Math.min(...part.box.map((c) => c[0])), Math.min(...part.box.map((c) => c[1])), Math.max(...part.box.map((c) => c[0])), Math.max(...part.box.map((c) => c[1]))];
      part.shape = drawn ? shapeOf(part) : null;
      part.frame = part.shape || [part.box];
      part.label = part.shape ? labelBox(part) : part.box;
      // Grosse pastille centrale (dissipation des QFN) : le nom se place autour.
      const cx = (part.box[0][0] + part.box[2][0]) / 2;
      const cy = (part.box[0][1] + part.box[2][1]) / 2;
      part.core = part.pins.length > 4 ? part.pins.find((p) => p.r > 25 && Math.hypot(p.x - cx, p.y - cy) < p.r * 0.5) || null : null;
      board.parts.push(part);
      if (!board.partByName.has(part.name)) board.partByName.set(part.name, part);
    }
    for (const p of board.pins) {
      if (p.part) continue;
      p.guessed = !(p.pad || p.r > 0);
      p.r = p.pad ? Math.min(p.pad.w, p.pad.h) / 2 : p.r > 0 ? Math.min(p.r, 60) : 9;
    }

    if (!board.pins.length) return null;

    board.nets = [...board.netByName.values()].filter((n) => n.pins.length);
    // Référence d'un net : la valeur de diode la plus fréquente sur ses broches.
    for (const net of board.nets) {
      const votes = new Map();
      for (const p of net.pins) if (p.diode) votes.set(p.diode, (votes.get(p.diode) || 0) + 1);
      if (net.kind === 'nc') continue;
      if (raw.netDiodes && raw.netDiodes.has(net.name)) votes.set(fileDiode(raw.netDiodes.get(net.name)), Infinity);
      if (raw.netVolts && raw.netVolts.has(net.name)) net.volt = raw.netVolts.get(net.name).toFixed(3).replace('.', ',');
      if (raw.netAbout) net.about = raw.netAbout.get(net.name) || '';
      let best = 0;
      for (const [v, n] of votes) {
        if (n <= best) continue;
        best = n;
        net.diode = v;
      }
      if (net.diode) board.diodes++;
    }
    board.parts.sort(byName);
    board.nets.sort(byName);

    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x, y) => {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    };
    for (const p of board.pins) {
      grow(p.x - p.r, p.y - p.r);
      grow(p.x + p.r, p.y + p.r);
    }
    for (const part of board.parts) for (const c of part.box) grow(c[0], c[1]);
    board.outline = SondeOutline.loops(raw.segs);
    board.outlineAdded = board.outline.added;
    if (!board.outline.length) {
      const m = Math.max(x1 - x0, y1 - y0) * 0.015 + 20;
      board.outline = [[[x0 - m, y0 - m], [x1 + m, y0 - m], [x1 + m, y1 + m], [x0 - m, y1 + m], [x0 - m, y0 - m]]];
      board.outlineGuessed = true;
    }
    for (const path of board.outline) for (const [x, y] of path) grow(x, y);
    board.bounds = { x0, y0, x1, y1 };
    SondeGeo.index(board);
    return board;
  }

  // layout : { flat, swap, turn } pour garder les faces côte à côte, les échanger,
  // ou retourner toute la carte en miroir.
  function load(bytes, fileName, keys, layout) {
    const { flat, swap, turn } = layout || {};
    const raw = SondeParsers.parseRaw(bytes, fileName, keys);
    const plan = raw.flat ? SondeOutline.plan(raw) : null;
    if (plan && !flat) SondeOutline.fold(raw, plan, swap);
    orient(raw, turn);
    const board = build(raw, fileName);
    if (!board) throw new SondeParsers.BoardError('Le fichier est reconnu, mais il ne contient aucune broche. Il est sans doute incomplet.');
    board.foldable = !!plan;
    board.swapped = !!(plan && !flat && swap);
    board.id = fingerprint(bytes);
    return board;
  }

  // Empreinte du contenu : retrouve les mesures même si le fichier est renommé.
  function fingerprint(bytes) {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < bytes.length; i++) {
      a = Math.imul(a ^ bytes[i], 2654435761);
      b = Math.imul(b ^ bytes[i], 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }

  // Famille d'un composant, d'après son repère. PR12, PC8… : même famille que R12, C8.
  const FAMILIES = {
    r: ['Résistances', /^P?(R|RN|RP|RT|NTC)\d/i], c: ['Condensateurs', /^P?(C|EC|TC|PC)\d/i], l: ['Bobines et ferrites', /^P?(L|FL|FB)\d/i],
    d: ['Diodes', /^P?(D|ZD|LED|TVS)\d/i], q: ['Transistors', /^P?Q\d/i], u: ['Puces', /^(P?U|IC)\d/i],
    j: ['Connecteurs', /^(J|JP|CN|CON|P|USB)\d/i], y: ['Quartz', /^(Y|X|XTAL)\d/i], x: ['Autres', /^/],
  };
  const family = (part) => part.family || (part.family = Object.keys(FAMILIES).find((k) => FAMILIES[k][1].test(part.name.replace(/^N_/, ''))));

  // Pour un composant à deux nets, le net situé de l'autre côté.
  function across(part, net) {
    let other = null;
    for (const p of part.pins) {
      if (p.net === net) continue;
      if (p.net.kind === 'nc') return null;
      if (other && other !== p.net) return null;
      other = p.net;
    }
    return other;
  }

  // --------------------------------------------------------------- mesures

  const MODES = {
    d: { label: 'Diode', unit: 'V', tol: 0.1, floor: 0.015, low: 0.02 },
    v: { label: 'Tension', unit: 'V', tol: 0.05, floor: 0.03, low: null },
    o: { label: 'Résistance', unit: 'Ω', tol: 0.15, floor: 1, low: 2 },
  };

  // Accepte 0,452 / 452m / 4k7 / 10 kΩ / OL. Renvoie un nombre, Infinity (OL) ou null.
  function readValue(text, mode) {
    const t = String(text || '').trim().replace(/\s+/g, '').replace(/,/g, '.').replace(/(ohms?|Ω|Ω|V)$/i, '');
    if (!t) return null;
    if (/^(O\.?L\.?|1\.|∞|inf)$/i.test(t)) return Infinity;
    const mult = { m: 1e-3, u: 1e-6, 'µ': 1e-6, k: 1e3, K: 1e3, M: 1e6, R: 1, r: 1 };
    let m = /^(-?\d+)([kKMRr])(\d+)$/.exec(t);
    if (m) return parseFloat(m[1] + '.' + m[3]) * mult[m[2]];
    m = /^(-?\d*\.?\d+)([muµkKMRr]?)$/.exec(t);
    if (!m) return null;
    let v = parseFloat(m[1]) * (m[2] ? mult[m[2]] : 1);
    // Beaucoup de multimètres affichent la diode en millivolts.
    if (mode === 'd' && !m[2] && Math.abs(v) > 5) v /= 1000;
    return v;
  }

  function showValue(v, mode) {
    if (v === null || v === undefined) return '';
    if (v === Infinity) return 'OL';
    const f = (x, d) => x.toFixed(d).replace('.', ',');
    if (mode === 'o') {
      if (Math.abs(v) >= 1e6) return f(v / 1e6, 2) + ' MΩ';
      if (Math.abs(v) >= 1e3) return f(v / 1e3, 2) + ' kΩ';
      return f(v, Math.abs(v) < 10 ? 2 : 1) + ' Ω';
    }
    return f(v, 3) + ' V';
  }

  // Compare une mesure à sa référence. state : '', 'ok', 'bad' ou 'warn'.
  function judge(entry, mode, kind) {
    const rule = MODES[mode];
    const m = readValue(entry && entry.m, mode);
    const r = readValue(entry && entry.r, mode);
    if (m === null) return { state: '', text: entry && entry.m ? 'Valeur illisible' : '' };
    const low = rule.low !== null && Math.abs(m) <= rule.low && kind !== 'gnd';
    if (r === null) {
      if (low) return { state: 'warn', text: 'Proche de zéro : court-circuit possible' };
      return { state: '', text: 'Sans référence' };
    }
    if (m === Infinity || r === Infinity) {
      if (m === r) return { state: 'ok', text: 'Conforme' };
      return { state: 'bad', text: m === Infinity ? 'Ligne ouverte' : 'Devrait être OL' };
    }
    const gap = Math.abs(m - r);
    if (gap <= Math.max(Math.abs(r) * rule.tol, rule.floor)) return { state: 'ok', text: 'Conforme' };
    if (low) return { state: 'bad', text: 'Court-circuit probable' };
    if (r === 0) return { state: 'bad', text: 'Écart avec la référence' };
    const pct = Math.round(((m - r) / Math.abs(r)) * 100);
    return { state: 'bad', text: 'Écart de ' + (pct > 0 ? '+' : '−') + Math.abs(pct) + ' %' };
  }

  // Tableau repère / valeur, en CSV ou collé depuis un tableur.
  function readBOM(text) {
    const rows = text.split(/\r\n|\n|\r/).filter((l) => l.trim());
    if (!rows.length) return new Map();
    const count = (c) => rows[0].split(c).length;
    const sep = ['\t', ';', ','].sort((a, b) => count(b) - count(a))[0];
    const split = (line) => {
      const out = [];
      let cell = '';
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
          if (c === '"' && line[i + 1] === '"') cell += line[++i];
          else if (c === '"') quoted = false;
          else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === sep) {
          out.push(cell.trim());
          cell = '';
        } else cell += c;
      }
      out.push(cell.trim());
      return out;
    };
    const table = rows.map(split);
    const head = table[0].map((s) => s.toLowerCase());
    let ref = head.findIndex((s) => /^(ref|r[ée]f|refdes|reference|r[ée]f[ée]rences?|designators?|rep[èe]re|location)/.test(s));
    let val = head.findIndex((s) => /^(val|value|valeur|comment)/.test(s));
    const titled = ref >= 0 && val >= 0;
    if (!titled) {
      ref = 0;
      val = 1;
    }
    const out = new Map();
    for (const row of table.slice(titled ? 1 : 0)) {
      if (!row[val]) continue;
      for (const name of (row[ref] || '').split(/[\s,;]+/)) if (name) out.set(name, row[val]);
    }
    return out;
  }

  return { load, build, orient, family, FAMILIES, across, netKind, readValue, showValue, judge, readBOM, fingerprint, MODES, collator };
})();
