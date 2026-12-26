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
    // CPU_CORE, VGA_CORE, NVVDD : des alimentations, sans le préfixe habituel.
    if (/CORE|NVVDD/i.test(n) && coreName(n)) return 'pwr';
    // Deux noms pour une même ligne : PP_VDD_MAIN/VDD_MAIN_SNS est bien l'alimentation.
    if (n.indexOf('/') > 0 && n.split('/').some((one) => netKind(one) === 'pwr')) return 'pwr';
    return 'sig';
  }

  // Alimentation du cœur d'un processeur (CPU, GPU, SoC), d'après son nom. Tous les mots
  // du nom doivent être connus : PP_CPU en est une, PP_CPU_PLL et PP3V3_GPU n'en sont pas.
  const CORE_WORD = /^(PP|P)?(NV)?V?(VCC|VDD|VDDCR|VDDC|CC|DD)?([PE]?CPU|GPU|APU|VGA|GFX|SOC|AXG|GTX?|NB)?[PE]?(CORE)?\d*$|^S\d(SW|\w)?$|^(AWAKE(SW)?|AON|VAR|[A-Z])$/;
  const CORE_KEY = /(CPU|GPU|APU|GFX|SOC|AXG|GTX?|CORE|NVVDD|VDDCR|VDDC)\d*$/;
  function coreName(name) {
    const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
    const low = (w) => /^(PP|P)?(0V\d+|1V[0-4]\d*)$/.test(w);
    const plain = words.filter((w) => !low(w));
    // Une tension écrite dans le nom : seulement si elle est basse et que « CORE » y est aussi.
    if (plain.length < words.length && !/CORE/i.test(name)) return false;
    return plain.every((w) => CORE_WORD.test(w)) && plain.some((w) => CORE_KEY.test(w));
  }

  // Type de ligne pour juger une mesure : 'gnd', 'core', 'pwr', 'sig' ou 'nc'.
  function ruleOf(name, kind) {
    if (kind !== 'pwr' && kind !== 'sig') return kind;
    const n = name[0] === '/' ? name.slice(name.lastIndexOf('/') + 1) : name;
    for (const one of n.split('/')) {
      // VCORE_SENSE touche directement l'alimentation qu'elle surveille.
      const base = one.replace(/[_-](SNS|SENSE)\d*([_-][PN])?$/i, '');
      if (netKind(base) === 'pwr' && coreName(base)) return 'core';
    }
    return kind;
  }

  // KiCad écrit RESET# sous la forme ~{RESET}, et code certains signes : « / » devient {slash}.
  const SIGNS = { slash: '/', backslash: '\\', space: ' ', colon: ':', lt: '<', gt: '>', dblquote: '"' };
  const clean = (name) => name.replace(/\{(\w+)\}/g, (m, e) => SIGNS[e] || m).replace(/~\{([^{}]*)\}/g, '$1#');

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
      let best = Infinity;
      for (const way of [1, -1]) {
        for (let j = i + way; s[j] && Math.abs(s[j].x - s[i].x) < best; j += way) {
          const d = Math.hypot(s[j].x - s[i].x, s[j].y - s[i].y);
          if (d >= 0.01 && d < best) best = d;
        }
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

  /* Quatre broches en croix : deux aux bouts, deux au milieu des côtés (condensateur à trois
   * bornes, embase d'antenne). Rend l'axe des bouts et les deux écarts, sinon null. */
  function crossOf(pins) {
    if (pins.length !== 4) return null;
    const [x, y] = [0, 1].map((k) => pins.reduce((s, p) => s + (k ? p.y : p.x), 0) / 4);
    const v = pins.map((p) => [p.x - x, p.y - y]);
    const far = Math.max(...v.map((a) => Math.hypot(...a)));
    const facing = [1, 2, 3].find((i) => Math.hypot(v[0][0] + v[i][0], v[0][1] + v[i][1]) < far * 0.15);
    if (!facing || !far) return null;
    const [i, j] = [1, 2, 3].filter((k) => k !== facing);
    const arm = (a, b) => ({ x: pins[b].x - pins[a].x, y: pins[b].y - pins[a].y, d: Math.hypot(pins[b].x - pins[a].x, pins[b].y - pins[a].y) });
    const [A, B] = [arm(0, facing), arm(i, j)];
    if (!A.d || !B.d || Math.hypot(v[i][0] + v[j][0], v[i][1] + v[j][1]) > far * 0.15 || Math.abs(A.x * B.x + A.y * B.y) > A.d * B.d * 0.12) return null;
    const even = Math.max(A.d, B.d) < Math.min(A.d, B.d) * 1.1;
    // Quatre broches en carré droit : leurs diagonales se croisent aussi, mais ce n'est pas une croix.
    if (even && Math.min(Math.abs(A.x), Math.abs(A.y)) > A.d * 0.2) return null;
    const [long, short] = (even ? Math.abs(A.x) > Math.abs(B.x) : A.d > B.d) ? [A, B] : [B, A];
    return { x, y, ux: long.x / long.d, uy: long.y / long.d, long: long.d, short: short.d };
  }

  // Sinon : plus petit rectangle, droit ou incliné, autour des broches. C'est une estimation.
  function partBox(pins) {
    // Rayon médian : une grosse pastille centrale ne doit pas gonfler le cadre.
    const r = pins.map((p) => p.r).sort((a, b) => a - b)[pins.length >> 1] || 10;
    const pts = pins.map((p) => [p.x, p.y]);
    let best = rectAt(pts, 1, 0);
    let margin = r * 1.5;
    // En croix, le plus petit rectangle serait en biais : l'axe des bouts donne le vrai sens.
    const cross = crossOf(pins);
    if (cross) best = rectAt(pts, cross.ux, cross.uy);
    else if (pins.length > 1) {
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

  // Sur les cartes Apple récentes, un repère est un type suivi de quatre caractères : la page du
  // schéma, puis le rang. CN001 est un condensateur de la page N0, pas un connecteur ; UN000 une puce.
  // Preuve demandée : presque tous les C, R et U du fichier s'écrivent ainsi, sur plusieurs pages à lettre.
  function pagedNames(parts) {
    const all = parts.filter((p) => /^[CRU][0-9A-Z]/.test(p.name));
    const paged = all.filter((p) => /^[CRU][0-9A-Z]{4}$/.test(p.name));
    const pages = new Set(paged.filter((p) => /^C[A-Z]/.test(p.name)).map((p) => p.name[1]));
    return all.length >= 40 && paged.length >= all.length * 0.97 && pages.size >= 4;
  }
  function pagedFamily(name) {
    if (/^[CRLUQDJY][0-9A-Z]{4}$/.test(name)) return name[0].toLowerCase();
    if (/^F[LB][0-9A-Z]{4}$/.test(name)) return 'l';
    if (/^D[SZ][0-9A-Z]{4}$/.test(name)) return 'd';
    return 'x';
  }

  // Longueur et largeur habituelles d'une pièce à deux broches, d'après l'écart de ses broches.
  // Sert quand le fichier ne donne ni pastilles ni contour. Écarts relevés sur une vraie carte
  // dont le schéma donne les boîtiers : 1 500 pièces, aucune hors de ces bornes.
  function usualSize(kind, d) {
    if (d < 26) return [24, 12]; // 0201
    if (d < 44) return [40, 20]; // 0402
    if (kind === 'l') return d < 53 ? [79, 60] : d < 62 ? [63, 31] : d < 80 ? [d * 1.4, d * 1.1] : d < 150 ? [126, 90] : [d * 1.22, d * 1.22]; // une grosse bobine est carrée
    if (d < 61) return [63, 31]; // 0603
    if (d < 92) return [79, 49]; // 0805
    if (d < 150) return [126, 63]; // 1206
    if (kind === 'r') return d < 206 ? [197, 98] : d < 245 ? [250, 126] : null;
    return d < 200 ? [177, 126] : d < 280 ? [287, 169] : null; // au-delà de 5 mm : un bloc au tantale
  }

  // Donne sa taille à un composant : le cadre suit, et avec lui la zone où l'on clique.
  // center : pour une pièce ronde, le centre au lieu de celui des broches.
  function resize(part, size, center) {
    let [cx, cy, ux, uy] = [(part.box[0][0] + part.box[2][0]) / 2, (part.box[0][1] + part.box[2][1]) / 2, 1, 0];
    let [long, wide] = size;
    if (center) [cx, cy] = center;
    else if (part.pins.length === 2) {
      const [p, q] = part.pins;
      const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      [cx, cy, ux, uy] = [(p.x + q.x) / 2, (p.y + q.y) / 2, (q.x - p.x) / d, (q.y - p.y) / d];
      for (const pin of part.pins) if (pin.guessed) pin.r = Math.min(pin.r, wide / 2);
      long = Math.max(long, d + p.r);
    } else {
      const [a, b, , c] = part.box;
      const w = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      [ux, uy] = [(b[0] - a[0]) / w, (b[1] - a[1]) / w];
      if (Math.hypot(c[0] - a[0], c[1] - a[1]) > w) [ux, uy] = [-uy, ux];
    }
    part.size = size;
    const at = (i, j) => [cx + (ux * i * long - uy * j * wide) / 2, cy + (uy * i * long + ux * j * wide) / 2];
    // Mêmes coins, dans le même ordre, qu'un cadre droit : le nom s'écrit dans le bon sens.
    part.box = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
    part.extent = [Math.min(...part.box.map((c) => c[0])), Math.min(...part.box.map((c) => c[1])), Math.max(...part.box.map((c) => c[0])), Math.max(...part.box.map((c) => c[1]))];
    part.frame = [part.box];
    part.label = part.box;
  }

  /* Certains dessinateurs écrivent dans la valeur que la pièce n'est pas montée : « DNP »,
   * « NA(10k) », « (na)100K ». Les mots clairs suffisent. « NA » ou « NC » veulent parfois dire
   * « sans objet » : ils ne comptent que si la plupart des pièces du fichier ont une vraie valeur. */
  const SURE = /(^|[\s(,;_/-])(DN[PIFSM]|NO[_ -]?(STUFF|POP|LOAD|MOUNT)|NOT[_ -](MOUNTED|FITTED|POPULATED|INSTALLED)|DO[_ -]NOT[_ -](MOUNT|FIT|POPULATE|INSTALL|STUFF))($|[\s),;_/-])/i;
  const VAGUE = /^(NA|N\/A|NC|NM|NU)(\(.*\))?$|^\((NA|NC|NM|NU)\)/i;
  function unfitted(parts) {
    const vague = parts.filter((p) => VAGUE.test((p.value || '').trim()));
    const told = parts.filter((p) => (p.value || '').trim()).length - vague.length;
    const out = new Set(told > parts.length / 2 && vague.length < told / 3 ? vague : []);
    for (const p of parts) if (p.off || SURE.test(p.value || '')) out.add(p);
    return out;
  }

  function build(raw, fileName) {
    const board = {
      fileName, format: raw.format, unit: raw.unit, guessed: raw.guessed || '', parts: [], pins: [], nets: [], bare: [], netByName: new Map(), partByName: new Map(),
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

    const empty = unfitted(raw.parts);
    const tmp = raw.parts.map((p) => ({
      name: p.name || '?', side: p.side || 'T', mount: p.mount || 'smd',
      value: (p.value || '').trim(), desc: (p.desc || '').trim(), pkg: p.pkg || '', pins: [], box: null, core: null, body: p.body && p.body.length ? p.body : null, rot: p.rot || 0, real: null, absent: empty.has(p), unfit: empty.has(p),
    }));
    const addPin = (src, part, side) => {
      const pin = {
        id: board.pins.length + 1, x: src.x, y: src.y, sx: src.sx, sy: src.sy, r: src.r || 0, pad: src.pad || null, side, part, net: null,
        num: src.num || '', name: clean(src.name || ''), drill: src.drill || 0, test: !part && !src.orphan, orphan: !!src.orphan, probe: false, order: 0, diode: fileDiode(src.diode),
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

    const paged = pagedNames(tmp.filter((part) => part.pins.length));
    for (const part of tmp) {
      if (!part.pins.length) {
        if (!part.name.startsWith('...')) board.bare.push(part);
        continue;
      }
      radii(part.pins);
      if (paged) part.family = pagedFamily(part.name);
      // Rien n'est soudé ici : un point de test, ou une jonction de cuivre (XW).
      const point = part.pins.length === 1 && part.pins[0].guessed && (/^TP/.test(part.name) || (paged && /^PP/.test(part.name)));
      if (point) part.pins[0].r = 9;
      part.empty = point || (paged && /^XW/.test(part.name));
      const drawn = bodyBox(part);
      part.real = drawn && drawn.real;
      part.box = drawn ? drawn.box : partBox(part.pins);
      part.extent = [Math.min(...part.box.map((c) => c[0])), Math.min(...part.box.map((c) => c[1])), Math.max(...part.box.map((c) => c[0])), Math.max(...part.box.map((c) => c[1]))];
      if (!drawn && part.pins.length === 2 && 'rcl'.includes(family(part)) && part.pins.every((p) => p.guessed && p.side !== 'O')) {
        const [p, q] = part.pins;
        const size = usualSize(family(part), Math.hypot(p.x - q.x, p.y - q.y));
        if (size) resize(part, size);
      }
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
    // PP3V3_S2_REG_SNS relie 84 broches : c'est l'alimentation elle-même, après sa résistance de mesure.
    // Une vraie ligne de surveillance n'en relie que quelques-unes.
    for (const net of board.nets) {
      const rail = net.kind === 'sig' && net.pins.length >= 12 && /^(.+)[_-](SNS|SENSE)$/i.exec(net.name);
      if (rail && netKind(rail[1]) === 'pwr') net.kind = 'pwr';
    }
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
    // Une bobine laisse passer le courant continu : au multimètre, la ligne qui la suit
    // se mesure comme celle d'en face. C'est le cas de la sortie d'un régulateur (SW, LX).
    for (const net of board.nets) net.rule = ruleOf(net.name, net.kind);
    const rank = { core: 3, gnd: 2, pwr: 1 };
    for (const part of board.parts) {
      if (family(part) !== 'l') continue;
      for (const net of new Set(part.pins.map((p) => p.net))) {
        const other = net.kind === 'sig' && across(part, net);
        const rule = other && ruleOf(other.name, other.kind);
        if (rank[rule] > (rank[net.rule] || 0)) {
          net.rule = rule;
          net.like = { net: other, part };
        }
      }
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
    // Une grosse bobine estimée ne recouvre pas les broches de ses voisines.
    const big = board.parts.filter((part) => part.size && part.size[0] >= 150 && family(part) === 'l');
    if (big.length) {
      board.bounds = { x0, y0, x1, y1 };
      SondeGeo.index(board);
    }
    for (const part of big) {
      const [p, q] = part.pins;
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      const [ux, uy] = [(q.x - p.x) / d, (q.y - p.y) / d];
      let half = part.size[1] / 2;
      for (const o of board.pinsIn(...part.extent)) {
        if (o.part === part || (o.side !== part.side && o.side !== 'O' && !board.flat)) continue;
        const [x, y] = [o.x - (p.x + q.x) / 2, o.y - (p.y + q.y) / 2];
        if (Math.abs(x * ux + y * uy) < part.size[0] / 2) half = Math.min(half, Math.max(Math.abs(-x * uy + y * ux) - o.r, d * 0.2));
      }
      if (half * 2 < part.size[1]) resize(part, [part.size[0], half * 2]);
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
    const { flat, swap, turn, unit } = layout || {};
    const raw = SondeParsers.parseRaw(bytes, fileName, keys, unit);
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
  // Un repère hors usage (HDMI1, DC5, X1) dont la valeur dit une prise en est une.
  const PLUG = /CONN|JACK|HDMI|USB.?[ABC]|TYPE.?C|RECEPTACLE|STEMMA|QWIIC|FPC|FFC|HEADER/i;
  function familyOf(part) {
    const kind = Object.keys(FAMILIES).find((k) => FAMILIES[k][1].test(part.name.replace(/^N_/, '')));
    return 'xy'.includes(kind) && part.pins.length >= 4 && PLUG.test(part.name + ' ' + (part.value || '')) ? 'j' : kind;
  }
  const family = (part) => part.family || (part.family = familyOf(part));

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
    d: { label: 'Diode', unit: 'V' },
    v: { label: 'Tension', unit: 'V' },
    o: { label: 'Résistance', unit: 'Ω' },
  };

  // Seuils par type de ligne. Origine des chiffres : docs/AUDIT.md, « Jugement des mesures ».
  //   down, up  écart accepté sous et au-dessus de la référence (0.1 = 10 %)
  //   far       au-delà de l'écart accepté et jusqu'à « far », c'est seulement à confirmer
  //   floor     écart toujours accepté : précision du multimètre et des cordons
  //   short     sans référence : court-circuit possible en dessous
  //   low       sans référence : valeur basse ; avec référence : court-circuit probable
  const RULES = {
    pwr: {
      d: { down: 0.1, up: 0.1, floor: 0.015, short: 0.005, low: 0.02 },
      v: { down: 0.05, up: 0.05, floor: 0.03, short: 0.05, low: 0.05 },
      o: { down: 0.15, up: 0.15, floor: 1, short: 2, low: 5 },
    },
    core: {
      d: { down: 0.5, up: 1, far: [0.75, 3], floor: 0.003, low: 0.02 },
      v: { down: 0.5, up: 0.75, floor: 0.03, short: 0.05, low: 0.05 },
      o: { down: 0.5, up: 1, far: [0.75, 3], floor: 0.3, low: 11 },
    },
    sig: {
      d: { down: 0.1, up: 0.1, floor: 0.015, short: 0.02, low: 0.02 },
      v: { down: 0.1, up: 0.1, floor: 0.05 }, // 0 V est un état normal
      o: { down: 0.15, up: 0.15, floor: 1, short: 2, low: 2 },
    },
    gnd: { d: { low: 0.02 }, v: { low: 0.05 }, o: { low: 2 } },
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

  // Compare une mesure à sa référence, selon le type de ligne (net.rule).
  // state : '', 'ok', 'bad' ou 'warn'. hint : ce qu'il faut faire ensuite, s'il y a lieu.
  function judge(entry, mode, type) {
    const kind = RULES[type] ? type : 'sig';
    const m = readValue(entry && entry.m, mode);
    const r = readValue(entry && entry.r, mode);
    if (m === null) return { state: '', text: entry && entry.m ? 'Valeur illisible' : '' };
    let rule = RULES[kind][mode];

    // La masse est sa propre référence.
    if (kind === 'gnd') {
      if (Math.abs(m) <= rule.low) return { state: 'ok', text: 'Conforme' };
      return { state: 'warn', text: 'Devrait être proche de zéro', hint: 'Cette ligne est reliée à la masse. Vérifie le contact de la pointe, puis les soudures.' };
    }

    const off = { text: 'Pas de tension', hint: 'Ligne éteinte ou en court-circuit : vérifie en résistance, carte débranchée.' };
    if (r === null) {
      if (Math.abs(m) <= rule.short) return mode === 'v' ? { state: 'warn', ...off } : { state: 'warn', text: 'Proche de zéro : court-circuit possible' };
      if (!(Math.abs(m) <= rule.low)) return { state: '', text: 'Sans référence' };
      if (kind === 'core') return { state: '', text: 'Souvent normal ici', hint: 'Une alimentation de processeur descend souvent à quelques ohms, parfois sous 1 Ω. Seule une carte saine du même modèle permet de trancher.' };
      return { state: 'warn', text: 'Basse : à comparer', hint: (mode === 'd' ? 'Confirme en résistance, puis compare' : 'Compare') + ' à une carte saine du même modèle.' };
    }
    if (m === Infinity || r === Infinity) {
      if (m === r) return { state: 'ok', text: 'Conforme' };
      return { state: 'bad', text: m === Infinity ? 'Ligne ouverte' : 'Devrait être OL' };
    }
    // Une référence presque nulle dit que la ligne est du même genre, quel que soit son nom.
    // Sans cela, la marge fixe déclarerait conforme un court-circuit franc.
    if (mode !== 'v' && Math.abs(r) <= rule.low) rule = RULES.core[mode];

    const gap = m - r;
    const size = Math.abs(gap);
    const part = gap < 0 ? 0 : 1;
    const faint = rule.far && Math.abs(m) < Math.abs(r) * (1 - rule.down);
    if (size <= Math.max(Math.abs(r) * (part ? rule.up : rule.down), rule.floor)) {
      if (faint) return { state: 'warn', text: 'Trop proche de zéro pour conclure', hint: 'À ces valeurs, les cordons du multimètre comptent autant que la ligne. Touche les pointes entre elles et retire cette valeur.' };
      return { state: 'ok', text: 'Conforme' };
    }
    if (Math.abs(r) <= rule.floor) return { state: 'bad', text: 'Écart avec la référence' };
    if (mode === 'v') {
      if (Math.abs(m) <= rule.low) return { state: 'bad', ...off };
    } else if (Math.abs(m) <= rule.low && (!rule.far || Math.abs(m) < Math.abs(r) * (1 - rule.far[0]))) return { state: 'bad', text: 'Court-circuit probable' };
    const pct = Math.round((gap / Math.abs(r)) * 100);
    const text = 'Écart de ' + (pct > 0 ? '+' : '−') + Math.abs(pct) + ' %';
    if (rule.far && size <= Math.abs(r) * rule.far[part]) return { state: 'warn', text, hint: 'Deux puces saines peuvent différer autant. À confirmer sur une autre carte.' };
    return { state: 'bad', text };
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

  return { load, build, resize, crossOf, orient, family, FAMILIES, across, netKind, ruleOf, readValue, showValue, judge, readBOM, fingerprint, MODES, collator };
})();
