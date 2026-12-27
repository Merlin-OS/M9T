/* Schéma PDF : lit les textes de chaque page et les rattache aux composants de la carte.
 *
 * Un boardview donne la place des broches, pas la forme des pièces. Le schéma, lui, écrit à
 * côté de chaque repère la valeur, le boîtier et « NOSTUFF » quand la pièce n'est pas montée.
 * Un texte à égale distance de deux repères n'est donné à aucun des deux. */
var SondePlan = (function () {
  'use strict';

  const { inflate, BoardError } = SondeParsers;
  const latin = (bytes) => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return s;
  };

  // ------------------------------------------------------------- objets PDF

  const PLAIN = { wide: false, map: null, width: () => 600, unit: 0.001, tall: 1, face: 'sans' };
  // Nom d'un signe dans une police (« seven », « uni00B5 ») en caractère.
  const SIGNS = {
    space: ' ', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
    period: '.', comma: ',', slash: '/', underscore: '_', hyphen: '-', minus: '-', plus: '+', percent: '%', asterisk: '*', at: '@', colon: ':',
    semicolon: ';', parenleft: '(', parenright: ')', bracketleft: '[', bracketright: ']', less: '<', greater: '>', equal: '=', numbersign: '#',
    ampersand: '&', asciitilde: '~', plusminus: '±', mu: 'µ', mu1: 'µ', Omega: 'Ω', Ohm: 'Ω', exclam: '!', question: '?', quotesingle: "'", quotedbl: '"', bar: '|', backslash: '\\', dollar: '$',
  };
  const signOf = (n) => (n.length === 1 ? n : SIGNS[n] || (/^uni[0-9A-F]{4}$/i.test(n) ? String.fromCharCode(parseInt(n.slice(3), 16)) : ''));

  // Lit une valeur : { name }, { ref }, tableau, Map, nombre, texte { s } ou mot { op }.
  const SPACE = /[\0\t\n\f\r ]/;
  const ENDS = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%', '\0', '\t', '\n', '\f', '\r', ' ']);
  function reader(text, at) {
    let i = at || 0;
    const ESC = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
    function skip() {
      for (;;) {
        while (i < text.length && SPACE.test(text[i])) i++;
        if (text[i] !== '%') return;
        while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
      }
    }
    function word() {
      const from = i;
      while (i < text.length && !ENDS.has(text[i])) i++;
      return text.slice(from, i);
    }
    function string() {
      let out = '';
      let deep = 1;
      i++;
      while (i < text.length) {
        const c = text[i++];
        if (c === '\\') {
          const e = text[i++];
          if (e >= '0' && e <= '7') {
            let n = e;
            while (n.length < 3 && text[i] >= '0' && text[i] <= '7') n += text[i++];
            out += String.fromCharCode(parseInt(n, 8) & 255);
          } else if (e === '\r') { if (text[i] === '\n') i++; } else if (e !== '\n') out += ESC[e] || e;
          continue;
        }
        if (c === '(') deep++;
        if (c === ')' && !--deep) break;
        out += c;
      }
      return { s: out };
    }
    function next() {
      skip();
      const c = text[i];
      if (c === undefined) return null;
      if (c === '(') return string();
      if (c === '/') {
        i++;
        return { name: word().replace(/#([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))) };
      }
      if (c === '[') {
        i++;
        const out = [];
        for (;;) {
          const v = next();
          if (v === null || v.op === ']') return out;
          if (v.op === 'R') out.push({ ref: out.splice(-2)[0] });
          else out.push(v);
        }
      }
      if (c === '<' && text[i + 1] === '<') {
        i += 2;
        const all = [];
        for (;;) {
          const v = next();
          if (v === null || v.op === '>>') break;
          if (v.op === 'R') all.push({ ref: all.splice(-2)[0] });
          else all.push(v);
        }
        const out = new Map();
        for (let k = 0; k + 1 < all.length; k += 2) if (all[k].name !== undefined) out.set(all[k].name, all[k + 1]);
        return out;
      }
      if (c === '<') {
        const end = text.indexOf('>', i);
        let hex = text.slice(i + 1, end < 0 ? text.length : end).replace(/[^0-9a-f]/gi, '');
        i = end < 0 ? text.length : end + 1;
        if (hex.length % 2) hex += '0';
        return { s: hex.replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))) };
      }
      if (c === '>' && text[i + 1] === '>') { i += 2; return { op: '>>' }; }
      if (ENDS.has(c)) { i++; return { op: c }; }
      const w = word();
      const n = +w;
      return w !== '' && !Number.isNaN(n) ? n : { op: w };
    }
    return { next, at: () => i, move: (n) => { i = n; } };
  }

  function open(bytes) {
    const text = latin(bytes);
    if (!text.slice(0, 1024).includes('%PDF')) throw new BoardError('Ce fichier n’est pas un PDF.');
    const objects = new Map();
    const get = (v) => {
      for (let n = 0; v && v.ref !== undefined && n < 9; n++) v = objects.get(v.ref);
      return v;
    };
    // Tous les objets, dans l'ordre du fichier : une version plus récente remplace l'ancienne.
    const start = /(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj\b/g;
    let trailer = null;
    for (let m; (m = start.exec(text));) {
      const r = reader(text, start.lastIndex);
      const value = r.next();
      let end = r.at();
      if (value instanceof Map) {
        const tail = /^[\0\t\n\f\r ]*stream(\r\n|\n|\r)/.exec(text.slice(end, end + 40));
        if (tail) {
          const from = end + tail[0].length;
          let size = value.get('Length');
          if (size && size.ref !== undefined) size = objects.get(size.ref);
          if (typeof size !== 'number' || !/^[\0\t\n\f\r ]*endstream/.test(text.slice(from + size, from + size + 20))) size = text.indexOf('endstream', from) - from;
          if (size < 0) size = text.length - from;
          value.data = [from, size, +m[1], +m[2]];
          end = from + size;
        }
        if (value.has('Encrypt')) trailer = value;
      }
      objects.set(+m[1], value);
      start.lastIndex = Math.max(start.lastIndex, end);
    }
    for (const m of text.matchAll(/trailer[\0\t\n\f\r ]*<</g)) {
      const value = reader(text, m.index + 7).next();
      if (value.has('Encrypt')) trailer = value;
    }
    const decrypt = trailer && lock(get(trailer.get('Encrypt')), get(trailer.get('ID')));

    // Chiffré mais sans mot de passe : lu comme dans n'importe quel lecteur, si ses droits
    // autorisent la copie du texte.
    function lock(rules, ids) {
      const raw = (v) => Uint8Array.from((v && v.s) || '', (c) => c.charCodeAt(0));
      const of = (name) => get(rules.get(name));
      const V = of('V');
      const way = V >= 4 ? (get((get((of('CF') || new Map()).get((of('StmF') || {}).name)) || new Map()).get('CFM')) || {}).name : 'V2';
      if ((of('Filter') || {}).name !== 'Standard' || !(V >= 1 && V <= 4) || !/^(V2|AESV2)$/.test(way)) throw new BoardError('Ce PDF est protégé d’une façon que M9T ne sait pas lire.');
      const P = of('P') | 0;
      const key = SondeCrypt.pdfKey({ R: of('R'), V, O: raw(of('O')), U: raw(of('U')), P, id: raw(get((ids || [])[0])), length: of('Length') || (V === 4 ? 128 : 40), metadata: (of('EncryptMetadata') || {}).op !== 'false' });
      if (!key) throw new BoardError('Ce PDF demande un mot de passe : M9T ne peut pas le lire.');
      if (!(P & 16)) throw new BoardError('Les droits de ce PDF interdisent de copier son texte : M9T ne le lit pas.');
      return (data, id, gen) => {
        const own = SondeCrypt.md5(Uint8Array.from([...key, id & 255, (id >> 8) & 255, (id >> 16) & 255, gen & 255, (gen >> 8) & 255, ...(way === 'AESV2' ? [115, 65, 108, 84] : [])])).subarray(0, Math.min(16, key.length + 5));
        return way === 'AESV2' ? SondeCrypt.aesDecrypt(own, data) : SondeCrypt.rc4(own, data);
      };
    }

    function content(stream) {
      if (!stream || !stream.data) return '';
      const filters = [].concat(get(stream.get('Filter')) || []).map((f) => get(f).name);
      let data = bytes.subarray(stream.data[0], stream.data[0] + stream.data[1]);
      if (decrypt && (get(stream.get('Type')) || {}).name !== 'XRef') data = decrypt(data, stream.data[2], stream.data[3]);
      for (const f of filters) {
        if (f !== 'FlateDecode' && f !== 'Fl') return '';
        data = inflate(data, 0);
      }
      return latin(data);
    }
    for (const box of [...objects.values()]) {
      if (!(box instanceof Map) || (box.get('Type') || {}).name !== 'ObjStm') continue;
      const inner = content(box);
      const r = reader(inner);
      const list = [];
      for (let i = 0; i < get(box.get('N')); i++) list.push([r.next(), r.next()]);
      for (const [id, off] of list) if (!objects.has(id)) objects.set(id, reader(inner, get(box.get('First')) + off).next());
    }

    // Les pages, dans l'ordre du document.
    const pages = [];
    const seen = new Set();
    function walk(node, up) {
      node = get(node);
      if (!(node instanceof Map) || seen.has(node)) return;
      seen.add(node);
      const here = { res: get(node.get('Resources')) || up.res, box: get(node.get('CropBox')) || get(node.get('MediaBox')) || up.box, turn: node.has('Rotate') ? get(node.get('Rotate')) : up.turn };
      if (node.has('Kids')) for (const k of get(node.get('Kids')) || []) walk(k, here);
      else pages.push(Object.assign({ node }, here));
    }
    const root = [...objects.values()].filter((o) => o instanceof Map && (o.get('Type') || {}).name === 'Catalog').pop();
    if (root) walk(root.get('Pages'), {});
    if (!pages.length) throw new BoardError('Aucune page lisible dans ce PDF.');

    // Traduction des codes d'une police en caractères, et largeur de chacun.
    const fonts = new Map();
    function fontOf(res, name) {
      const f = get((get(res && res.get('Font')) || new Map()).get(name));
      if (!f) return PLAIN;
      if (fonts.has(f)) return fonts.get(f);
      const wide = (get(f.get('Subtype')) || {}).name === 'Type0';
      let map = null;
      const cmap = get(f.get('ToUnicode'));
      if (cmap && cmap.data) {
        map = new Map();
        const code = (v) => [...v.s].reduce((n, c) => n * 256 + c.charCodeAt(0), 0);
        const uni = (v) => { let s = ''; for (let i = 0; i + 1 < v.s.length; i += 2) s += String.fromCharCode(v.s.charCodeAt(i) * 256 + v.s.charCodeAt(i + 1)); return s; };
        const r = reader(content(cmap));
        let args = [];
        for (let v; (v = r.next()) !== null;) {
          if (v.op === undefined) { args.push(v); continue; }
          if (v.op === 'endbfchar') for (let i = 0; i + 1 < args.length; i += 2) map.set(code(args[i]), uni(args[i + 1]));
          if (v.op === 'endbfrange') {
            for (let i = 0; i + 2 < args.length; i += 3) {
              const a = code(args[i]);
              const b = Math.min(code(args[i + 1]), a + 65535);
              const to = args[i + 2];
              for (let c = a; c <= b; c++) {
                if (Array.isArray(to)) { if (to[c - a]) map.set(c, uni(to[c - a])); } else {
                  const s = uni(to);
                  map.set(c, s.slice(0, -1) + String.fromCharCode(s.charCodeAt(s.length - 1) + c - a));
                }
              }
            }
          }
          args = [];
        }
      }
      // Police qui range ses signes à sa façon : le PDF donne le nom de chacun.
      const enc = get(f.get('Encoding'));
      if (!wide && enc instanceof Map && enc.has('Differences')) {
        map = map || new Map();
        let c = 0;
        for (const d of get(enc.get('Differences')) || []) {
          if (typeof d === 'number') { c = d; continue; }
          const sign = d && d.name && signOf(d.name);
          if (sign && !map.has(c)) map.set(c, sign);
          c++;
        }
      }
      const widths = new Map();
      let base = 600;
      if (wide) {
        const sub = get((get(f.get('DescendantFonts')) || [])[0]) || new Map();
        base = get(sub.get('DW')) || 1000;
        const w = get(sub.get('W')) || [];
        for (let i = 0; i < w.length;) {
          const next = get(w[i + 1]);
          if (Array.isArray(next)) { next.forEach((v, k) => widths.set(w[i] + k, get(v))); i += 2; } else { for (let c = w[i]; c <= next; c++) widths.set(c, get(w[i + 2])); i += 3; }
        }
      } else {
        const first = get(f.get('FirstChar')) || 0;
        (get(f.get('Widths')) || []).forEach((v, k) => widths.set(first + k, get(v)));
      }
      // Police dessinée trait par trait : elle a sa propre échelle.
      const own = (get(f.get('Subtype')) || {}).name === 'Type3' && get(f.get('FontMatrix'));
      const box = own && (get(f.get('FontBBox')) || []).map(get);
      const out = { wide, map, width: (c) => (widths.has(c) ? widths.get(c) : base), unit: own ? Math.abs(own[0]) : 0.001, tall: (own && Math.abs(own[3] * (box[3] - box[1]))) || 1, face: faceOf((get(f.get('BaseFont')) || {}).name || '') };
      fonts.set(f, out);
      return out;
    }

    // Textes d'une page : { t, x, y, s (hauteur), w (largeur), turn }, y vers le haut. turn compte les
    // quarts de tour du texte ; x et y sont alors ceux de la page tournée pour le lire droit.
    const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
    const codeOf = (n) => [].concat(get(pages[n].node.get('Contents')) || []).map((c) => content(get(c))).join('\n');
    function texts(n) {
      const out = [];
      play(codeOf(n), pages[n].res, [1, 0, 0, 1, 0, 0], out, 0);
      return join(out);
    }

    /* Une page à dessiner : son cadre, son sens, ses tracés et ses textes, dans l'ordre du fichier.
     *   tracé  { d: [commande, x, y, …], fill, line, w }   commandes 0 aller, 1 trait, 2 courbe, 3 fermer
     *   texte  { t, m (repère du texte), size, w, face, fill }
     * Les images et les dégradés ne sont pas dessinés : un schéma n'en a pas besoin. */
    function sheet(n) {
      const { res, box, turn } = pages[n];
      const b = (box || []).map(get);
      const frame = b.length === 4 && b.every(Number.isFinite) && b[0] !== b[2] && b[1] !== b[3] ? [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])] : [0, 0, 842, 595];
      const items = [];
      play(codeOf(n), res, [1, 0, 0, 1, 0, 0], [], 0, items);
      return { box: frame, turn: (((Math.round((turn || 0) / 90) % 4) + 4) % 4), items };
    }
    // Une couleur du fichier, en couleur d'écran.
    const tone = (v) => Math.max(0, Math.min(255, Math.round((+v || 0) * 255)));
    const rgb = (r, g, b) => '#' + [r, g, b].map((v) => tone(v).toString(16).padStart(2, '0')).join('');
    function ink(args, spot) {
      const v = args.filter((x) => typeof x === 'number');
      if (v.length === 1) return spot ? rgb(1 - v[0], 1 - v[0], 1 - v[0]) : rgb(v[0], v[0], v[0]);
      if (v.length === 3) return rgb(...v);
      if (v.length === 4) return rgb((1 - v[0]) * (1 - v[3]), (1 - v[1]) * (1 - v[3]), (1 - v[2]) * (1 - v[3]));
      return '#000000';
    }
    // Encre à part : 1 veut dire plein, à l'inverse d'un gris.
    function spotOf(res, name) {
      const cs = get((get(res && res.get('ColorSpace')) || new Map()).get(name));
      return Array.isArray(cs) && ['Separation', 'DeviceN'].includes((get(cs[0]) || {}).name);
    }

    function play(code, res, base, out, deep, pen, from) {
      const r = reader(code);
      let args = [];
      let ctm = base;
      const stack = [];
      let tm = [1, 0, 0, 1, 0, 0];
      let line = tm;
      let font = PLAIN;
      let size = 1, lead = 0, gap = 0, blank = 0, zoom = 1, rise = 0;
      let look = from || { fill: '#000000', line: '#000000', w: 1, fillSpot: false, lineSpot: false, mode: 0 };
      let path = [];
      let here = [0, 0];
      const put = (op, ...xy) => {
        path.push(op);
        for (let i = 0; i < xy.length; i += 2) path.push(ctm[0] * xy[i] + ctm[2] * xy[i + 1] + ctm[4], ctm[1] * xy[i] + ctm[3] * xy[i + 1] + ctm[5]);
        if (xy.length) here = xy.slice(-2);
      };
      const paint = (fill, line) => {
        if (path.length && (fill || line)) pen.push({ d: path, fill: fill ? look.fill : null, line: line ? look.line : null, w: look.w * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) });
        path = [];
      };
      // Les ordres de dessin. Rien n'est lu ici quand on ne veut que les textes.
      function trace(op, args) {
        const [a, b, c, d] = args;
        const set = (o) => { look = Object.assign({}, look, o); };
        switch (op) {
          case 'm': put(0, a, b); break;
          case 'l': put(1, a, b); break;
          case 'c': put(2, ...args); break;
          case 'v': put(2, ...here, a, b, c, d); break;
          case 'y': put(2, a, b, c, d, c, d); break;
          case 'h': put(3); break;
          case 're': put(0, a, b); put(1, a + c, b); put(1, a + c, b + d); put(1, a, b + d); put(3); break;
          case 'S': paint(false, true); break;
          case 's': put(3); paint(false, true); break;
          case 'f': case 'F': case 'f*': paint(true, false); break;
          case 'B': case 'B*': paint(true, true); break;
          case 'b': case 'b*': put(3); paint(true, true); break;
          case 'n': path = []; break;
          case 'w': set({ w: a }); break;
          case 'g': case 'rg': case 'k': set({ fill: ink(args), fillSpot: false }); break;
          case 'G': case 'RG': case 'K': set({ line: ink(args), lineSpot: false }); break;
          case 'cs': set({ fill: '#000000', fillSpot: spotOf(res, a && a.name) }); break;
          case 'CS': set({ line: '#000000', lineSpot: spotOf(res, a && a.name) }); break;
          case 'sc': case 'scn': set({ fill: ink(args, look.fillSpot) }); break;
          case 'SC': case 'SCN': set({ line: ink(args, look.lineSpot) }); break;
          case 'Tr': set({ mode: a }); break;
          default:
        }
      }
      const down = (x, y) => { line = mul([1, 0, 0, 1, x, y], line); tm = line; };
      function show(v) {
        if (!v || v.s === undefined) return;
        const step = font.wide ? 2 : 1;
        let t = '';
        let w = 0;
        for (let i = 0; i < v.s.length; i += step) {
          const c = font.wide ? v.s.charCodeAt(i) * 256 + (v.s.charCodeAt(i + 1) || 0) : v.s.charCodeAt(i);
          t += font.map && font.map.has(c) ? font.map.get(c) : font.wide ? '' : String.fromCharCode(c);
          w += (font.width(c) * font.unit * size + gap + (c === 32 && !font.wide ? blank : 0)) * zoom;
        }
        const m = mul([1, 0, 0, 1, 0, rise], mul(tm, ctm));
        const tall = Math.hypot(m[2], m[3]) * size * font.tall;
        const turn = (Math.round(Math.atan2(m[1], m[0]) / (Math.PI / 2)) + 4) % 4;
        const [x, y] = [[m[4], m[5]], [m[5], -m[4]], [-m[4], -m[5]], [-m[5], m[4]]][turn];
        if (t.trim()) out.push({ t, x, y, s: Math.abs(tall), w: Math.hypot(m[0], m[1]) * w, turn });
        if (pen && t.trim() && look.mode !== 3) pen.push({ t, m, size: size * font.tall, w, face: font.face, fill: look.fill });
        tm = mul([1, 0, 0, 1, w, 0], tm);
      }
      for (let v; (v = r.next()) !== null;) {
        if (v.op === undefined) { args.push(v); continue; }
        const [a, b] = args;
        if (pen) trace(v.op, args);
        switch (v.op) {
          case 'q': stack.push([ctm, look]); break;
          case 'Q': [ctm, look] = stack.pop() || [base, look]; break;
          case 'cm': if (args.length === 6) ctm = mul(args, ctm); break;
          case 'BT': tm = line = [1, 0, 0, 1, 0, 0]; break;
          case 'Tf': font = fontOf(res, a && a.name); size = b || 1; break;
          case 'Tm': if (args.length === 6) tm = line = args; break;
          case 'Td': down(a, b); break;
          case 'TD': lead = -b; down(a, b); break;
          case 'T*': down(0, -lead); break;
          case 'TL': lead = a; break;
          case 'Tc': gap = a; break;
          case 'Tw': blank = a; break;
          case 'Tz': zoom = a / 100; break;
          case 'Ts': rise = a; break;
          case 'Tj': show(a); break;
          case "'": down(0, -lead); show(a); break;
          case '"': blank = a; gap = b; down(0, -lead); show(args[2]); break;
          case 'TJ': for (const p of a || []) { if (typeof p === 'number') tm = mul([1, 0, 0, 1, (-p / 1000) * size * zoom, 0], tm); else show(p); } break;
          case 'Do': {
            const form = get((get(res && res.get('XObject')) || new Map()).get(a && a.name));
            if (form && form.data && deep < 5 && (get(form.get('Subtype')) || {}).name === 'Form') play(content(form), get(form.get('Resources')) || res, mul(get(form.get('Matrix')) || [1, 0, 0, 1, 0, 0], ctm), out, deep + 1, pen, look);
            break;
          }
          case 'BI': {
            // Image dans la page : ses octets ne sont pas du texte.
            const end = /[\n\r ]EI[\n\r ]/g;
            end.lastIndex = r.at();
            r.move(end.exec(code) ? end.lastIndex : code.length);
            break;
          }
          default:
        }
        args = [];
      }
    }
    return { pages: pages.length, texts, sheet };
  }

  // La police de l'écran la plus proche de celle du PDF.
  function faceOf(name) {
    const family = /cour|mono|consol|fixed/i.test(name) ? 'mono' : /times|serif|roman|garamond|georgia/i.test(name) && !/sans/i.test(name) ? 'serif' : 'sans';
    return (/ital|obli/i.test(name) ? 'italic ' : '') + (/bold|black|heavy/i.test(name) ? 'bold ' : '') + family;
  }

  /* Un texte de page, remis dans le repère de la page : son coin de départ et ses deux axes. */
  const spotAt = (t) => [[t.x, t.y], [-t.y, t.x], [-t.x, -t.y], [t.y, -t.x]][t.turn];

  /* Où chaque pièce et chaque ligne de la carte est écrite dans le schéma.
   * Rend une liste { kind, name, x, y, s, w, turn }, dans le repère de la page. */
  function named(board, texts) {
    const nets = board.netWords || (board.netWords = netWords(board));
    const out = [];
    for (const t of texts) {
      for (const m of t.t.matchAll(/[^\s,;()[\]{}=]+/g)) {
        const part = refOf(board, m[0]);
        const net = !part && nets.get(m[0].toUpperCase());
        if (!part && !net) continue;
        const from = (t.w * m.index) / t.t.length;
        const at = Object.assign({}, t, { x: t.x + from });
        const [x, y] = spotAt(at);
        out.push({ kind: part ? 'part' : 'net', name: part || net, x, y, s: t.s, w: (t.w * m[0].length) / t.t.length, turn: t.turn });
      }
    }
    return out;
  }
  // Un nom de ligne tel qu'un schéma l'écrit : KiCad range ses lignes dans des dossiers, pas le PDF.
  function netWords(board) {
    const words = new Map();
    const twice = new Set();
    for (const n of board.nets) {
      if (n.kind === 'nc') continue;
      const short = n.name.toUpperCase().split('/').pop();
      if (short.length < 2 || /^\d+$/.test(short)) continue;
      if (short !== n.name.toUpperCase()) { if (words.has(short)) twice.add(short); else words.set(short, n.name); }
    }
    for (const w of twice) words.delete(w);
    for (const n of board.nets) if (n.kind !== 'nc' && n.name.length > 1 && !/^\d+$/.test(n.name)) words.set(n.name.toUpperCase(), n.name);
    return words;
  }

  // Certains PDF écrivent lettre par lettre : les bouts qui se touchent refont un mot.
  function join(items) {
    const out = [];
    for (const it of items) {
      const last = out[out.length - 1];
      if (last && it.turn === last.turn && Math.abs(last.s - it.s) < 0.1 * it.s && Math.abs(last.y - it.y) < 0.1 * it.s && Math.abs(it.x - last.x - last.w) < 0.22 * it.s && !/\s$/.test(last.t) && !/^\s/.test(it.t)) {
        last.t += it.t;
        last.w = it.x + it.w - last.x;
      } else out.push(Object.assign({}, it));
    }
    return out;
  }

  // -------------------------------------------------------- lecture du sens

  // Longueur et largeur des boîtiers, en millièmes de pouce.
  const EIA = { '01005': [16, 8], '0201': [24, 12], '0402': [40, 20], '0603': [63, 31], '0805': [79, 49], '0806': [79, 63], '1008': [98, 79], '1206': [126, 63], '1210': [126, 98], '1812': [177, 126], '2010': [197, 98], '2512': [250, 126], '0612': [63, 126] };
  const mm = (a, b) => [a * 39.37, b * 39.37];
  const METRIC = { '1608': mm(1.6, 0.8), '2012': mm(2, 1.25), '2016': mm(2, 1.6), '2520': mm(2.5, 2), '3216': mm(3.2, 1.6), '3225': mm(3.2, 2.5), '3528': mm(3.5, 2.8), '6032': mm(6, 3.2), '7343': mm(7.3, 4.3) };
  const CASES = { A: mm(3.2, 1.6), B: mm(3.5, 2.8), B2: mm(3.5, 2.8), C: mm(6, 3.2), D: mm(7.3, 4.3), D2: mm(7.3, 4.3), E: mm(7.3, 4.3), X: mm(7.3, 4.3), V: mm(7.3, 4.3) };

  // Un code peut se lire en pouces ou en millimètres : l'écart réel des broches tranche, et
  // un boîtier qui ne va pas avec cet écart est écarté.
  function sizeOf(code, pitch) {
    const fits = (s) => s && s[0] > pitch * 0.85 && s[0] < pitch * 2.2;
    const tries = [];
    let m;
    if ((m = /^CASE-?([A-EVX]2?)(?![0-9A-Z])/i.exec(code))) tries.push(CASES[m[1].toUpperCase()]);
    if ((m = /(?:^|[^0-9])(\d{5}|\d{4}|\d{3})(?![0-9])/.exec(code))) {
      const n = m[1].length === 3 ? '0' + m[1] : m[1];
      tries.push(EIA[n], METRIC[n]);
    }
    if ((m = /^P[A-Z]{3}(\d\d)(\d\d)\d[A-Z]/.exec(code))) tries.push(mm(m[1] / 10, m[2] / 10));
    if ((m = /^P[A-Z]{2,3}(\d\d)\d[A-Z]/.exec(code))) tries.push(mm(+m[1], +m[1]));
    return tries.find(fits) || null;
  }

  // Entretoise vissée ou trou de vis : diamètre extérieur et diamètre du trou, en millimètres.
  function ringOf(code) {
    let m = /^(?:BOSS-)?(\d(?:\.\d+)?)OD(?:(\d(?:\.\d+)?)ID)?/.exec(code);
    if (m) return { boss: true, size: [m[1], m[2] || m[1] * 0.45].map((v) => Math.round(v / 0.0254)) };
    m = /^(\d(?:[.P]\d+)?)R(\d(?:[.P]\d+)?)/.exec(code);
    const [out, hole] = m ? [m[1], m[2]].map((v) => v.replace('P', '.') / 0.0254) : [];
    return m && out > hole && hole > 40 ? { boss: false, size: [Math.round(out), Math.round(hole)] } : null;
  }

  const PACKAGE = /^(CASE-?[A-EVX]2?(-.*)?|0?\d{3,4}(-\d)?|01005|P[A-Z]{2,3}\d{3,5}[A-Z].*|[A-Z0-9.-]*(BGA|QFN|DFN|SON|SOT|SOD|CSP|LGA|TSSOP|SSOP|SOIC|TSOP|MLP|LLP|SC-?70|SC-?75|SC-?88|TO-?2\d\d|POWER\d\d|US8|DPAK)[A-Z0-9X.+-]*|.*-(SM|TH)\d*|(.*[_:])?(SM_)?[CRL]_?(01005|0201|0402|0603|0805|1206|1210|1812|2010|2512)([_H-].*|LF)?|0\d{3}LF|.*EIA-\d{4}.*)$/i;
  const TYPE = /^(?=.*(TANT|POLY|ELEC|ALUM|CER|X[5678][RST]|C0G|NP0|MF|TF))[A-Z0-9-]{2,12}$/;
  const { OFF, OPTION } = SondeNotation; // « LOADISNS:Y », « UMA@ » : montée selon la version
  const VALUE = {
    c: /^(\d+(?:\.\d+)?)\s?([PNUM])F?$/, r: /^(\d+(?:\.\d+)?)([RKM]?)(?:OHM)?$/, l: /^(\d+(?:\.\d+)?)(UH|NH|OHM|-OHM)(?:-.*)?$/,
  };
  const UNIT = { P: 'pF', N: 'nF', U: 'µF', M: 'mF', UH: 'µH', NH: 'nH', OHM: 'Ω', '-OHM': 'Ω', K: 'kΩ', R: 'Ω', '': 'Ω' };
  function valueOf(kind, t) {
    const m = VALUE[kind] && VALUE[kind].exec(t);
    if (!m) return SondeNotation.quantity(kind, t);
    const unit = kind === 'r' && m[2] === 'M' ? 'MΩ' : UNIT[m[2]];
    return String(+m[1]).replace('.', ',') + ' ' + unit;
  }

  // Un mot par texte, avec sa place. « 100 nF » et « NO STUFF » restent d'un seul tenant, comme
  // une ligne qui dit tout d'une pièce (« 0.1uF 16V 0402 »).
  const WORDS = /(?:DO )?NOT? (?:STUFF(?:ED)?|MOUNT(?:ED)?|POP(?:ULATED?)?|LOAD|INSTALL(?:ED)?|FIT(?:TED)?|USED)\b|\d+(?:[.,]\d+)? (?:[pnuµμmkM]?(?:F|H|Ω|Ω|[Oo][Hh][Mm]s?))(?![A-Za-z])|\S+/g;
  function words(items) {
    const out = [];
    for (const it of items) {
      const each = it.w / it.t.length;
      const parts = it.t.trim().split(/\s+/);
      const said = parts.length > 2 && parts.some((t) => /^[A-Za-z]{4,}[:,.]?$/.test(t) && !STUFF.test(t) && !TYPE.test(t) && !OFF.test(t) && !SondeNotation.MAYBE.test(t)); // une phrase : « Range: 1.67 A »
      const whole = /\S\s+\S/.test(it.t) && it.t.trim().replace(/\s+/g, '_');
      if (whole && /^[\dS.]/.test(whole) && SondeNotation.kinds(whole).length) out.push({ t: whole, x: it.x, w: it.w, y: it.y, s: it.s });
      else for (const m of it.t.matchAll(WORDS)) out.push({ t: /^[\d]/.test(m[0]) ? m[0].replace(' ', '') : m[0].replace(/ /g, '_'), x: it.x + m.index * each, w: m[0].length * each, y: it.y, s: it.s, said });
    }
    return out;
  }
  // Vide entre deux mots, en largeur et en hauteur.
  const apart = (a, b) => {
    const dx = Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w);
    const dy = Math.max(0, a.y - b.y - b.s * 0.7, b.y - a.y - a.s * 0.7);
    return Math.hypot(dx, dy);
  };

  // Le composant que nomme un mot. « U5A » et « U5-B » sont des morceaux de U5.
  function refOf(board, t) {
    const has = (n) => (board.partByName.has(n) ? n : '');
    const piece = /^([A-Za-z]+\d+)(?:[-.]?[A-Z]|[-.]\d)$/.exec(t);
    return has(t) || has(t.toUpperCase()) || (piece && (has(piece[1]) || has(piece[1].toUpperCase()))) || '';
  }

  const kindOf = (part) => part.named || SondeBoard.family(part);
  // Un repère que la carte ne connaît pas (autre version, pièce jamais posée) garde ses textes :
  // sans cela, ils iraient à la pièce voisine. Il doit ressembler aux repères de la carte.
  const typeOf = (name) => (/^([A-Za-z]{1,4})\d{2,5}$/.exec(name) || [])[1];
  const ghost = (name) => ({ name, pins: [], ghost: true });

  /* Schémas où un seul texte dit tout de la pièce (« 0.1U_0402_16V7K »). Dans une colonne, il est
   * souvent plus près du repère d'en dessous que du sien. Mais une bibliothèque de symboles place
   * toujours la valeur au même endroit par rapport au repère : M9T cherche cet écart, le plus
   * fréquent du document, puis l'écart suivant pour ce qui reste. Chaque texte sert une seule fois. */
  function pair(sheets, board) {
    let links = [];
    let odd = [];
    for (const { marks, rest } of sheets) {
      const cell = 80;
      const grid = new Map();
      for (const w of rest) {
        if (!w.kinds.length) continue;
        const k = Math.floor(w.x / cell) + ',' + Math.floor(w.y / cell);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(w);
      }
      for (const m of marks) {
        const kind = m.kind;
        const [rx, ry] = [Math.min(14 * m.s, 200), Math.min(9 * m.s, 160)];
        for (let i = Math.floor((m.x - rx) / cell); i <= (m.x + m.w + rx) / cell; i++) {
          for (let j = Math.floor((m.y - ry) / cell); j <= (m.y + ry) / cell; j++) {
            for (const w of grid.get(i + ',' + j) || []) {
              const dy = (w.y - m.y) / m.s;
              if (Math.abs(w.x - m.x) > rx + m.w || Math.abs(dy) > 9 ) continue;
              // « 0_0805_5% » à la place d'une bobine : possible, mais vu après tout le reste.
              const cross = 'rcl'.includes(kind) && !w.kinds.includes(kind);
              if (cross && !w.kinds.includes('r')) continue;
              const ways = [w.x - m.x, w.x + w.w / 2 - m.x - m.w / 2, w.x + w.w - m.x - m.w].map((v) => v / m.s);
              (cross ? odd : links).push({ m, w, ways, dy });
            }
          }
        }
      }
    }
    const join = (list, { a, i, j }) => {
      for (const [, l] of list.map((l) => [Math.hypot(l.ways[a] - i, l.dy - j), l]).filter((x) => x[0] < 1.7).sort((x, y) => x[0] - y[0])) {
        if (l.m.paired || l.w.paired) continue;
        l.m.paired = l.w.paired = true;
        l.m.own.push(Object.assign(l.w, { way: 0 }));
      }
    };
    const won = [];
    for (let round = 0; round < 16; round++) {
      if (!links.length) {
        // Une pièce d'une autre nature a sa valeur au même endroit que ses voisines.
        for (const place of won) join(odd, place);
        links = odd.filter((l) => !l.m.paired && !l.w.paired);
        odd = [];
      }
      if (!links.length) break;
      const votes = new Map();
      for (const l of links) l.ways.forEach((dx, a) => { const k = a + ',' + Math.round(dx) + ',' + Math.round(l.dy); if (!votes.has(k)) votes.set(k, new Set()); votes.get(k).add(l.m); });
      const count = (a, i, j) => { let n = 0; for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) n += (votes.get(a + ',' + (i + p) + ',' + (j + q)) || { size: 0 }).size * (p || q ? 0.5 : 1); return n; };
      let best = null;
      for (const k of votes.keys()) {
        const [a, i, j] = k.split(',').map(Number);
        const n = count(a, i, j);
        const far = Math.abs(i) * 0.5 + Math.abs(j);
        if (!best || n > best.n || (n === best.n && far < best.far)) best = { a, i, j, n, far };
      }
      if (best.n < 2.5) { links = []; continue; }
      join(links, best);
      won.push(best);
      links = links.filter((l) => !l.m.paired && !l.w.paired);
    }
  }

  /* Schémas où la valeur est un texte à part (« 100nF »), posé à la main près du repère : le plus
   * proche est souvent celui du voisin. Toutes les valeurs d'une page sont donc réparties d'un coup
   * entre tous les repères : chacune sert une fois, et la somme des distances est la plus petite. */
  // Une valeur seule : ni nombre sans unité, ni première ligne d'une pile (« 5% », « 16V », « 0402 »).
  const BARE = /^\d+(\.\d+)?$/;
  const CODE = /^0\d{3}$/; // « 0402 » : un boîtier, jamais une valeur
  const EMPTY = /^(NA|N\/A|DNI|DNP|DNF|NC|NM)$/i; // à la place de la valeur : pièce non montée
  const LINE = /^(\d+(\.\d+)?%|\d+\/\d+W|\d+(\.\d+)?K?V|\d+(\.\d+)?A)$/;
  function alone(w, rest) {
    if (!w.loose.length || w.kinds.length || BARE.test(w.t) || EMPTY.test(w.t)) return false;
    return !rest.some((o) => Math.abs(o.y - w.y) > 0.3 * w.s && Math.abs(o.y - w.y) < 1.8 * w.s && (Math.abs(o.x - w.x) < 0.5 * w.s || Math.abs(o.x + o.w / 2 - w.x - w.w / 2) < 0.5 * w.s) && (LINE.test(o.t) || PACKAGE.test(o.t) || TYPE.test(o.t)));
  }
  const FAR = 7; // en hauteurs de texte : au-delà, mieux vaut ne rien dire
  function pinsOf(rest) {
    const numbers = rest.filter((w) => BARE.test(w.t));
    return (w) => numbers.some((o) => o.t !== w.t && ((Math.abs(o.y - w.y) < 5 * w.s && (Math.abs(o.x - w.x) < 0.3 * w.s || Math.abs(o.x + o.w - w.x - w.w) < 0.3 * w.s)) || (Math.abs(o.y - w.y) < 0.2 * w.s && Math.abs(o.x - w.x) < 5 * w.s)));
  }
  function share(sheets) {
    for (const { marks, rest } of sheets) {
      // Deux nombres différents l'un sous l'autre, ou l'un après l'autre : des numéros de broche.
      const pin = pinsOf(rest);
      const values = rest.filter((w) => w.loose.length && !(BARE.test(w.t) && pin(w)));
      for (const [m, w] of deal(marks.filter((x) => 'rcl'.includes(x.kind)), values, (x, v) => (v.loose.includes(x.kind) ? toll(x, v) : Infinity))) {
        w.paired = m.paired = true;
        m.own.push(Object.assign(w, { way: 0 }));
      }
    }
  }
  // À chaque repère au plus un élément, au moindre coût total. Au-delà de FAR, rien.
  function deal(marks, items, price) {
    const out = [];
    {
      const near = marks.map((m) => ({ m, to: items.map((w) => [w, price(m, w)]).filter((x) => x[1] < FAR) })).filter((x) => x.to.length);
      // Les repères qui convoitent les mêmes valeurs, de proche en proche, se jugent ensemble.
      const group = new Map();
      const root = (k) => { while (group.get(k) !== k) k = group.get(k); return k; };
      for (const n of near) { group.set(n, n); for (const [w] of n.to) if (!group.has(w)) group.set(w, w); }
      for (const n of near) for (const [w] of n.to) group.set(root(w), root(n));
      const sets = new Map();
      for (const n of near) { const k = root(n); if (!sets.has(k)) sets.set(k, []); sets.get(k).push(n); }
      for (const list of sets.values()) {
        const cols = [...new Set(list.flatMap((n) => n.to.map((x) => x[0])))];
        const at = new Map(cols.map((w, i) => [w, i]));
        const cost = list.map((n, i) => { const row = new Array(cols.length + list.length).fill(1e6); row[cols.length + i] = FAR; for (const [w, d] of n.to) row[at.get(w)] = d; return row; });
        best(cost).forEach((j, i) => {
          if (j >= cols.length || cost[i][j] >= FAR) return;
          out.push([list[i].m, cols[j]]);
        });
      }
    }
    return out;
  }
  /* Schémas où les textes d'une pièce sont éparpillés autour de son dessin, par bouts de ligne :
   * « 220 1% » dessous, « 1/16W CHIP 0402LF » dessus. Les mots d'un même bout vont ensemble. */
  const STUFF = /^(CHIP|THICK|THIN|FILM|MLCC|CERM?|SMLF|SMD?|LF)$/;
  const sortOf = (w) => (LINE.test(w.t) ? w.t.slice(-1) : PACKAGE.test(w.t) ? 'p' : OFF.test(w.t) || EMPTY.test(w.t) || SondeNotation.MAYBE.test(w.t) ? 'off' : STUFF.test(w.t) ? 'm' : TYPE.test(w.t) ? 't' : w.loose.length ? 'v' : '');
  function scraps(rest, taken) {
    const lines = [];
    for (const w of rest.filter((x) => !taken.has(x) && !x.pin && sortOf(x)).sort((a, b) => a.x - b.x)) {
      const kind = sortOf(w);
      const line = lines.find((l) => { const e = l[l.length - 1]; const gap = w.x - e.x - e.w; const wide = kind === '%' && l.length === 1 && l.kinds.has('v') ? (Math.abs(e.y - w.y) < 0.04 * w.s ? 9 : 4.5) : 2.4; return Math.abs(e.y - w.y) < 0.2 * w.s && Math.abs(e.s - w.s) < 0.04 * w.s && gap > -0.3 * w.s && gap < wide * w.s && !l.kinds.has(kind); });
      if (line) { line.push(w); line.kinds.add(kind); } else lines.push(Object.assign([w], { kinds: new Set([kind]) }));
    }
    // Un nombre seul n'est une valeur que suivi de sa tolérance, de sa puissance ou de « EMPTY ».
    for (const l of lines) while (l.length && BARE.test(l[0].t) && !(l[1] && (LINE.test(l[1].t) || sortOf(l[1]) === 'off'))) { l.shift(); l.kinds.delete('v'); }
    return lines.filter((l) => l.length > 1).map((l) => Object.assign(l, { x: l[0].x, y: l[0].y, s: l[0].s, w: l[l.length - 1].x + l[l.length - 1].w - l[0].x }));
  }
  // La pièce a-t-elle déjà cette information ? Un nombre seul ne compte que dans une pile, dans un bout
  // de ligne, ou écrit plus grand que les numéros de broche.
  const has = (m, kind, tiny) => m.own.some((w) => sortOf(w) === kind && !(kind === 'v' && BARE.test(w.t) && !(w.s > tiny * 1.15 && !w.pin) && !w.line && !w.paired && !(w.way && m.own.some((o) => o.way && LINE.test(o.t)))));
  // Distance d'une valeur à un repère, en hauteurs de texte. Un nombre seul est plus souvent un
  // numéro de broche : il ne sert que s'il n'y a rien de mieux.
  // Écrite sur la même ligne, elle est souvent de l'autre côté du dessin de la pièce.
  const toll = (m, w) => (apart(m, w) / m.s) * (Math.abs(m.y - w.y) < 0.1 * m.s ? 0.5 : 1) + (BARE.test(w.t) || EMPTY.test(w.t) ? 3 : 0);
  // Répartition au moindre coût (méthode hongroise) : la colonne donnée à chaque ligne.
  function best(cost) {
    const [n, m] = [cost.length, cost[0].length];
    const [u, v, p, way] = [new Float64Array(n + 1), new Float64Array(m + 1), new Int32Array(m + 1), new Int32Array(m + 1)];
    for (let i = 1; i <= n; i++) {
      const low = new Float64Array(m + 1).fill(Infinity);
      const used = new Uint8Array(m + 1);
      p[0] = i;
      let j = 0;
      do {
        used[j] = 1;
        let delta = Infinity;
        let next = 0;
        for (let k = 1; k <= m; k++) {
          if (used[k]) continue;
          const d = cost[p[j] - 1][k - 1] - u[p[j]] - v[k];
          if (d < low[k]) { low[k] = d; way[k] = j; }
          if (low[k] < delta) { delta = low[k]; next = k; }
        }
        for (let k = 0; k <= m; k++) if (used[k]) { u[p[k]] += delta; v[k] -= delta; } else low[k] -= delta;
        j = next;
      } while (p[j]);
      while (j) { p[j] = p[way[j]]; j = way[j]; }
    }
    const out = new Array(n);
    for (let k = 1; k <= m; k++) if (p[k]) out[p[k] - 1] = k - 1;
    return out;
  }

  function match(pages, board) {
    const found = new Map();
    const sheets = [];
    const types = new Set(board.parts.filter((p) => p.pins.length > 1).map((p) => typeOf(p.name)).filter(Boolean));
    pages.forEach((items, page) => {
      for (let turn = 0; turn < 4; turn++) {
        const all = words(items.filter((it) => it.turn === turn));
        const marks = all.filter((w) => {
          w.ref = refOf(board, w.t);
          if (!w.ref && types.has(typeOf(w.t)) && !SondeNotation.kinds(w.t).length && !PACKAGE.test(w.t)) w.ref = w.lost = w.t;
          if (w.ref) w.kind = kindOf(w.lost ? ghost(w.ref) : board.partByName.get(w.ref));
          return w.ref;
        });
        if (!marks.length) continue;
        const rest = all.filter((w) => !w.ref);
        for (const m of marks) m.own = [];
        for (const w of rest) { w.kinds = SondeNotation.kinds(w.t); w.loose = /\d/.test(w.t) && !CODE.test(w.t) ? ['c', 'r', 'l'].filter((k) => SondeNotation.read(k, w.t)) : EMPTY.test(w.t) ? ['c', 'r', 'l'] : []; }
        sheets.push({ page, all, marks, rest });
      }
    });
    // « R48 » ou « L17 » sont aussi des billes de processeur, écrites plus petit que les repères.
    const tall = new Map();
    for (const s of sheets) for (const m of s.marks) if (!m.lost) tall.set(Math.round(m.s * 2) / 2, (tall.get(Math.round(m.s * 2) / 2) || 0) + 1);
    const usual = ([...tall].sort((a, b) => b[1] - a[1])[0] || [0])[0];
    const full = new Set();
    for (const s of sheets) for (const m of s.marks) if (!m.lost && m.s > usual * 0.8) full.add(m.ref);
    for (const s of sheets) {
      s.marks = s.marks.filter((m) => {
        if (m.s > usual * 0.8 || !(m.lost || full.has(m.ref))) return true;
        m.ref = '';
        return false;
      });
    }
    const small = sheets.reduce((n, s) => n + s.marks.filter((m) => 'rcl'.includes(m.kind)).length, 0);
    // Trois façons d'écrire : la valeur seule, tout en un texte, ou une pile de lignes sous le repère.
    const count = (test) => sheets.reduce((n, s) => n + s.rest.filter((w) => test(w, s.rest)).length, 0);
    const enough = (test) => count(test) >= Math.max(4, small * 0.3);
    // Dans un schéma en piles, quelques valeurs paraissent seules : il faut qu'elles dominent.
    const single = (w) => w.loose.length > 0 && !w.kinds.length && !BARE.test(w.t) && !EMPTY.test(w.t);
    if (enough(alone) && count(alone) > 0.7 * count(single)) share(sheets);
    else if (enough((w) => w.kinds.length)) pair(sheets, board);
    sheets.forEach(({ page, all, marks, rest }) => {
      // Taille des numéros de broche sur cette page : la plus fréquente parmi les « 1 » et « 2 ».
      const sizes = new Map();
      for (const w of all) if (w.t === '1' || w.t === '2') sizes.set(Math.round(w.s * 10), (sizes.get(Math.round(w.s * 10)) || 0) + 1);
      const tiny = ([...sizes].sort((a, b) => b[1] - a[1])[0] || [0])[0] / 10;
      // Numéros de broche : ils vont par paires, un « 1 » et un « 2 » de même taille, alignés.
      const digits = all.filter((w) => /^[1-4]$/.test(w.t));
      for (const w of digits) w.pin = digits.some((o) => o.t !== w.t && Math.abs(o.s - w.s) < 0.03 * w.s && ((Math.abs(o.y - w.y) < 0.15 * w.s && Math.abs(o.x - w.x) < 8 * w.s) || (Math.abs(o.x - w.x) < 0.3 * w.s && Math.abs(o.y - w.y) < 5 * w.s)));
      const cell = 120;
      const grid = new Map();
      const near = (w) => { const out = []; for (let i = -2; i <= 2; i++) for (let j = -1; j <= 1; j++) out.push(...(grid.get((Math.floor(w.x / cell) + i) + ',' + (Math.floor(w.y / cell) + j)) || [])); return out; };
      for (const m of marks) {
        const k = Math.floor(m.x / cell) + ',' + Math.floor(m.y / cell);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(m);
      }
      // D'abord la pile de lignes serrées sous le repère (ou au-dessus), alignée à gauche ou au milieu.
      const taken = new Set(rest.filter((w) => w.paired));
      const rows = new Map();
      for (const w of rest) { const k = Math.floor(w.x / cell); if (!rows.has(k)) rows.set(k, []); rows.get(k).push(w); }
      for (const m of marks) {
        const col = Math.floor(m.x / cell);
        const side = [-1, 0, 1].flatMap((d) => rows.get(col + d) || []);
        for (const way of [-1, 1]) {
          let last = m;
          for (let n = 0; n < 8; n++) {
            const next = side.filter((w) => !taken.has(w) && (w.y - last.y) * way > 0.3 * Math.min(w.s, last.s)
              && (Math.abs(w.x - m.x) < 0.45 * m.s || Math.abs(w.x + w.w / 2 - m.x - m.w / 2) < 0.45 * m.s)
              && (way < 0 ? last.y - w.y < 1.5 * w.s + 0.35 * last.s : w.y - last.y < 1.5 * last.s + 0.35 * w.s))
              .sort((a, b) => Math.abs(a.y - last.y) - Math.abs(b.y - last.y))[0];
            if (!next) break;
            taken.add(next);
            m.own.push(Object.assign(next, { way }));
            last = next;
          }
        }
      }
      // Puis les bouts de ligne, d'un bloc, chacun au repère à qui cette information manque.
      const lines = scraps(rest, taken);
      for (const kind of ['v', 'p', 'W', 'V', '%']) {
        const items = lines.filter((l) => !l.given && l.kinds.has(kind));
        const fits = (m, l) => !has(m, kind, tiny) && (kind !== 'v' || l.some((w) => w.loose.includes(m.kind) && sortOf(w) === 'v')) && (m.kind !== 'c' || !l.kinds.has('W')) && (m.kind !== 'r' || !l.kinds.has('V'));
        for (const [m, l] of deal(marks.filter((x) => 'rcl'.includes(x.kind) && !has(x, kind, tiny)), items, (x, y) => (fits(x, y) ? apart(x, y) / x.s : Infinity))) {
          l.given = true;
          for (const w of l) { taken.add(w); m.own.push(Object.assign(w, { way: 0, line: true })); }
        }
      }
      // Puis chaque mot restant va au repère nettement le plus proche.
      for (const w of rest) {
        if (taken.has(w) || !(w.kinds.length || PACKAGE.test(w.t) || TYPE.test(w.t) || VALUE.c.test(w.t) || VALUE.r.test(w.t) || VALUE.l.test(w.t))) continue;
        // Une pièce qui a déjà son boîtier, ou son type, dans ses lignes n'en prend pas un second.
        const sort = PACKAGE.test(w.t) ? PACKAGE : TYPE.test(w.t) ? TYPE : null;
        const list = near(w).filter((m) => !(sort && m.own.some((o) => o.way && sort.test(o.t)))).map((m) => [apart(w, m), m]).sort((a, b) => a[0] - b[0]);
        if (!list.length || list[0][0] > 3.6 * list[0][1].s) continue;
        if (list[1] && list[1][0] < list[0][0] * 1.3 + 0.2 * w.s) continue;
        list[0][1].own.push(Object.assign(w, { way: 0 }));
      }
      // Une valeur encore sans pièce, face à des pièces encore sans valeur : au moindre coût.
      const held = new Set(marks.flatMap((m) => m.own));
      const pin = pinsOf(rest);
      const free = (w) => !w.said && !held.has(w) && !taken.has(w) && w.loose.length && !EMPTY.test(w.t) && !PACKAGE.test(w.t);
      const alone = rest.filter((w) => free(w) && (!BARE.test(w.t) || (Math.abs(w.s - tiny) > 0.03 * tiny && !pin(w))));
      for (const [m, w] of deal(marks.filter((x) => 'rcl'.includes(x.kind) && !has(x, 'v', tiny)), alone, (x, y) => (y.loose.includes(x.kind) ? toll(x, y) : Infinity))) {
        taken.add(w);
        m.own.push(Object.assign(w, { way: 0, line: true }));
      }
      // Colonne de pièces semblables, chacune avec son « NOSTUFF » au même endroit de son dessin :
      // le repère le plus proche serait alors celui de la voisine.
      for (const group of columns(marks)) {
        const size = group[0].s;
        const step = (group[group.length - 1].y - group[0].y) / (group.length - 1);
        const offs = rest.filter((w) => !taken.has(w) && OFF.test(w.t) && Math.abs(w.x - group[0].x) < 8 * size && w.y > group[0].y - step && w.y < group[group.length - 1].y + step).sort((a, b) => a.y - b.y);
        if (offs.length !== group.length) continue;
        const gaps = offs.map((w, i) => w.y - group[i].y);
        if (Math.max(...gaps) - Math.min(...gaps) > 0.15 * step) continue;
        offs.forEach((w, i) => { taken.add(w); group[i].own.push(Object.assign(w, { way: 0 })); });
      }
      // Les options de montage en dernier : elles vont au bloc de texte le plus proche, et
      // « NOSTUFF » jamais à une pièce qui en porte déjà une. Entre deux blocs, on ne tranche pas.
      // Les options (« LOADISNS:Y »), elles, sont réparties d'un coup : prises une par une, chacune
      // glissait à la pièce d'à côté.
      const block = (w, m) => Math.min(apart(w, m), ...m.own.filter((o) => !OFF.test(o.t)).map((o) => apart(w, o)));
      const options = rest.filter((w) => !taken.has(w) && OPTION.test(SondeNotation.clean(w.t)));
      for (const [m, w] of deal(marks.filter((x) => !x.own.some((o) => OPTION.test(o.t))), options, (x, y) => { const d = block(y, x) / x.s; return d < 2.2 ? d : Infinity; })) {
        taken.add(w);
        m.own.push(Object.assign(w, { way: 0 }));
      }
      for (const kind of [OPTION, OFF, SondeNotation.MAYBE]) {
        for (const w of rest) {
          if (taken.has(w) || !kind.test(SondeNotation.clean(w.t))) continue;
          const list = near(w).filter((m) => !m.own.some((o) => OPTION.test(o.t)) && !(kind === OFF && behind(w, m)))
            .map((m) => [Math.min(apart(w, m), ...m.own.filter((o) => !OFF.test(o.t) && !o.line).map((o) => apart(w, o))), m]).sort((a, b) => a[0] - b[0]);
          if (!list.length) continue;
          // Écrite à la suite du repère ou de la valeur, sur la même ligne : elle est à cette pièce.
          const beside = list.filter(([, m]) => [m, ...m.own].some((o) => Math.abs(o.y - w.y) < 0.25 * w.s && Math.max(w.x - o.x - o.w, o.x - w.x - w.w) < 1.2 * w.s));
          if (beside.length === 1) { beside[0][1].own.push(Object.assign(w, { way: 0 })); continue; }
          const [[d, m], other] = list;
          if (kind === SondeNotation.MAYBE ? d > 1.6 * m.s : d > 2.2 * m.s && (d > 4 * m.s || (other && other[0] < d * 2))) continue;
          if (other && other[0] < d * 1.25 + 0.1 * w.s) continue;
          m.own.push(Object.assign(w, { way: 0 }));
        }
      }
      // « NOSTUFF » à mi-chemin de deux pièces : les mentions sûres de la page montrent de quel
      // côté elles s'écrivent ici.
      const sure = marks.flatMap((m) => m.own.filter((o) => OFF.test(o.t)).map((o) => ({ o, kind: m.kind, x: (o.x - m.x) / m.s, y: (o.y - m.y) / m.s })));
      const known = new Set(sure.map((v) => v.o));
      for (const w of sure.length > 1 ? rest : []) {
        if (known.has(w) || !OFF.test(w.t)) continue;
        const list = near(w).filter((m) => !m.own.some((o) => OFF.test(o.t) || OPTION.test(o.t)))
          .map((m) => [sure.filter((v) => v.kind === m.kind && Math.abs((w.x - m.x) / m.s - v.x) < 0.5 && Math.abs((w.y - m.y) / m.s - v.y) < 0.25).length, m]).filter((x) => x[0]);
        if (list.length === 1 && list[0][0] > 1) list[0][1].own.push(Object.assign(w, { way: 0 }));
      }
      for (const m of marks) {
        if (m.lost) continue;
        const spec = specOf(board.partByName.get(m.ref), m, page + 1, tiny);
        const old = found.get(m.ref);
        if (spec && (!old || spec.rank > old.rank)) found.set(m.ref, spec);
      }
    });
    settle(found, sheets);
    return found;
  }

  // Trois repères du même type et plus, l'un sous l'autre, à intervalles réguliers.
  function columns(marks) {
    const groups = [];
    for (const m of marks) {
      const type = m.t.replace(/\d.*$/, '');
      const g = groups.find((x) => x.type === type && Math.abs(x[0].x - m.x) < 1.5 * m.s);
      if (g) g.push(m);
      else groups.push(Object.assign([m], { type }));
    }
    return groups.filter((g) => g.length > 2).map((g) => g.sort((a, b) => a.y - b.y));
  }

  // Le texte d'une pièce est d'un seul côté de son repère : un mot loin de l'autre côté est
  // celui de la pièce voisine.
  function behind(w, m) {
    const side = Math.sign(w.y - m.y);
    const text = m.own.filter((o) => !o.line && Math.abs(o.y - m.y) > 0.3 * m.s);
    return Math.abs(w.y - m.y) > 1.9 * m.s && text.length > 0 && text.every((o) => Math.sign(o.y - m.y) === -side);
  }

  // Une marque comme « DY » ou « @ » ne veut dire « non montée » que si ce schéma l'emploie
  // vraiment ainsi : au moins trois fois, presque toujours contre une pièce, et pas pour la moitié
  // des composants. Sinon elle est oubliée. Un mot entier, comme « EMPTY », demande moins de preuves.
  function settle(found, sheets) {
    const seen = new Map();
    for (const { rest } of sheets) for (const w of rest) { const t = SondeNotation.clean(w.t); if (SondeNotation.MAYBE.test(t)) seen.set(t, (seen.get(t) || 0) + 1); }
    const used = new Map();
    for (const s of found.values()) if (typeof s.off === 'string') used.set(s.off, (used.get(s.off) || 0) + 1);
    for (const s of found.values()) {
      if (typeof s.off !== 'string') continue;
      const n = used.get(s.off);
      if (n * 2 < found.size && (s.glued || (n >= 3 && n >= (/^[A-Z]{4,}$/.test(s.off) ? 0.3 : 0.6) * seen.get(s.off)))) s.off = true;
      else delete s.off;
      delete s.glued;
    }
  }

  function specOf(part, mark, page, tiny) {
    let kind = kindOf(part);
    const [a, b] = part.pins;
    let pitch = part.pins.length === 2 ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    if (kind === 'l' && part.pins.length <= 4) for (const p of part.pins) for (const q of part.pins) pitch = Math.max(pitch, Math.hypot(p.x - q.x, p.y - q.y));
    const spec = { page, rank: 0 };
    // Un texte qui dit tout. Il dit aussi la nature de la pièce : « 0_0805_5% » à la place d'une
    // bobine est une résistance, et un repère inconnu porteur de « 10U_0603 » un condensateur.
    const full = (k) => mark.own.map((w) => [w, w.kinds && w.kinds.includes(k) && SondeNotation.read(k, w.t)]).filter((x) => x[1]).sort((p, q) => !!q[0].paired - !!p[0].paired || q[0].s - p[0].s || apart(p[0], mark) - apart(q[0], mark));
    let [whole] = 'rcl'.includes(kind) ? full(kind) : [];
    if (!whole && 'rclx'.includes(kind) && part.pins.length <= 4) {
      const other = ['c', 'l', 'r'].find((k) => k !== kind && full(k).length);
      if (other) { spec.kind = kind = other; [whole] = full(other); }
    }
    if (whole) {
      const [, r] = whole;
      spec.value = r.value;
      if (r.volt) spec.volt = r.volt;
      if (r.type && kind === 'c') spec.type = r.type;
      if (r.option) spec.option = r.option;
      if (r.off) Object.assign(spec, { off: r.off, glued: true });
      const code = pitch ? r.codes.find((c) => sizeOf(c, pitch)) : r.codes[0];
      if (code) spec.box = code;
      if (code && pitch) spec.size = sizeOf(code, pitch).map(Math.round);
      if (r.codes.length && !code) spec.clash = r.codes[0];
    }
    // « 1 » ou « 2 » n'est une valeur que s'il est écrit plus grand que les numéros de broche,
    // et « 201 » ou « 402 », écrit en petit, est un boîtier.
    const values = mark.own.filter((w) => w.s > mark.s * 0.5 && valueOf(kind, w.t) && !CODE.test(w.t) && !(w.said && BARE.test(w.t)) && !(/^[1-4]$/.test(w.t) && !w.line && (w.pin || w.s < tiny * 1.15)) && !(/^\d{3,4}$/.test(w.t) && w.s < mark.s * 0.75 && sizeOf(w.t, pitch))).sort((p, q) => !!(q.paired || q.line) - !!(p.paired || p.line) || q.s - p.s || apart(p, mark) - apart(q, mark));
    if (values.length && !spec.value) spec.value = valueOf(kind, values[0].t);
    for (const w of mark.own) {
      const t = w.t;
      if (whole && w === whole[0]) continue;
      if (values.includes(w) && !PACKAGE.test(t)) continue;
      const plain = SondeNotation.clean(t);
      if (OFF.test(plain)) { spec.off = true; continue; }
      if (SondeNotation.MAYBE.test(plain)) { spec.off = spec.off || plain; continue; }
      if (OPTION.test(plain)) { spec.option = spec.option || plain.replace(/^@|@$/g, ''); continue; }
      if (!'rcl'.includes(kind) && /^(\*|X_)[A-Z0-9]{3}/.test(plain)) { Object.assign(spec, { off: spec.off || (plain[0] === '*' ? '*' : 'X_'), glued: true }); if (!spec.value) spec.value = t.replace(/^(\*|X_)/i, ''); continue; }
      if (kind === 'x' && !spec.ring && part.pins.length <= 4 && ringOf(t)) { spec.ring = ringOf(t); spec.box = t; continue; }
      if (pitch && !spec.size && PACKAGE.test(t) && (!/^\d+$/.test(t) || w.s < mark.s * 0.9)) {
        const size = sizeOf(t, pitch);
        if (size) { spec.size = size.map(Math.round); spec.box = t; continue; }
      }
      if (!spec.box && !pitch && !/^\d/.test(t) && PACKAGE.test(t)) { spec.box = t; continue; }
      if (kind === 'c' && !spec.type && TYPE.test(t)) { spec.type = t; continue; }
      if (kind === 'c' && !spec.volt && /^\d+(\.\d+)?K?V$/.test(t)) { spec.volt = t.replace('K', 'k').replace(/k?V/, ' $&').replace('.', ','); continue; }
      if (!spec.value && w.way && 'uqd'.includes(kind) && /^(?=.*\d)(?=.*[A-Z])[A-Z0-9][A-Z0-9+/.-]{4,}$/.test(t) && !/^\d{3}S\d+$|^SYM|^\d+(MHZ|V|A|MA)$/.test(t) && !PACKAGE.test(t)) spec.value = t;
    }
    spec.rank = (whole ? 4 : 0) + (spec.value ? 4 : 0) + (spec.box ? 2 : 0) + (spec.type ? 1 : 0) + (spec.off ? 1 : 0);
    return spec.rank ? spec : null;
  }

  // Ce qui est gardé avec la carte : un objet simple, repère → description.
  function gather(pages, board) {
    const parts = {};
    for (const [name, { rank, ...spec }] of match(pages, board)) parts[name] = spec;
    return parts;
  }

  // Tensions écrites à côté du nom des lignes (« VOLTAGE=1.8V »). Une seule par texte, au nom le
  // plus proche ; écartée si le nom de la ligne dit clairement autre chose. Rend { ligne: volts }.
  function rails(pages, board) {
    const names = new Set(board.nets.filter((n) => n.kind === 'pwr').map((n) => n.name));
    const votes = new Map();
    for (const page of pages) {
      const labels = page.filter((t) => names.has(t.t));
      for (const v of page) {
        const m = /^VOLTAGE=(\d+(?:\.\d+)?)V?$/.exec(v.t);
        if (!m || !(+m[1] > 0)) continue;
        let best = null;
        for (const t of labels) {
          const [dx, dy] = [Math.abs(t.x - v.x) / v.s, Math.abs(t.y - v.y) / v.s];
          if (dy > (dx > 1.6 ? 1.7 : 3.4) || dx > 3) continue;
          const d = Math.hypot(dx / 2, dy);
          if (!best || d < best.d) best = { d, name: t.t };
        }
        if (!best) continue;
        const said = SondeBench.nameVolts(best.name);
        if (said !== null && Math.abs(said - m[1]) > said * 0.12 + 0.02) continue;
        votes.set(best.name, (votes.get(best.name) || []).concat(+m[1]));
      }
    }
    const out = {};
    for (const [name, list] of votes) if (list.every((v) => v === list[0])) out[name] = list[0];
    return out;
  }

  // Un schéma ne vaut que pour sa carte : il doit nommer une bonne part de ses composants.
  function trusted(parts, board) {
    const real = board.parts.filter((p) => /^[A-Z]+\d/.test(p.name) && 'rclqud'.includes(SondeBoard.family(p)));
    return real.length > 0 && real.filter((p) => parts[p.name]).length >= Math.max(3, real.length * 0.4);
  }

  /* Les pièces semblables d'une carte se confirment entre elles : même famille, même écart de
   * broches, donc même empreinte. Quand le schéma donne la taille de presque toutes, celles dont
   * il ne dit rien la prennent (spec.like = nombre de semblables). Une pièce dont la taille
   * contredit toutes ses semblables est gardée, mais signalée (spec.odd). */
  function alike(board, parts) {
    const own = (name) => (Object.prototype.hasOwnProperty.call(parts, name) ? parts[name] : null);
    const out = new Map(board.parts.map((p) => [p, own(p.name) && { ...own(p.name) }]));
    const groups = new Map();
    for (const part of board.parts) {
      if (part.pins.length !== 2) continue;
      const spec = out.get(part);
      const kind = (spec && spec.kind) || kindOf(part);
      if (!'rcl'.includes(kind)) continue;
      const [a, b] = part.pins;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const key = kind + Math.round(d);
      if (!groups.has(key)) groups.set(key, { kind, d: Math.round(d), list: [] });
      groups.get(key).list.push(part);
    }
    for (const g of groups.values()) {
      const peers = [-1, 0, 1].flatMap((i) => (groups.get(g.kind + (g.d + i)) || { list: [] }).list);
      const votes = new Map();
      let n = 0;
      for (const p of peers) {
        const s = out.get(p);
        if (!s || !s.size || s.like) continue;
        const key = s.size.join('x') + (BLOCK.test(s.type || '') ? ' bloc' : '');
        votes.set(key, (votes.get(key) || []).concat(s));
        n++;
      }
      const [top] = [...votes.values()].sort((a, b) => b.length - a.length);
      if (!top || top.length < 5 || top.length < n * 0.95) continue;
      const near = (s) => s.every((v, i) => Math.abs(v - top[0].size[i]) <= top[0].size[i] * 0.15);
      for (const part of g.list) {
        const spec = out.get(part);
        if (spec && spec.size) { if (!near(spec.size) && top.length >= 20) spec.odd = top[0].size; continue; }
        const more = { size: top[0].size, like: top.length };
        if (!(spec && spec.type) && BLOCK.test(top[0].type || '')) more.type = top[0].type;
        out.set(part, Object.assign(spec || {}, more));
      }
    }
    return out;
  }
  const BLOCK = /TANT|POLY/;

  /* Ce qui, sur la vue réaliste, n'est pas prouvé par le schéma. Rend pour chaque composant
   * dessiné d'après une taille : 'plan' (écrite), 'like' (déduite), ou la raison du doute. */
  function proof(part) {
    const spec = part.spec || {};
    if (part.auto) return 'fix';
    if (part.real) return 'file';
    if (spec.clash) return `le schéma écrit ${spec.clash}, impossible avec l’écart de ses broches`;
    if (spec.odd) return 'sa taille ne ressemble pas à celle des pièces de même empreinte';
    if (spec.like) return 'like';
    if (spec.size || spec.ring) return 'plan';
    return part.pins.length === 2 && 'rcl'.includes(SondeBoard.family(part)) ? 'taille estimée, absente du schéma' : '';
  }

  function apply(board, parts) {
    let moved = false;
    const specs = alike(board, parts);
    for (const part of board.parts) {
      const spec = specs.get(part) || null;
      // Une bobine remplacée par une résistance, un repère inconnu : le schéma dit la vraie nature.
      if (!part.named) part.named = kindOf(part);
      part.family = (spec && spec.kind) || part.named;
      part.spec = spec;
      part.absent = !!(spec && spec.off) || part.unfit;
      if (spec && spec.value && (!part.value || part.fromPlan)) {
        part.value = [spec.value, spec.volt].filter(Boolean).join(' ');
        part.fromPlan = true;
      }
      if (spec && spec.size && !part.real && part.pins.length <= 4) {
        SondeBoard.resize(part, spec.size);
        moved = true;
      }
      if (spec && spec.ring && !part.real) {
        const pin = part.pins.reduce((a, b) => (b.r > a.r ? b : a));
        SondeBoard.resize(part, [spec.ring.size[0], spec.ring.size[0]], [pin.x, pin.y]);
        moved = true;
      }
    }
    if (moved) SondeGeo.index(board);
    board.planned = true;
    SondeReal.forget(board);
  }

  // -------------------------------------------------- corrections à la main

  /* Ce que l'utilisateur corrige l'emporte sur le fichier et sur le schéma. fixes : nom de pièce →
   * { kind : famille, size : [longueur, largeur] en millièmes de pouce, fit : 'oui' ou 'non' }.
   * L'état trouvé par M9T reste dans part.auto, pour pouvoir y revenir. */
  const KEPT = ['family', 'absent', 'size', 'box', 'extent', 'frame', 'label'];
  function correct(board, fixes) {
    let moved = false;
    for (const part of board.parts) {
      const fix = Object.prototype.hasOwnProperty.call(fixes, part.name) ? readFix(fixes[part.name]) : null;
      if (!fix && !part.auto) continue;
      moved = true;
      if (part.auto) {
        for (const k of KEPT) part[k] = part.auto[k];
        part.pins.forEach((p, i) => { p.r = part.auto.radii[i]; });
        part.auto = null;
      }
      if (!fix) continue;
      SondeBoard.family(part);
      part.auto = Object.fromEntries(KEPT.map((k) => [k, part[k]]));
      part.auto.radii = part.pins.map((p) => p.r);
      if (fix.kind) part.family = fix.kind;
      if (fix.fit) part.absent = fix.fit === 'non';
      if (fix.size && sizable(part)) SondeBoard.resize(part, fix.size);
    }
    if (!moved) return;
    SondeGeo.index(board);
    SondeReal.forget(board);
  }
  const sizable = (part) => part.pins.length >= 2 && part.pins.length <= 4 && !part.real && !part.shape;

  // Une correction relue d'un fichier : rien d'autre que ce qui est attendu n'en sort.
  function readFix(from) {
    if (!from || typeof from !== 'object') return null;
    const out = {};
    if (typeof from.kind === 'string' && Object.prototype.hasOwnProperty.call(SondeBoard.FAMILIES, from.kind)) out.kind = from.kind;
    if (from.fit === 'oui' || from.fit === 'non') out.fit = from.fit;
    if (Array.isArray(from.size) && from.size.length === 2 && from.size.every((v) => Number.isFinite(v) && v >= 5 && v <= 4000)) out.size = [Math.max(...from.size), Math.min(...from.size)];
    return Object.keys(out).length ? out : null;
  }

  // Longueur et largeur d'une pièce, telles que M9T les a trouvées ou telles qu'elles sont affichées.
  function dims(part, auto) {
    const from = (auto && part.auto) || part;
    if (from.size) return from.size;
    const [a, b, , d] = from.box;
    const sides = [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(d[0] - a[0], d[1] - a[1])];
    return [Math.max(...sides), Math.min(...sides)];
  }

  // Les pièces de même empreinte : même famille pour M9T, même nombre et même écart de broches.
  function twins(board, part) {
    const kind = (p) => (p.auto || p).family || SondeBoard.family(p);
    const gaps = (p) => p.pins.map((q) => Math.hypot(q.x - p.pins[0].x, q.y - p.pins[0].y)).sort((a, b) => a - b);
    if (part.pins.length < 2) return [];
    const own = gaps(part);
    return board.parts.filter((p) => p !== part && p.pins.length === own.length && kind(p) === kind(part) && gaps(p).every((g, i) => Math.abs(g - own[i]) <= 1.5));
  }

  // À augmenter quand la lecture change : les schémas déjà lus le sont alors une nouvelle fois.
  const VERSION = 4;
  return { VERSION, open, named, words, match, gather, rails, trusted, alike, apply, proof, sizeOf, correct, readFix, dims, twins, sizable };
})();
