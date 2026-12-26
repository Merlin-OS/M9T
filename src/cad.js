/* Fichiers de conception et de fabrication qui contiennent tout ce qu'il faut pour un boardview :
 *   KiCad (.kicad_pcb), Eagle (.brd en XML) et IPC-D-356 (.ipc, .d356).
 * Même forme de sortie que parsers.js : mils, Y vers le haut, vu du dessus. */
var SondeCAD = (function () {
  'use strict';

  const MM = 1000 / 25.4;
  const rad = (a) => (a * Math.PI) / 180;
  const push = (map, key, values) => { if (!map.has(key)) map.set(key, []); map.get(key).push(...values); };

  function matches(head) {
    if (/^\s*\(kicad_pcb\b/.test(head)) return 'kicad';
    if (/<eagle\s+version=/.test(head)) return 'eagle';
    if (/^(P\s+(JOB|CODE|UNITS)|C\s|999|3[1-3]7)/m.test(head) && (/^P\s+UNITS\s+CUST/m.test(head) || /^3[12]7.{40,}A\d\dX[ +-]?\s*\d/m.test(head))) return 'ipc356';
    return '';
  }

  // Arc passant par trois points, en petits traits.
  function arc3(a, m, b) {
    const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
    if (Math.abs(d) < 1e-9) return [[...a, ...b]];
    const [sa, sm, sb] = [a, m, b].map((p) => p[0] * p[0] + p[1] * p[1]);
    const cx = (sa * (m[1] - b[1]) + sm * (b[1] - a[1]) + sb * (a[1] - m[1])) / d;
    const cy = (sa * (b[0] - m[0]) + sm * (a[0] - b[0]) + sb * (m[0] - a[0])) / d;
    const at = (p) => Math.atan2(p[1] - cy, p[0] - cx);
    const turn = (v) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const whole = turn(at(b) - at(a));
    const sweep = turn(at(m) - at(a)) <= whole ? whole : whole - 2 * Math.PI;
    return sweepSegs(cx, cy, a, b, sweep);
  }
  function sweepSegs(cx, cy, a, b, sweep) {
    const r = Math.hypot(a[0] - cx, a[1] - cy);
    const from = Math.atan2(a[1] - cy, a[0] - cx);
    const n = Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 18)));
    const out = [];
    let last = a;
    for (let i = 1; i <= n; i++) {
      const p = i === n ? b : [cx + r * Math.cos(from + (sweep * i) / n), cy + r * Math.sin(from + (sweep * i) / n)];
      out.push([...last, ...p]);
      last = p;
    }
    return out;
  }
  const circle = (cx, cy, r) => sweepSegs(cx, cy, [cx + r, cy], [cx + r, cy], 2 * Math.PI);
  const box = (x0, y0, x1, y1) => [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]];

  // ---------------------------------------------------------------- KiCad

  // Listes imbriquées : (pad "1" smd rect (at 1 2)) devient ['pad', '1', 'smd', 'rect', ['at', '1', '2']].
  function lists(text) {
    const stack = [[]];
    const re = /"((?:[^"\\]|\\[\s\S])*)"|([()])|[^\s()"]+/g;
    for (let m; (m = re.exec(text));) {
      const top = stack[stack.length - 1];
      if (m[2] === '(') { const l = []; top.push(l); stack.push(l); } else if (m[2] === ')') { if (stack.length > 1) stack.pop(); } else top.push(m[1] !== undefined ? m[1].replace(/\\([\s\S])/g, '$1') : m[0]);
    }
    return stack[0][0] || [];
  }
  const all = (l, key) => l.filter((v) => Array.isArray(v) && v[0] === key);
  const one = (l, key) => l.find((v) => Array.isArray(v) && v[0] === key);

  function kicad(text, { emptyRaw, note }) {
    const raw = emptyRaw('KiCad');
    raw.unit = MM;
    const root = lists(text);
    const nets = new Map(all(root, 'net').map((n) => [n[1], n[2] || '']));
    // Selon la version, une ligne est citée par son numéro, son nom, ou les deux.
    const netOf = (l) => { const n = one(l, 'net'); return !n ? '' : n.length > 2 ? n[2] : nets.has(n[1]) ? nets.get(n[1]) : n[1] || ''; };
    const xy = (l) => [Number(l[1]) * MM, -Number(l[2]) * MM];
    const layersOf = (l) => (one(l, 'layers') || one(l, 'layer') || []).slice(1);
    const has = (names, face) => names.some((n) => n === face + '.Cu' || n === '*.Cu' || n === 'F&B.Cu');
    const edges = (l, place) => {
      for (const s of l) {
        const m = Array.isArray(s) && /^(gr|fp)_(line|arc|rect|circle|poly|curve)$/.exec(s[0]);
        if (!m || !layersOf(s).includes('Edge.Cuts')) continue;
        const p = (key) => { const v = one(s, key); return v && place(xy(v)); };
        if (m[2] === 'line') raw.segs.push([...p('start'), ...p('end')]);
        else if (m[2] === 'arc' && p('mid')) raw.segs.push(...arc3(p('start'), p('mid'), p('end')));
        else if (m[2] === 'arc') {
          // Anciennes versions : centre, premier point, et angle vers la droite.
          const [c, a] = [p('start'), p('end')];
          const w = -rad(Number((one(s, 'angle') || [])[1]));
          const b = [c[0] + (a[0] - c[0]) * Math.cos(w) - (a[1] - c[1]) * Math.sin(w), c[1] + (a[0] - c[0]) * Math.sin(w) + (a[1] - c[1]) * Math.cos(w)];
          raw.segs.push(...sweepSegs(c[0], c[1], a, b, w));
        } else if (m[2] === 'rect') {
          const [a, b] = [xy(one(s, 'start')), xy(one(s, 'end'))];
          raw.segs.push(...box(...a, ...b).map((v) => [...place(v.slice(0, 2)), ...place(v.slice(2))]));
        } else if (m[2] === 'circle') { const [c, e] = [p('center'), p('end')]; raw.segs.push(...circle(c[0], c[1], Math.hypot(e[0] - c[0], e[1] - c[1]))); } else {
          const pts = all(one(s, 'pts') || [], 'xy').map((v) => place(xy(v)));
          if (m[2] === 'curve' && pts.length === 4) {
            const on = (t) => [0, 1].map((i) => (1 - t) ** 3 * pts[0][i] + 3 * (1 - t) ** 2 * t * pts[1][i] + 3 * (1 - t) * t * t * pts[2][i] + t ** 3 * pts[3][i]);
            for (let i = 0; i < 24; i++) raw.segs.push([...on(i / 24), ...on((i + 1) / 24)]);
          } else pts.forEach((v, i) => raw.segs.push([...v, ...pts[(i + 1) % pts.length]]));
        }
      }
    };
    edges(root, (p) => p);

    for (const f of all(root, 'footprint').concat(all(root, 'module'))) {
      const at = one(f, 'at') || ['at', '0', '0'];
      const [ox, oy] = xy(at);
      const a = rad(Number(at[3]) || 0);
      const place = ([x, y]) => [ox + x * Math.cos(a) - y * Math.sin(a), oy + x * Math.sin(a) + y * Math.cos(a)];
      const bottom = layersOf(f)[0] === 'B.Cu';
      const said = (key, old) => { const p = all(f, 'property').find((v) => v[1] === key) || all(f, 'fp_text').find((v) => v[1] === old); return p ? p[2] : ''; };
      const flags = (one(f, 'attr') || []).slice(1);
      const pads = all(f, 'pad');
      edges(f, place);
      const name = said('Reference', 'reference');
      // Trous de fixation, logos : rien d'électrique, rien à montrer.
      if (!pads.some((p) => has(layersOf(p), 'F') || has(layersOf(p), 'B'))) continue;
      const index = raw.parts.length;
      const part = { name, value: said('Value', 'value').replace(/^~$/, ''), pkg: (f[1] || '').split(':').pop(), side: bottom ? 'B' : 'T', mount: 'smd', rot: a, body: null };
      if (flags.includes('dnp')) part.off = true;
      // Le contour : le corps dessiné sur la couche de fabrication, sinon l'encombrement.
      for (const layer of ['.Fab', '.CrtYd']) {
        const pts = [];
        for (const s of f) {
          if (!Array.isArray(s) || !/^fp_(line|rect|poly|circle)$/.test(s[0]) || !layersOf(s).some((n) => n.endsWith(layer))) continue;
          if (s[0] === 'fp_circle') { const [c, e] = [xy(one(s, 'center')), xy(one(s, 'end'))]; const r = Math.hypot(e[0] - c[0], e[1] - c[1]); pts.push([c[0] - r, c[1] - r], [c[0] + r, c[1] + r]); } else for (const v of [one(s, 'start'), one(s, 'end'), ...all(one(s, 'pts') || [], 'xy')]) if (v) pts.push(xy(v));
        }
        const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        if (!(x1 - x0 > 4 && y1 - y0 > 4)) continue;
        part.body = box(x0, y0, x1, y1).flatMap((v) => [...place(v.slice(0, 2)), ...place(v.slice(2))]);
        break;
      }
      raw.parts.push(part);
      let through = false;
      for (const p of pads) {
        const on = layersOf(p);
        const [front, back] = [has(on, 'F'), has(on, 'B')];
        if (!front && !back) { note(raw, 'no-copper', name + ', ' + (p[1] || 'sans numéro')); continue; }
        if (p[2] === 'np_thru_hole') continue;
        const drill = p[2] === 'thru_hole';
        through = through || drill;
        const pos = one(p, 'at');
        const [x, y] = place(xy(pos));
        const [w, h] = (one(p, 'size') || ['', 0, 0]).slice(1, 3).map((v) => Number(v) * MM);
        const shift = one(one(p, 'drill') || [], 'offset');
        const turn = rad(Number(pos[3]) || 0);
        const [sx, sy] = shift ? xy(shift) : [0, 0];
        raw.pins.push({
          part: index, num: p[1] || '', name: (one(p, 'pinfunction') || [])[1] || '', net: netOf(p), side: drill ? 'O' : front && back ? 'O' : front ? 'T' : 'B', x, y, drill: (drill && Number((one(p, 'drill') || [])[1]) * MM) || 0, r: Math.min(w, h) / 2,
          pad: { w, h, rot: turn, round: /^(circle|oval)$/.test(p[3]), dx: sx * Math.cos(turn) - sy * Math.sin(turn), dy: sx * Math.sin(turn) + sy * Math.cos(turn) },
        });
      }
      if (through) { part.mount = 'th'; part.side = pads.every((p) => p[2] !== 'smd') ? 'O' : part.side; }
    }

    const face = (n) => (n === 'F.Cu' ? 1 : n === 'B.Cu' ? 2 : 0);
    for (const s of all(root, 'segment').concat(all(root, 'arc'))) {
      const width = Number((one(s, 'width') || [])[1]) * MM;
      const [a, b, m] = ['start', 'end', 'mid'].map((k) => one(s, k) && xy(one(s, k)));
      for (const v of m ? arc3(a, m, b) : [[...a, ...b]]) push(raw.traces, netOf(s), [...v, face(layersOf(s)[0]), width]);
    }
    for (const v of all(root, 'via')) {
      const on = layersOf(v);
      push(raw.vias, netOf(v), [...xy(one(v, 'at')), (on.length ? face(on[0]) | face(on[1]) : 3)]);
    }
    raw.layered = raw.traces.size > 0;
    if (all(root, 'zone').length) note(raw, 'zones', all(root, 'zone').length + ' zones');
    if (!raw.traces.size) note(raw, 'tracks-none');
    return raw;
  }

  // ---------------------------------------------------------------- Eagle

  const plain = (s) => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e.toLowerCase()] || String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1))));

  // Les balises, dans l'ordre : fn(nom, attributs, 'open' | 'close').
  function tags(text, fn) {
    const re = /<!--[\s\S]*?-->|<(\/?)([a-z_]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/gi;
    for (let m; (m = re.exec(text));) {
      if (!m[2]) continue;
      if (m[1]) { fn(m[2], {}, 'close'); continue; }
      const at = {};
      for (const a of m[3].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) at[a[1]] = plain(a[2] !== undefined ? a[2] : a[3]);
      fn(m[2], at, 'open');
      if (m[4]) fn(m[2], {}, 'close');
    }
  }

  function eagle(text, { BoardError, emptyRaw, note }) {
    if (!/<board[\s>]/.test(text)) throw new BoardError('Ce fichier Eagle est un schéma ou une bibliothèque, pas une carte.');
    const raw = emptyRaw('Eagle');
    raw.unit = MM;
    const mil = (v) => Number(v) * MM;
    const packs = new Map();
    const items = [];
    const links = new Map();
    const wires = [];
    let library = '';
    let pack = null;
    let signal = null;
    let where = '';
    // Un trait, courbé ou non. curve : angle parcouru, positif vers la gauche.
    const line = (w) => {
      const [a, b] = [[mil(w.x1), mil(w.y1)], [mil(w.x2), mil(w.y2)]];
      const c = rad(Number(w.curve) || 0);
      if (!c) return [[...a, ...b]];
      const k = 1 / (2 * Math.tan(c / 2));
      return sweepSegs((a[0] + b[0]) / 2 - (b[1] - a[1]) * k, (a[1] + b[1]) / 2 + (b[0] - a[0]) * k, a, b, c);
    };
    const turnOf = (s) => { const m = /^(S?)(M?)R(-?[\d.]+)$/.exec(s || 'R0') || ['', '', '', 0]; return { flip: m[2] ? -1 : 1, a: rad(Number(m[3])) }; };
    tags(text, (tag, at, how) => {
      const end = how === 'close';
      if (tag === 'plain' || tag === 'libraries' || tag === 'elements' || tag === 'signals') where = end ? '' : tag;
      else if (tag === 'library' && where === 'libraries' && !end) library = [at.name, at.urn || ''].join('|');
      else if (tag === 'package' && where === 'libraries') {
        pack = end ? null : { pads: [], lines: [] };
        if (pack) { packs.set(library + '|' + at.name, pack); packs.set(library.split('|')[0] + '||' + at.name, pack); }
      } else if (end) { if (tag === 'signal') signal = null; } else if (pack) {
        if (tag === 'pad') {
          const drill = mil(at.drill);
          // Sans diamètre écrit, Eagle calcule l'anneau : un quart du trou, entre 10 et 20 mils.
          const d = at.diameter && +at.diameter ? mil(at.diameter) : drill + 2 * Math.min(20, Math.max(10, drill * 0.25));
          const long = at.shape === 'long' || at.shape === 'offset';
          pack.pads.push({ num: at.name, x: mil(at.x), y: mil(at.y), w: long ? d * 2 : d, h: d, round: at.shape !== 'square', a: turnOf(at.rot).a, th: true, drill });
        } else if (tag === 'smd') pack.pads.push({ num: at.name, x: mil(at.x), y: mil(at.y), w: mil(at.dx), h: mil(at.dy), round: +at.roundness === 100, a: turnOf(at.rot).a, back: at.layer === '16' });
        else if (tag === 'wire' && (at.layer === '51' || at.layer === '21')) pack.lines.push([at.layer, line(at)]);
        else if (tag === 'wire' && at.layer === '20') pack.lines.push([at.layer, line(at)]);
      } else if (where === 'plain' && tag === 'wire' && at.layer === '20') raw.segs.push(...line(at));
      else if (where === 'plain' && tag === 'circle' && at.layer === '20') raw.segs.push(...circle(mil(at.x), mil(at.y), mil(at.radius)));
      else if (where === 'elements' && tag === 'element') items.push(at);
      else if (tag === 'signal') signal = at.name;
      else if (signal !== null && tag === 'contactref') links.set(at.element + '\n' + at.pad, signal);
      else if (signal !== null && tag === 'wire') wires.push([signal, at]);
      else if (signal !== null && tag === 'via') push(raw.vias, signal, [mil(at.x), mil(at.y), at.extent === '1-16' || !at.extent ? 3 : (/^1-/.test(at.extent) ? 1 : 0) | (/-16$/.test(at.extent) ? 2 : 0)]);
    });

    for (const e of items) {
      const p = packs.get([e.library, e.library_urn || '', e.package].join('|')) || packs.get(e.library + '||' + e.package);
      if (!p) { note(raw, 'shape-unknown', e.name); continue; }
      const { flip, a } = turnOf(e.rot);
      // Eagle tourne la pièce, puis la retourne de gauche à droite si elle est dessous.
      const place = (x, y) => [mil(e.x) + flip * (x * Math.cos(a) - y * Math.sin(a)), mil(e.y) + x * Math.sin(a) + y * Math.cos(a)];
      const move = (s) => [...place(s[0], s[1]), ...place(s[2], s[3])];
      for (const [layer, segs] of p.lines) if (layer === '20') raw.segs.push(...segs.map(move));
      if (!p.pads.length) continue;
      const th = p.pads.every((q) => q.th);
      const drawn = ['51', '21'].map((l) => p.lines.filter((x) => x[0] === l).flatMap((x) => x[1])).find((l) => l.length > 2) || [];
      const [xs, ys] = [drawn.flatMap((s) => [s[0], s[2]]), drawn.flatMap((s) => [s[1], s[3]])];
      const frame = drawn.length ? box(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)).flatMap(move) : null;
      const index = raw.parts.length;
      raw.parts.push({ name: e.name, value: e.value || '', pkg: e.package, side: th ? 'O' : flip < 0 ? 'B' : 'T', mount: p.pads.some((q) => q.th) ? 'th' : 'smd', rot: a, body: frame });
      for (const q of p.pads) {
        const [x, y] = place(q.x, q.y);
        const under = (flip < 0) !== !!q.back;
        raw.pins.push({ part: index, num: q.num, net: links.get(e.name + '\n' + q.num) || '', side: q.th ? 'O' : under ? 'B' : 'T', x, y, drill: q.drill || 0, r: Math.min(q.w, q.h) / 2, pad: { w: q.w, h: q.h, rot: flip * (a + q.a), round: q.round, dx: 0, dy: 0 } });
      }
    }
    for (const [name, w] of wires) {
      const layer = Number(w.layer);
      if (layer < 1 || layer > 16) continue; // 19, « unrouted » : une liaison pas encore tracée
      for (const s of line(w)) push(raw.traces, name, [...s, layer === 1 ? 1 : layer === 16 ? 2 : 0, mil(w.width)]);
    }
    raw.layered = raw.traces.size > 0;
    if (!raw.traces.size) note(raw, 'tracks-none');
    return raw;
  }

  // ----------------------------------------------------------- IPC-D-356

  // Fichier de test électrique : une ligne de 80 colonnes par point.
  function ipc356(text, { emptyRaw, note }) {
    const raw = emptyRaw('IPC-D-356');
    let k = 0.1; // dix-millièmes de pouce
    const alias = new Map();
    const index = new Map();
    const seen = new Map();
    for (const line of text.split(/\r\n|\n|\r/)) {
      let m;
      if ((m = /^P\s+UNITS\s+(?:CUST\s*)?(\S+)/.exec(line))) { k = m[1] === '1' || /^(SI|MM)$/i.test(m[1]) ? 0.001 * MM : 0.1; continue; }
      if ((m = /^P\s+NNAME(\d+)\s+(\S.*?)\s*$/.exec(line))) { alias.set('NNAME' + m[1], m[2]); continue; }
      if (!/^3[1-3]7/.test(line)) continue;
      const net = line.slice(3, 17).trim();
      const ref = line.slice(20, 26).trim();
      const num = line.slice(27, 31).trim();
      m = /A(\d\d)X([ +-]?)\s*(\d+)Y([ +-]?)\s*(\d+)(?:X\s*(\d+))?(?:Y\s*(\d+))?(?:R\s*(\d+))?/.exec(line.slice(31));
      if (!m) { note(raw, 'pin-coord', [ref, num].filter(Boolean).join(', broche ')); continue; }
      const [x, y] = [(m[2] === '-' ? -k : k) * m[3], (m[4] === '-' ? -k : k) * m[5]];
      const side = m[1] === '00' ? 'O' : m[1] === '01' ? 'T' : 'B';
      // KiCad nomme les broches libres « unconnected-(J1-PadA8) », coupé ici à ses 14 dernières lettres.
      const free = /^([A-Z]{2,})-\(/i.exec(net);
      const cut = free && 'UNCONNECTED'.endsWith(free[1].toUpperCase()) && net.toUpperCase().endsWith('-PAD' + num.toUpperCase() + ')');
      const name = cut || /^N\/C$/i.test(net) ? '' : alias.get(net) || net;
      if (!ref || ref === 'VIA') { push(raw.vias, name, [x, y, side === 'O' ? 3 : side === 'T' ? 1 : 2]); continue; }
      const id = [ref, num, Math.round(x), Math.round(y)].join('\n');
      if (seen.has(id)) { if (seen.get(id).side !== side) seen.get(id).side = 'O'; continue; }
      const [w, h] = [(m[6] || 0) * k, (m[7] || m[6] || 0) * k];
      if (!index.has(ref)) { index.set(ref, raw.parts.length); raw.parts.push({ name: ref, side, mount: 'smd' }); }
      const pin = { part: index.get(ref), num, net: name, side, x, y, r: Math.min(w, h) / 2 };
      if (w > 0) pin.pad = { w, h, rot: rad(Number(m[8]) || 0), round: line.startsWith('317') && w === h, dx: 0, dy: 0 };
      seen.set(id, pin);
      raw.pins.push(pin);
    }
    raw.parts.forEach((part, i) => {
      const pins = raw.pins.filter((p) => p.part === i);
      if (pins.every((p) => p.side === 'O')) { part.mount = 'th'; part.side = 'O'; } else part.side = pins.find((p) => p.side !== 'O').side;
    });
    note(raw, 'tracks-none');
    return raw;
  }

  return { matches, read: { kicad, eagle, ipc356 } };
})();
