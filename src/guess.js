/* Boardview d'un format que Sonde ne connaît pas, mais écrit en texte : un tableau de broches.
 *
 * Chaque colonne est reconnue par son titre s'il y en a un, sinon par ce qu'elle contient. Puis
 * la physique tranche : les broches d'un même composant sont proches, deux broches ne sont pas au
 * même endroit, et l'écart des broches d'une puce est une cote normalisée. Un tableau qui ne
 * passe pas ces contrôles est refusé : mieux vaut ne rien ouvrir que montrer une carte fausse. */
var SondeGuess = (function () {
  'use strict';

  const REF = /^[A-Z]{1,5}_?\d{1,5}[A-Z]?(_[A-Z0-9]{1,6})?$/i;
  // « U1.3 », « R5-2 », et chez Apple « C77A0.1 ».
  const JOINED = /^([A-Z]{1,5}_?\d[A-Z0-9_]{0,9})[.:-]([A-Z]{0,3}\d{1,4}|[A-Z]\w{0,5})$/i;
  const number = (s) => (/^[-+]?(\d+[.,]?\d*|[.,]\d+)(e[-+]?\d+)?(mm|mil|in|")?$/i.test(s) ? parseFloat(s.replace(',', '.')) : NaN);
  const TITLES = {
    ref: /^(ref(_?des|erence)?(_?designator)?|designator|comp(onent)?(_?(name|ref))?|part(_?(name|ref|reference))?|device_?name|location)$/,
    pin: /^(pin(_?(no|nr|num|number|id|name))?|pad(_?(no|num|number|name))?|contact)$/,
    x: /^((pin|pad|loc|location|pos|center|test_?point|tp|coord|abs)?_?x(_?(coord(inate)?|pos(ition)?|loc(ation)?|center|mm|mils?|in(ch)?))?)$/,
    y: /^((pin|pad|loc|location|pos|center|test_?point|tp|coord|abs)?_?y(_?(coord(inate)?|pos(ition)?|loc(ation)?|center|mm|mils?|in(ch)?))?)$/,
    net: /^(net(_?name)?|signal(_?name)?|node(_?name)?|netname_?\d?)$/,
    side: /^(side|layer|face|(sym_?)?mirror(ed)?|mount_?side|tb|placement_?side|access)$/,
    value: /^(value|val|comp_?value|part_?value|comment)$/,
    pkg: /^(package|pkg|footprint|sym_?name|pattern|geometry|case|shape|decal)$/,
  };
  const TOP = /^(T|TOP|TOP_?(SIDE|LAYER)|FRONT|F|COMPONENT_?SIDE|CS|NO|N|A|PRIMARY|F\.CU)$/i;
  const BOTTOM = /^(B|BOT|BOTTOM|BOTTOM_?(SIDE|LAYER)|BACK|SOLDER_?SIDE|SS|YES|Y|M|SECONDARY|B\.CU)$/i;
  const BOTH = /^(TH|THRU|THROUGH|BOTH|ALL|O|TB|ANY)$/i;

  const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const title = (s) => s.trim().toLowerCase().replace(/[\s.#()-]+/g, '_').replace(/^_+|_+$/g, '');

  function split(line, by) {
    if (by === ' ') return line.trim().split(/\s+/);
    if (!line.includes('"')) return line.split(by).map((s) => s.trim());
    const out = [];
    for (const m of line.matchAll(new RegExp('(?:^|\\' + by + ')\\s*(?:"((?:[^"]|"")*)"\\s*|([^\\' + by + ']*))', 'g'))) out.push((m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]).trim());
    return out;
  }

  // Les lignes de même forme vont ensemble : même nombre de colonnes, et même mot de tête s'il se répète.
  function tables(lines) {
    let best = null;
    for (const by of ['!', '\t', ';', '|', ',', ' ']) {
      const rows = lines.map((l) => split(l, by));
      const wide = rows.filter((r) => r.length >= 4 && r.some((v) => !Number.isNaN(number(v)))).length;
      if (!best || wide > best.wide * 1.02) best = { by, rows, wide };
    }
    // Un mot de tête (« S », « PIN: ») ouvre presque toutes les lignes, et change peu souvent.
    // Une colonne de noms de lignes, elle, revient sans cesse à GND.
    const heads = new Map();
    let runs = 0;
    let last = '';
    for (const r of best.rows) {
      if (/^[A-Za-z_$*:]+$/.test(r[0])) heads.set(r[0], (heads.get(r[0]) || 0) + 1);
      if (r[0] !== last) runs++;
      last = r[0];
    }
    const often = [...heads.values()].filter((n) => n >= 8);
    if (often.reduce((a, b) => a + b, 0) < best.wide * 0.8 || (often.length > 1 && runs > best.rows.length * 0.5)) heads.clear();
    const groups = new Map();
    let named = null;
    for (const r of best.rows) {
      const names = r.map(title);
      const known = names.filter((n) => Object.values(TITLES).some((t) => t.test(n))).length;
      // Une ligne de titres : au moins deux titres connus, et aucun nombre.
      if (known >= 2 && r.every((v) => Number.isNaN(number(v)))) { named = { names, id: groups.size + ':' + names.join() }; continue; }
      if (r.length < 3) continue;
      const tag = (heads.get(r[0]) || 0) >= 8 && !REF.test(r[0]) ? r[0] : '';
      const titled = named && (named.names.length === r.length || (named.names.length > r.length && r.length >= 4)) ? named : null;
      const key = (titled ? titled.id : '') + '/' + (titled ? named.names.length : r.length) + '/' + tag;
      if (!groups.has(key)) groups.set(key, { names: titled && titled.names, rows: [] });
      groups.get(key).rows.push(r);
    }
    return [...groups.values()].filter((g) => g.rows.length >= 6);
  }

  // Ce que contient chaque colonne d'un tableau.
  function columns(g) {
    const n = g.rows.reduce((m, r) => Math.max(m, r.length), 0);
    return Array.from({ length: n }, (_, i) => {
      const values = g.rows.map((r) => r[i] || '');
      const full = values.filter(Boolean);
      const nums = full.map(number);
      const share = (test) => (full.length ? full.filter(test).length / full.length : 0);
      return {
        i, values, name: (g.names && g.names[i]) || '', filled: full.length / values.length,
        numeric: nums.filter((v) => !Number.isNaN(v)).length / (full.length || 1), distinct: new Set(full).size,
        ref: share((v) => REF.test(v)), joined: share((v) => JOINED.test(v)), side: share((v) => TOP.test(v) || BOTTOM.test(v) || BOTH.test(v)),
        ground: share((v) => /^\/?[ADP]?(GND|VSS)/i.test(v)),
        steps: nums.slice(1).filter((v, k) => v - nums[k] === 1).length / (nums.length || 1),
      };
    });
  }

  // Largeur médiane des composants, rapportée à celle de la carte : petite si x et y sont les bons.
  function spread(names, xs, ys) {
    const by = new Map();
    names.forEach((n, k) => { if (!by.has(n)) by.set(n, []); by.get(n).push(k); });
    const size = (list, of) => { let [a, b] = [Infinity, -Infinity]; for (const k of list) { a = Math.min(a, of[k]); b = Math.max(b, of[k]); } return b - a; };
    const every = names.map((_, k) => k);
    const [w, h] = [size(every, xs), size(every, ys)];
    const some = [...by.values()].filter((l) => l.length > 1);
    if (some.length < 2 || !(w > 0 && h > 0)) return 1;
    return median(some.map((l) => Math.hypot(size(l, xs) / w, size(l, ys) / h) / Math.SQRT2));
  }

  // Le tableau des broches, ou null.
  function pinTable(g) {
    const cols = columns(g);
    const titled = (role) => cols.find((c) => TITLES[role].test(c.name));
    const joined = cols.find((c) => c.joined > 0.95);
    const repeats = (c) => c.distinct < c.values.length * 0.8;
    const ref = (titled('ref') && titled('ref').ref > 0.5 && repeats(titled('ref')) ? titled('ref') : null) || cols.filter((c) => c.ref > 0.8 && repeats(c) && c.numeric < 0.1).sort((a, b) => b.ref - a.ref || b.distinct - a.distinct)[0] || joined;
    if (!ref) return null;
    const names = ref.values.map((v) => { const m = ref === joined && JOINED.exec(v); return m ? m[1] : v; });
    const starts = (c) => {
      // Une colonne qui recommence à 1 pour chaque composant compte ses broches.
      const first = new Map();
      names.forEach((n, k) => { if (!first.has(n)) first.set(n, c.values[k]); });
      return [...first.values()].filter((v) => /^(1|A1|0?1)$/.test(v)).length / first.size;
    };
    let pin = ref === joined ? null : titled('pin') || cols.find((c) => c !== ref && c.filled > 0.9 && starts(c) > 0.6);
    const nums = cols.filter((c) => c !== ref && c !== pin && c.numeric > 0.97 && c.filled > 0.97 && c.distinct > Math.min(10, c.values.length / 4) && c.steps < 0.9);
    const values = new Map(nums.map((c) => [c, c.values.map(number)]));
    let at = null;
    const test = (x, y) => {
      const [xs, ys] = [values.get(x), values.get(y)];
      const wide = spread(names, xs, ys);
      const alone = new Set(xs.map((v, k) => v + ',' + ys[k])).size / xs.length;
      return wide < 0.15 && alone > 0.85 ? { x, y, xs, ys, wide } : null;
    };
    const [tx, ty] = [titled('x'), titled('y')];
    if (values.has(tx) && values.has(ty)) at = test(tx, ty);
    if (!at) for (let i = 0; i + 1 < nums.length && !at; i++) if (nums[i + 1].i - nums[i].i <= 2) at = test(nums[i], nums[i + 1]);
    if (!at) return null;
    const used = [ref, pin, at.x, at.y];
    const text = cols.filter((c) => !used.includes(c) && c.numeric < 0.6 && c.distinct > 1);
    const side = (titled('side') && titled('side').side > 0.8 ? titled('side') : null) || text.find((c) => c.side > 0.95 && c.distinct <= 3);
    const net = titled('net') || text.filter((c) => c !== side && !(c.ref > 0.95 && !c.ground)).sort((a, b) => (b.ground > 0) - (a.ground > 0) || b.distinct - a.distinct)[0];
    if (!pin && ref !== joined) pin = cols.find((c) => ![...used, side, net].includes(c) && c.filled > 0.9 && c.distinct > 1 && c.values.every((v) => /^[A-Z]{0,3}\d{0,4}$/i.test(v)));
    return { g, names, at, side, net, pin, joined: ref === joined ? ref : null, ref };
  }

  // Unité : celle qui donne aux puces des pas normalisés et aux petites pièces une taille réelle.
  // whole : unités si fines qu'on les écrit sans virgule. rare : peu employées.
  const UNITS = [
    { name: 'mil', k: 1 }, { name: 'mm', k: 1000 / 25.4, whole: false }, { name: 'pouce', k: 1000, whole: false }, { name: 'dixième de mil', k: 0.1, whole: true },
    { name: 'micron', k: 1 / 25.4, whole: true }, { name: 'centième de mil', k: 0.01, whole: true, rare: true }, { name: 'centième de mm', k: 10 / 25.4, whole: true, rare: true },
    { name: 'dix-millième de mm', k: 0.1 / 25.4, whole: true, rare: true }, { name: 'nanomètre', k: 0.001 / 25.4, whole: true },
  ];
  const PITCHES = [[0.4, 1], [0.5, 1], [0.65, 1], [0.8, 1], [1.27, 1], [2.54, 1], [0.35, 0.5], [1, 0.5], [0.3, 0.4], [0.6, 0.4], [0.75, 0.4], [0.95, 0.4], [1.25, 0.4], [1.5, 0.4], [2, 0.4]];
  function unitOf(t, text, forced) {
    if (forced) return { ...UNITS.find((u) => u.name === forced), sure: true };
    const by = new Map();
    t.names.forEach((n, k) => { if (!by.has(n)) by.set(n, []); by.get(n).push([t.at.xs[k], t.at.ys[k]]); });
    const two = [];
    const chips = [];
    for (const [name, pts] of by) {
      if (pts.length === 2 && /^P?[RC]\d/i.test(name)) two.push(Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]));
      if (pts.length >= 8 && pts.length < 400) chips.push(median(pts.map((p) => Math.min(...pts.filter((q) => q !== p).map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))))));
    }
    const all = t.at.xs.concat(t.at.ys);
    const whole = all.every(Number.isInteger);
    const low = [...two].sort((a, b) => a - b)[Math.floor(two.length * 0.1)];
    const [minX, maxX] = t.at.xs.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
    const fits = (u) => {
      const { k } = u;
      // Les plus petites pièces d'une carte vont du 01005 au 0805, et une carte tient dans un mètre.
      if (u.whole === !whole || (maxX - minX) * k > 40000 || (maxX - minX) * k < 300) return 0;
      const small = two.length ? two.filter((d) => d * k > 11 && d * k < 260).length / two.length : 0.5;
      const size = !two.length ? 0.5 : low * k > 13 && low * k < 70 ? 1 : 0;
      const exact = chips.reduce((s, d) => s + Math.max(0, ...PITCHES.map(([p, w]) => (Math.abs((d * k) / 39.37 - p) < p * 0.02 ? w : 0))), 0) / (chips.length || 1);
      return small + size + exact * 1.5 - (u.rare ? 0.3 : 0);
    };
    const written = /units?\s*[:=!,;\s]\s*"?(mm|millimet(?:er|re)s?|mils?|thou|inch(?:es)?|micron)/i.exec(text.slice(0, 20000));
    const list = UNITS.map((u) => ({ ...u, score: fits(u) }));
    if (written) {
      const w = written[1].toLowerCase();
      const hit = list.find((u) => u.name === (/^m(m|illim)/.test(w) ? 'mm' : /^inch/.test(w) ? 'pouce' : w === 'micron' ? 'micron' : 'mil'));
      if (hit.score >= 1) return { ...hit, sure: true };
    }
    list.sort((a, b) => b.score - a.score);
    return list[0].score >= 1 ? { ...list[0], sure: list[0].score - list[1].score > 0.3 } : null;
  }

  function read(text, { emptyRaw, note, unit: forced }) {
    const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim());
    if (lines.length < 8 || lines.length > 3e6) return null;
    const groups = tables(lines);
    const found = groups.map(pinTable).filter(Boolean).sort((a, b) => b.names.length - a.names.length);
    if (!found.length) return null;
    const t = found[0];
    const unit = unitOf(t, text, forced);
    const parts = new Map();
    if (!unit || t.names.length < 8 || new Set(t.names).size < 3) return null;
    const raw = emptyRaw('Texte');
    raw.unit = unit.k;
    raw.guessed = unit.name;
    const sideOf = (v) => (BOTTOM.test(v) ? 'B' : BOTH.test(v) ? 'O' : 'T');

    // Les autres tableaux complètent : face, valeur et boîtier, une ligne par composant.
    const extra = new Map();
    for (const g of groups) {
      if (g === t.g) continue;
      const cols = columns(g);
      const ref = cols.find((c) => c.ref > 0.8 && c.distinct > c.values.length * 0.9);
      if (!ref) continue;
      const pick = (role) => cols.find((c) => c !== ref && TITLES[role].test(c.name));
      const side = pick('side') || cols.find((c) => c !== ref && c.side > 0.95 && c.distinct > 1 && c.distinct <= 3);
      const [value, pkg] = [pick('value'), pick('pkg')];
      ref.values.forEach((name, k) => {
        const e = extra.get(name) || {};
        if (side) e.side = side.values[k];
        if (value) e.value = value.values[k];
        if (pkg) e.pkg = pkg.values[k];
        extra.set(name, e);
      });
    }
    const own = columns(t.g);
    const [value, pkg] = ['value', 'pkg'].map((role) => own.find((c) => TITLES[role].test(c.name)));
    let sided = false;
    t.names.forEach((name, k) => {
      const e = extra.get(name) || {};
      const said = t.side ? t.side.values[k] : e.side;
      sided = sided || !!said;
      if (!parts.has(name)) {
        parts.set(name, raw.parts.length);
        raw.parts.push({ name, side: said ? sideOf(said) : 'T', mount: 'smd', value: (value && value.values[k]) || e.value || '', pkg: (pkg && pkg.values[k]) || e.pkg || '' });
      }
      const both = t.joined && JOINED.exec(t.joined.values[k]);
      const num = both ? both[2] : t.joined ? '' : t.pin ? t.pin.values[k] : '';
      raw.pins.push({ part: parts.get(name), num, net: t.net ? t.net.values[k] : '', side: said ? sideOf(said) : 'T', x: t.at.xs[k] * unit.k, y: t.at.ys[k] * unit.k });
    });
    const col = (c) => (c ? 'colonne ' + (c.i + 1) + (c.name ? ' (' + c.name + ')' : '') : 'absente');
    for (const what of ['composant : ' + col(t.ref), 'broche : ' + (t.joined ? 'collée au composant' : col(t.pin)), 'x : ' + col(t.at.x), 'y : ' + col(t.at.y), 'ligne : ' + col(t.net), 'face : ' + (t.side ? col(t.side) : sided ? 'dans la liste des composants' : 'absente'), 'unité : ' + unit.name + (unit.sure ? '' : ', à confirmer')]) note(raw, 'guessed', what);
    if (!sided) note(raw, 'guess-side');
    if (!t.net) note(raw, 'guess-net');
    note(raw, 'tracks-none');
    return raw;
  }

  return { read, UNITS };
})();
