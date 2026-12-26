/* Modèle de carte : à partir des données brutes d'un fichier, construit les
 * liens composant / broche / net et la géométrie à dessiner. Contient aussi
 * les calculs sur les mesures. Aucun accès à l'interface ici.
 */
var SondeBoard = (function () {
  'use strict';

  const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
  const byName = (a, b) => collator.compare(a.name, b.name);

  function netKind(name) {
    if (!name || /^(NC|N\/C|UNCONNECTED|NO_?CONNECT)$/i.test(name) || /^NC[@_]/i.test(name)) return 'nc';
    if (/^[ADPSC]?GND([_\-\d].*)?$/i.test(name) || /^VSS[A-Z]?$/i.test(name) || /^GND/i.test(name)) return 'gnd';
    if (/^(\+|PP|VCC|VDD|VIN|VBAT|VBUS|VSYS|VCORE|V\d|\d+V)/i.test(name)) return 'pwr';
    return 'sig';
  }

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

  function radii(pins) {
    nearest(pins);
    for (const p of pins) {
      const near = Number.isFinite(p.near) ? p.near : 60;
      const guess = pins.length === 2 ? Math.min(near * 0.27, 60) : Math.min(near * 0.33, 40);
      p.r = Math.max(2, Math.min(p.r > 0 ? p.r : guess, near * 0.45));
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

  // Contour d'un composant : plus petit rectangle, droit ou incliné, autour de ses broches.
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
    const a0 = best.a0 - margin, a1 = best.a1 + margin, b0 = best.b0 - margin, b1 = best.b1 + margin;
    const at = (a, b) => [a * ux - b * uy, a * uy + b * ux];
    return [at(a0, b0), at(a1, b0), at(a1, b1), at(a0, b1)];
  }

  // Remet bout à bout les segments du contour pour pouvoir le remplir.
  function loops(segs) {
    const left = segs.filter((s) => s[0] !== s[2] || s[1] !== s[3]);
    const out = [];
    const near = (ax, ay, bx, by) => Math.abs(ax - bx) + Math.abs(ay - by) < 2;
    while (left.length) {
      const s = left.shift();
      const path = [[s[0], s[1]], [s[2], s[3]]];
      for (;;) {
        const [ex, ey] = path[path.length - 1];
        if (path.length > 2 && near(ex, ey, path[0][0], path[0][1])) break;
        const i = left.findIndex((q) => near(q[0], q[1], ex, ey) || near(q[2], q[3], ex, ey));
        if (i < 0) break;
        const q = left.splice(i, 1)[0];
        path.push(near(q[0], q[1], ex, ey) ? [q[2], q[3]] : [q[0], q[1]]);
      }
      out.push(path);
    }
    return out;
  }

  function build(raw, fileName) {
    const board = { fileName, format: raw.format, parts: [], pins: [], nets: [], netByName: new Map(), partByName: new Map(), outline: [], outlineGuessed: false, flat: raw.flat, diodes: 0 };

    const netFor = (name) => {
      const key = netKind(name) === 'nc' ? '' : name;
      let net = board.netByName.get(key);
      if (!net) {
        net = { name: key || 'Non connecté', key, kind: netKind(name), pins: [], traces: [], vias: [], diode: '' };
        board.netByName.set(key, net);
      }
      return net;
    };

    const tmp = raw.parts.map((p) => ({
      name: p.name || '?', side: p.side || 'T', mount: p.mount || 'smd',
      value: (p.value || '').trim(), desc: (p.desc || '').trim(), pkg: p.pkg || '', pins: [], box: null, core: null,
    }));
    const addPin = (src, part, side) => {
      const pin = { x: src.x, y: src.y, r: src.r || 0, side, part, net: null, num: src.num || '', name: src.name || '', test: !part, order: 0, diode: fileDiode(src.diode) };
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
      // Les faux composants « ... » servent seulement à porter les points de test.
      const real = part && !part.name.startsWith('...');
      addPin(p, real ? part : null, p.side || (part ? part.side : 'T'));
    }
    const taken = new Set(board.pins.map((p) => Math.round(p.x) + ',' + Math.round(p.y)));
    for (const n of raw.nails) {
      if (n.via || taken.has(Math.round(n.x) + ',' + Math.round(n.y))) continue;
      addPin(n, null, n.side || 'T');
    }
    for (const [name, list] of raw.traces) netFor(name).traces = list;
    for (const [name, list] of raw.vias) netFor(name).vias = list;

    for (const part of tmp) {
      if (!part.pins.length) continue;
      radii(part.pins);
      part.box = partBox(part.pins);
      // Grosse pastille centrale (dissipation des QFN) : le nom se place autour.
      const cx = (part.box[0][0] + part.box[2][0]) / 2;
      const cy = (part.box[0][1] + part.box[2][1]) / 2;
      part.core = part.pins.length > 4 ? part.pins.find((p) => p.r > 25 && Math.hypot(p.x - cx, p.y - cy) < p.r * 0.5) || null : null;
      board.parts.push(part);
      if (!board.partByName.has(part.name)) board.partByName.set(part.name, part);
    }
    for (const p of board.pins) if (p.test) p.r = p.r > 0 ? Math.min(p.r, 30) : 9;

    if (!board.pins.length) return null;

    board.nets = [...board.netByName.values()].filter((n) => n.pins.length);
    // Référence d'un net : la valeur de diode la plus fréquente sur ses broches.
    for (const net of board.nets) {
      const votes = new Map();
      for (const p of net.pins) if (p.diode) votes.set(p.diode, (votes.get(p.diode) || 0) + 1);
      if (raw.netDiodes && raw.netDiodes.has(net.name)) votes.set(fileDiode(raw.netDiodes.get(net.name)), Infinity);
      if (net.kind === 'nc') continue;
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
    board.outline = loops(raw.segs);
    if (!board.outline.length) {
      const m = Math.max(x1 - x0, y1 - y0) * 0.015 + 20;
      board.outline = [[[x0 - m, y0 - m], [x1 + m, y0 - m], [x1 + m, y1 + m], [x0 - m, y1 + m], [x0 - m, y0 - m]]];
      board.outlineGuessed = true;
    }
    for (const path of board.outline) for (const [x, y] of path) grow(x, y);
    board.bounds = { x0, y0, x1, y1 };
    return board;
  }

  function load(bytes, fileName, keys) {
    const board = build(SondeParsers.parseRaw(bytes, fileName, keys), fileName);
    if (!board) throw new SondeParsers.BoardError('Le fichier est reconnu, mais il ne contient aucune broche. Il est sans doute incomplet.');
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

  return { load, build, across, netKind, readValue, showValue, judge, readBOM, fingerprint, MODES, collator };
})();
