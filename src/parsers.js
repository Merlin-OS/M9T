/* Lecture des fichiers boardview.
 *
 * Chaque lecteur renvoie le même objet brut :
 *   { format, unit, parts, pins, nails, segs, traces, vias, flat, log, expected }
 * Coordonnées en mils (millièmes de pouce), axe Y vers le haut, vu de dessus.
 * Côtés : 'T' dessus, 'B' dessous, 'O' les deux.
 * traces : par net, à plat, [x1, y1, x2, y2, couche, largeur] ; vias : [x, y, couche].
 * couche : 1 dessus, 2 dessous, 3 les deux, 0 couche interne ; largeur 0 = inconnue.
 *
 * Une donnée illisible n'est jamais remplacée par zéro : elle est écartée et
 * notée dans log, que la vérification de la carte présente à l'utilisateur.
 */
var SondeParsers = (function () {
  'use strict';

  class BoardError extends Error {}

  // Le fichier est chiffré : il faut la clé de l'utilisateur.
  class KeyError extends BoardError {
    constructor(kind, wrong) {
      super(wrong ? 'La clé ne correspond pas à ce fichier.' : 'Ce fichier est chiffré.');
      this.kind = kind;
      this.wrong = wrong;
    }
  }

  const MM = 1000 / 25.4;

  // ---------------------------------------------------------------- outils

  function decodeText(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      try {
        // Le chinois va par paires d'octets hauts ; des octets hauts tous isolés sont du Windows occidental (µ, é).
        const alone = !bytes.some((b, i) => b > 0x7f && bytes[i + 1] > 0x7f);
        return new TextDecoder(alone ? 'windows-1252' : 'gb18030').decode(bytes);
      } catch (e2) {
        return latin1(bytes);
      }
    }
  }

  function latin1(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      out.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
    }
    return out.join('');
  }

  const linesOf = (text) => text.split(/\r\n|\n\r|\n|\r/);
  const words = (line) => line.trim().split(/\s+/);

  function num(s) {
    const v = parseFloat(String(s).replace(',', '.'));
    return Number.isFinite(v) ? v : 0;
  }

  function int(s) {
    const v = parseInt(s, 10);
    return Number.isFinite(v) ? v : 0;
  }
  // Une coordonnée : NaN si le texte n'est pas entièrement un nombre.
  const coord = (s) => (/^[-+]?(\d+[.,]?\d*|[.,]\d+)(e[-+]?\d+)?$/i.test(s || '') ? parseFloat(s.replace(',', '.')) : NaN);

  function emptyRaw(format) {
    return { format, unit: 1, parts: [], pins: [], nails: [], segs: [], traces: new Map(), vias: new Map(), flat: false, layered: false, log: new Map(), expected: {} };
  }

  // Garde la trace d'une donnée écartée ou douteuse.
  function note(raw, code, what) {
    if (!raw.log.has(code)) raw.log.set(code, { n: 0, items: [] });
    const entry = raw.log.get(code);
    entry.n++;
    if (what && entry.items.length < 200) entry.items.push(String(what));
  }

  function polyline(points, close) {
    const segs = [];
    for (let i = 1; i < points.length; i++) {
      segs.push([points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]]);
    }
    if (close && points.length > 2) {
      const a = points[points.length - 1];
      const b = points[0];
      if (a[0] !== b[0] || a[1] !== b[1]) segs.push([a[0], a[1], b[0], b[1]]);
    }
    return segs;
  }

  function arcSegs(x1, y1, x2, y2, cx, cy) {
    const r = Math.hypot(x1 - cx, y1 - cy);
    const a0 = Math.atan2(y1 - cy, x1 - cx);
    let a1 = Math.atan2(y2 - cy, x2 - cx);
    if (a1 <= a0) a1 += Math.PI * 2;
    const n = Math.max(4, Math.ceil((a1 - a0) / (Math.PI / 18)));
    const pts = [[x1, y1]];
    for (let i = 1; i < n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    pts.push([x2, y2]);
    return polyline(pts, false);
  }

  // Décompression zlib. Écrite ici pour rester sans dépendance et accepter
  // des octets en trop après la fin du flux.
  const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  const INFLATE_LIMIT = 256 * 1024 * 1024;

  function huffman(lengths) {
    const count = new Uint16Array(16);
    for (const l of lengths) count[l]++;
    count[0] = 0;
    const offs = new Uint16Array(16);
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    const symbols = new Uint16Array(lengths.length);
    for (let s = 0; s < lengths.length; s++) if (lengths[s]) symbols[offs[lengths[s]]++] = s;
    return { count, symbols };
  }

  // bare : sans l'en-tête zlib de deux octets, comme dans les .zip et les .gz.
  function inflate(src, pos, bare) {
    const bad = () => new BoardError('Le contenu compressé du fichier est abîmé.');
    if (!bare) {
      if ((src[pos] & 15) !== 8 || ((src[pos] << 8) | src[pos + 1]) % 31 !== 0) throw bad();
      pos += 2;
    }
    let out = new Uint8Array(Math.max(65536, src.length * 4));
    let op = 0;
    let buf = 0;
    let cnt = 0;

    function bits(n) {
      while (cnt < n) {
        if (pos >= src.length) throw bad();
        buf |= src[pos++] << cnt;
        cnt += 8;
      }
      const v = buf & ((1 << n) - 1);
      buf >>>= n;
      cnt -= n;
      return v;
    }
    function room(n) {
      if (op + n <= out.length) return;
      if (op + n > INFLATE_LIMIT) throw new BoardError('Le fichier est trop gros une fois décompressé.');
      const bigger = new Uint8Array(Math.max(out.length * 2, op + n));
      bigger.set(out);
      out = bigger;
    }
    function symbol(h) {
      let code = 0;
      let first = 0;
      let index = 0;
      for (let len = 1; len < 16; len++) {
        code |= bits(1);
        const c = h.count[len];
        if (code - c < first) return h.symbols[index + (code - first)];
        index += c;
        first = (first + c) << 1;
        code <<= 1;
      }
      throw bad();
    }

    let last = 0;
    while (!last) {
      last = bits(1);
      const type = bits(2);
      if (type === 0) {
        buf = 0;
        cnt = 0;
        const len = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        if (pos + len > src.length) throw bad();
        room(len);
        out.set(src.subarray(pos, pos + len), op);
        op += len;
        pos += len;
        continue;
      }
      if (type === 3) throw bad();
      let lit;
      let dist;
      if (type === 1) {
        const l = new Uint8Array(288);
        l.fill(8, 0, 144);
        l.fill(9, 144, 256);
        l.fill(7, 256, 280);
        l.fill(8, 280, 288);
        lit = huffman(l);
        dist = huffman(new Uint8Array(30).fill(5));
      } else {
        const nl = bits(5) + 257;
        const nd = bits(5) + 1;
        const nc = bits(4) + 4;
        const cl = new Uint8Array(19);
        for (let i = 0; i < nc; i++) cl[CL_ORDER[i]] = bits(3);
        const ch = huffman(cl);
        const l = new Uint8Array(nl + nd);
        for (let i = 0; i < nl + nd; ) {
          const s = symbol(ch);
          if (s < 16) {
            l[i++] = s;
            continue;
          }
          let prev = 0;
          let rep;
          if (s === 16) {
            if (!i) throw bad();
            prev = l[i - 1];
            rep = 3 + bits(2);
          } else rep = s === 17 ? 3 + bits(3) : 11 + bits(7);
          if (i + rep > nl + nd) throw bad();
          while (rep--) l[i++] = prev;
        }
        lit = huffman(l.subarray(0, nl));
        dist = huffman(l.subarray(nl));
      }
      for (;;) {
        const s = symbol(lit);
        if (s === 256) break;
        if (s < 256) {
          room(1);
          out[op++] = s;
          continue;
        }
        if (s > 285) throw bad();
        const len = LEN_BASE[s - 257] + bits(LEN_EXTRA[s - 257]);
        const ds = symbol(dist);
        if (ds > 29) throw bad();
        const d = DIST_BASE[ds] + bits(DIST_EXTRA[ds]);
        if (d > op) throw bad();
        room(len);
        for (let i = 0; i < len; i++, op++) out[op] = out[op - d];
      }
    }
    return out.subarray(0, op);
  }

  // ------------------------------------------------------------------ .brd

  const BRD_MAGIC = [0x23, 0xe2, 0x63, 0x28];

  function parseBRD(bytes) {
    let data = bytes;
    if (BRD_MAGIC.every((b, i) => bytes[i] === b)) {
      data = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) {
        const c = bytes[i];
        data[i] = c === 13 || c === 10 || c === 0 ? c : ~(((c >> 6) & 3) | (c << 2)) & 0xff;
      }
    }
    const raw = emptyRaw('BRD');
    const outline = [];
    const heads = {
      'str_length:': 1, 'var_data:': 2, 'format:': 3,
      'parts:': 4, 'pins1:': 4, 'pins:': 5, 'pins2:': 5, 'nails:': 6,
    };
    let block = 0;
    for (const line of linesOf(decodeText(data))) {
      const t = line.trim();
      if (!t || t === '\0') continue;
      const head = heads[t.toLowerCase()];
      if (head) {
        block = head;
        continue;
      }
      const w = words(t);
      // Un nom de net peut contenir des espaces : il va jusqu'au bout de la ligne.
      const rest = w.slice(4).join(' ');
      if (block === 2) raw.expected = { outline: int(w[0]), parts: int(w[1]), pins: int(w[2]), nails: int(w[3]) };
      else if (block === 3) outline.push([coord(w[0]), coord(w[1])]);
      else if (block === 4) {
        const k = int(w[1]);
        raw.parts.push({
          name: w[0],
          mount: k & 0xc ? 'smd' : 'th',
          side: k === 1 || (k >= 4 && k < 8) ? 'T' : k === 2 || k >= 8 ? 'B' : 'O',
        });
      } else if (block === 5) {
        raw.pins.push({ x: coord(w[0]), y: coord(w[1]), probe: int(w[2]), part: int(w[3]) - 1, net: rest });
      } else if (block === 6) {
        raw.nails.push({ probe: int(w[0]), x: coord(w[1]), y: coord(w[2]), side: int(w[3]) === 1 ? 'T' : 'B', net: rest });
      }
    }
    // Certaines variantes ne donnent le net que par le numéro de clou de test.
    const byProbe = new Map(raw.nails.map((n) => [n.probe, n.net]));
    for (const p of raw.pins) if (!p.net) p.net = byProbe.get(p.probe) || '';
    raw.read = { outline: outline.length };
    raw.segs = polyline(outline, true);
    return raw;
  }

  // ----------------------------------------------------------------- .brd2

  // Chaque face est normalement écrite vue de son propre côté : le dessous a son
  // axe Y retourné (y = hauteur - y). Quelques exports l'écrivent déjà vu à
  // travers la carte. Les vias départagent : leurs deux bouts portent le même
  // net au même endroit.
  function bottomFrame(raw, height) {
    const top = new Map();
    const low = [];
    for (const p of raw.pins.concat(raw.nails)) {
      if (!p.net || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      if (p.side === 'T') {
        const id = p.net + '\u0001' + Math.round(p.x);
        if (!top.has(id)) top.set(id, []);
        top.get(id).push(p.y);
      } else if (p.side === 'B') low.push(p);
    }
    const axes = new Map();
    let straight = 0;
    let turned = 0;
    for (const p of low) {
      const near = [];
      for (const d of [-1, 0, 1]) near.push(...(top.get(p.net + '\u0001' + (Math.round(p.x) + d)) || []));
      if (near.length > 400) continue;
      if (near.some((y) => Math.abs(y - p.y) <= 1)) straight++;
      if (near.some((y) => Math.abs(y - (height - p.y)) <= 1)) turned++;
      for (const y of near) axes.set(Math.round(y + p.y), (axes.get(Math.round(y + p.y)) || 0) + 1);
    }
    const [axis, votes] = [...axes].sort((a, b) => b[1] - a[1])[0] || [0, 0];
    return { straight, turned, axis, votes };
  }

  // Les .brd2 tirés de KiCad comptent le texte imprimé dans la taille du composant :
  // le cadre est trop grand et décalé. La preuve : une résistance ou un condensateur a ses
  // deux broches au milieu de son corps, et ici le cadre n'est pas centré sur elles.
  function trimText(raw) {
    const pins = raw.parts.map(() => []);
    for (const p of raw.pins) if (pins[p.part] && Number.isFinite(p.x) && Number.isFinite(p.y)) pins[p.part].push(p);
    const list = [];
    let pairs = 0;
    let off = 0;
    raw.parts.forEach((part, i) => {
      if (pins[i].length < 2 || !part.frame.every(Number.isFinite)) return;
      const xs = pins[i].map((p) => p.x);
      const ys = pins[i].map((p) => p.y);
      const f = part.frame;
      const box = [Math.min(f[0], f[2]), Math.min(f[1], f[3]), Math.max(f[0], f[2]), Math.max(f[1], f[3])];
      const core = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const gap = [core[0] - box[0], core[1] - box[1], box[2] - core[2], box[3] - core[3]];
      if (gap.some((g) => g < 0)) return;
      list.push({ part, core, gap, two: xs.length === 2 });
      if (xs.length === 2 && /^[RC]\d/i.test(part.name)) {
        pairs++;
        if (Math.abs(gap[0] - gap[2]) > 4 || Math.abs(gap[1] - gap[3]) > 4) off++;
      }
    });
    if (off < 5 || off < pairs * 0.3) return;
    let done = 0;
    for (const { part, core, gap, two } of list) {
      // Un connecteur dépasse souvent d'un seul côté : son cadre reste celui du fichier.
      if (!/^(R|C|L|FB|D|Q|U|Y|F)\d/i.test(part.name)) continue;
      const fit = [0, 1].map((k) => {
        const [a, b] = [gap[k], gap[k + 2]];
        if (Math.abs(a - b) > 400) return [a, b]; // trop pour du texte : c'est la forme de la pièce
        const span = core[k + 2] - core[k];
        const least = two && span > 1 ? Math.min(a, b, span * 0.5 + 10) : Math.min(a, b);
        return [least, least];
      });
      // Une résistance ou une ferrite n'est jamais plus large que longue.
      if (two && /^(R|FB)\d/i.test(part.name)) {
        const spans = [core[2] - core[0], core[3] - core[1]];
        const k = spans[0] < spans[1] ? 0 : 1;
        if (spans[k] < 2) fit[k] = fit[k].map((g) => Math.min(g, spans[1 - k] * 0.5 + 10));
      }
      if (fit[0][0] === gap[0] && fit[0][1] === gap[2] && fit[1][0] === gap[1] && fit[1][1] === gap[3]) continue;
      part.frame = [core[0] - fit[0][0], core[1] - fit[1][0], core[2] + fit[0][1], core[3] + fit[1][1]];
      done++;
    }
    if (done) note(raw, 'box-text', done + ' composants');
  }

  function parseBRD2(text) {
    const raw = emptyRaw('BRD2');
    const nets = new Map();
    const outline = [];
    let block = '';
    let height = 0;
    const count = { BRDOUT: 'outline', PARTS: 'parts', PINS: 'pins', NAILS: 'nails' };
    const side = (s) => (s === '1' ? 'T' : s === '2' ? 'B' : 'O');
    const net = (id) => {
      if (nets.has(id)) return nets.get(id);
      if (id !== undefined && id !== '0') note(raw, 'net-unknown', 'net n° ' + id);
      return '';
    };
    for (const line of linesOf(text)) {
      const t = line.trim();
      if (!t) continue;
      const m = /^(BRDOUT|NETS|PARTS|PINS|NAILS):\s*(.*)$/.exec(t);
      if (m) {
        block = m[1];
        const head = words(m[2]);
        if (count[block]) raw.expected[count[block]] = int(head[0]);
        if (block === 'BRDOUT') height = int(head[2]);
        continue;
      }
      const w = words(t);
      if (block === 'BRDOUT') outline.push([coord(w[0]), coord(w[1])]);
      else if (block === 'NETS') nets.set(w[0], w.slice(1).join(' '));
      else if (block === 'PARTS') raw.parts.push({ name: w[0], frame: w.slice(1, 5).map(coord), first: int(w[5]), side: side(w[6]), mount: 'smd' });
      else if (block === 'PINS') raw.pins.push({ x: coord(w[0]), y: coord(w[1]), net: net(w[2]), side: side(w[3]), part: -1 });
      else if (block === 'NAILS') raw.nails.push({ probe: int(w[0]), x: coord(w[1]), y: coord(w[2]), net: net(w[3]), side: w[4] === '1' ? 'T' : 'B' });
    }

    const frame = bottomFrame(raw, height);
    if (!height) {
      const ys = raw.pins.map((p) => p.y).filter(Number.isFinite);
      height = frame.votes >= 5 ? frame.axis : ys.reduce((a, b) => Math.max(a, b), 0);
      note(raw, frame.votes >= 5 ? 'axis-found' : 'axis-guess', 'axe à ' + height + ' mils');
    }
    if (frame.straight >= 8 && frame.straight > 3 * frame.turned) note(raw, 'bottom-straight', frame.straight + ' vias superposés');
    else {
      for (const p of raw.pins.concat(raw.nails)) if (p.side !== 'T') p.y = height - p.y;
      for (const p of raw.parts) if (p.side === 'B') p.frame = [p.frame[0], height - p.frame[1], p.frame[2], height - p.frame[3]];
    }

    raw.parts.forEach((part, i) => {
      const end = i + 1 < raw.parts.length ? raw.parts[i + 1].first : raw.pins.length;
      let through = end > part.first;
      for (let k = part.first; k < end && k < raw.pins.length; k++) {
        raw.pins[k].part = i;
        if (raw.pins[k].side === part.side && part.side !== 'O') through = false;
      }
      if (through) {
        part.mount = 'th';
        part.side = 'O';
      }
    });
    trimText(raw);
    raw.parts.forEach((part) => {
      const [x0, y0, x1, y1] = part.frame;
      if (part.frame.every(Number.isFinite) && x0 !== x1 && y0 !== y1) part.body = [x0, y0, x1, y0, x1, y0, x1, y1, x1, y1, x0, y1, x0, y1, x0, y0];
      delete part.frame;
      delete part.first;
    });
    raw.read = { outline: outline.length };
    raw.segs = polyline(outline, true);
    return raw;
  }

  // ------------------------------------------------------------------ .bdv

  function decodeBDV(bytes) {
    const out = new Uint8Array(bytes.length);
    let key = 0xa0;
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes[i];
      if (c === 13 && bytes[i + 1] === 10) key++;
      out[i] = c === 13 || c === 10 || c === 0 ? c : (key - c) & 0xff;
      if (key > 285) key = 159;
    }
    return out;
  }

  // Les outils ICT livrent la même carte en un seul .bdv, ou en fichiers .asc
  // séparés. Le titre imprimé en tête dit de quelle partie il s'agit.
  function ascSection(text) {
    const head = text.slice(0, 3000);
    if (/Board Outline Contour/i.test(head)) return 'format';
    if (/Test Fixture Nails/i.test(head)) return 'nails';
    if (/Part Pins List/i.test(head)) return 'pins';
    if (/Net Listing/i.test(head)) return 'nets';
    if (/Parts List/i.test(head)) return 'parts';
    if (/^\s*Part\s+\S+\s+\([TB]\)/m.test(head)) return 'pins';
    if (/^\s*\$\d+\s+-?[\d.]+\s+-?[\d.]+/m.test(head)) return 'nails';
    return '';
  }

  // Réunit les fichiers .asc d'une carte en un seul texte.
  function joinASC(files) {
    const order = ['format', 'pins', 'nails', 'parts', 'nets'];
    const out = [];
    for (const bytes of files) {
      const text = decodeText(bytes);
      if (/^\s*\*PADS/i.test(text)) throw new BoardError('Ce .asc vient de PADS, un logiciel de conception. Ce n’est pas un boardview.');
      const name = ascSection(text);
      if (name) out[order.indexOf(name)] = '<<' + name + '.asc>>\r\n' + text + '\r\n';
      else if (!text.includes('<<format.asc>>')) throw new BoardError('Un de ces fichiers .asc n’est pas reconnu. Sonde attend format.asc, pins.asc et nails.asc.');
      else return text;
    }
    const all = out.join('');
    if (!all.includes('<<pins.asc>>')) throw new BoardError('Il manque pins.asc, qui contient les composants. Dépose tous les fichiers .asc de la carte en même temps.');
    return all;
  }

  function parseBDV(text) {
    const raw = emptyRaw('BDV');
    raw.unit = 1000;
    const outline = [];
    const placed = new Map();
    let block = '';
    let lost = false;
    for (const line of linesOf(text)) {
      const t = line.trim();
      if (!t) continue;
      const m = /^<<(\w+)\.asc>>$/i.exec(t);
      if (m) {
        block = m[1].toLowerCase();
        continue;
      }
      const w = words(t);
      if (block === 'format') {
        if (w.length >= 2 && w.length <= 3 && w.every((s) => Number.isFinite(coord(s)))) outline.push([coord(w[0]) * 1000, coord(w[1]) * 1000]);
        else {
          const p = /^(-?[\d.]+)\s*,\s*(-?[\d.]+)$/.exec(t);
          if (p) outline.push([coord(p[1]) * 1000, coord(p[2]) * 1000]);
        }
      } else if (block === 'pins') {
        const p = /^Part\s+(\S+)\s+\(([TB])\)/.exec(t);
        if (p) {
          raw.parts.push({ name: p[1], side: p[2], mount: 'smd' });
          lost = false;
          continue;
        }
        if (/^Part\s/.test(t) && !/\bList\b/i.test(t)) {
          // En-tête illisible : les broches suivantes ne doivent pas aller au composant d'avant.
          lost = raw.parts.length > 0;
          if (lost) note(raw, 'part-unreadable', t);
          continue;
        }
        if (!raw.parts.length || w.length < 5 || !/^\d+$/.test(w[0])) continue;
        // Le net va jusqu'au bout de la ligne, sauf un numéro de clou final.
        const net = w.slice(5);
        if (net.length > 1 && /^\d+$/.test(net[net.length - 1])) net.pop();
        const face = { 0: 'O', 1: 'T', 2: 'B' }[w[4]];
        raw.pins.push({ part: lost ? -1 : raw.parts.length - 1, num: w[1], x: coord(w[2]) * 1000, y: coord(w[3]) * 1000, side: face, net: net.join(' ') });
      } else if (block === 'nails') {
        if (/^\D?\d+$/.test(w[0]) && w.length >= 8) {
          const stop = w.findIndex((s, i) => i > 7 && /^(T|PIN|VIA|\.)$/.test(s));
          raw.nails.push({
            probe: int(w[0].replace(/^\D/, '')), x: coord(w[1]) * 1000, y: coord(w[2]) * 1000,
            side: w[5] === '(T)' ? 'T' : 'B', net: w.slice(7, stop < 0 ? 8 : stop).join(' '),
          });
        }
      } else if (block === 'parts') {
        const p = /^(\S+)\s+.*\([TB]\)\s+'([^']*)'/.exec(t);
        if (p) placed.set(p[1], p[2]);
      }
    }
    for (const part of raw.parts) {
      if (placed.has(part.name)) part.pkg = placed.get(part.name);
    }
    // Certains outils écrivent la même couche partout. Une pièce ne peut pas avoir toutes ses
    // broches sur l'autre face : c'est alors la face écrite à côté de son nom qui compte.
    const across = raw.parts.map(() => true);
    for (const pin of raw.pins) if (pin.part >= 0 && (!pin.side || pin.side === 'O' || pin.side === raw.parts[pin.part].side)) across[pin.part] = false;
    for (const pin of raw.pins) if (pin.part >= 0 && across[pin.part]) pin.side = raw.parts[pin.part].side;
    raw.segs = polyline(outline, true);
    return raw;
  }

  // ------------------------------------------------------------------ .bvr

  function parseBVR1(text) {
    const raw = emptyRaw('BVR');
    raw.unit = 1000;
    const outline = [];
    let block = '';
    for (const line of linesOf(text)) {
      const t = line.trim();
      if (!t) continue;
      const m = /^<<(\w+)>>$/.exec(t);
      if (m) {
        block = m[1].toLowerCase();
        continue;
      }
      const tabs = line.split('\t');
      const w = tabs.length >= 8 ? tabs.map((s) => s.trim()) : words(t);
      if (block === 'layout') {
        const p = /^(-?[\d.]+)[\s,]+(-?[\d.]+)/.exec(t);
        if (p) outline.push([coord(p[1]) * 1000, coord(p[2]) * 1000]);
      } else if (block === 'pin' && /^\([TB]\)$/.test(w[1])) {
        const last = raw.parts[raw.parts.length - 1];
        if (!last || last.name !== w[0]) raw.parts.push({ name: w[0], side: w[1][1], mount: 'smd' });
        raw.pins.push({ part: raw.parts.length - 1, num: w[3] || w[2], x: coord(w[4]) * 1000, y: coord(w[5]) * 1000, net: w[7] || '' });
      } else if (block === 'nail') {
        const at = w.findIndex((s) => /^\([TB]\)$/.test(s));
        if (at > 2) raw.nails.push({ x: coord(w[1]) * 1000, y: coord(w[2]) * 1000, side: w[at][1], net: w[at + 2] || '' });
      }
    }
    raw.segs = polyline(outline, true);
    return raw;
  }

  function parseBVR3(text) {
    const raw = emptyRaw('BVR 3');
    let part = null;
    let pin = {};
    const newPart = () => ({ name: '', side: 'T', mount: 'smd', x: 0, y: 0, pins: [], body: null });
    const list = (s) => words(s.replace(/[(),]/g, ' ')).map(coord);
    part = newPart();
    const sideOf = (s) => (s === 'B' ? 'B' : s === 'O' ? 'O' : 'T');
    for (const line of linesOf(text)) {
      const t = line.trim();
      const sp = t.indexOf(' ');
      const key = sp < 0 ? t : t.slice(0, sp);
      const val = sp < 0 ? '' : t.slice(sp + 1).trim();
      switch (key) {
        case 'PART_NAME': part.name = val; break;
        case 'PART_SIDE': part.side = sideOf(val); break;
        case 'PART_MOUNT': part.mount = /^(through|th|dip)/i.test(val) ? 'th' : 'smd'; break;
        case 'PART_ORIGIN': [part.x, part.y] = list(val); break;
        case 'PART_OUTLINE_RELATIVE': part.body = list(val); break;
        case 'PIN_NUMBER': pin.num = val; break;
        case 'PIN_NAME': pin.name = val; break;
        case 'PIN_SIDE': pin.side = sideOf(val); break;
        case 'PIN_ORIGIN': [pin.x, pin.y] = list(val); break;
        case 'PIN_RADIUS': {
          // Certains exports donnent un couple : (diamètre en pouces, ?).
          const v = list(val);
          pin.r = val[0] === '(' ? v[0] * 500 : v[0];
          break;
        }
        case 'PIN_OUTLINE_RELATIVE': pin.shape = list(val); break;
        case 'PIN_NET': pin.net = val; break;
        case 'PIN_END': part.pins.push(pin); pin = {}; break;
        case 'PART_END': {
          const i = raw.parts.length;
          const body = [];
          if (part.body && part.body.length >= 6 && part.body.every(Number.isFinite)) {
            const n = part.body.length;
            for (let k = 0; k < n; k += 2) body.push(part.body[k] + part.x, part.body[k + 1] + part.y, part.body[(k + 2) % n] + part.x, part.body[(k + 3) % n] + part.y);
          }
          for (const p of part.pins) {
            // Une broche traversante se voit des deux côtés, même si le fichier la range dessus.
            raw.pins.push({ part: i, num: p.num, name: p.name, r: p.r, side: part.mount === 'th' ? 'O' : p.side, x: p.x + part.x, y: p.y + part.y, net: p.net || '', shape: p.shape });
          }
          raw.parts.push({ name: part.name, side: part.side, mount: part.mount, body });
          part = newPart();
          break;
        }
        case 'OUTLINE_POINTS': {
          const v = list(val);
          const pts = [];
          for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]);
          raw.segs.push(...polyline(pts, true));
          break;
        }
        case 'OUTLINE_SEGMENTED': {
          const v = list(val);
          for (let i = 0; i + 3 < v.length; i += 4) raw.segs.push([v[i], v[i + 1], v[i + 2], v[i + 3]]);
          break;
        }
      }
    }
    if (part.name) note(raw, 'part-unreadable', part.name + ' (coupé en fin de fichier)');
    boxedPads(raw);
    return raw;
  }

  // Contour de pastille donné coin par coin : on en tire un rectangle centré sur la broche.
  function boxedPads(raw) {
    const drawn = raw.pins.filter((p) => p.shape && p.shape.length >= 6 && p.shape.every(Number.isFinite));
    for (const p of drawn) {
      const xs = p.shape.filter((_, i) => i % 2 === 0);
      const ys = p.shape.filter((_, i) => i % 2);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      // La broche doit se trouver au milieu de sa pastille, sinon le contour est mal rangé.
      if (x1 - x0 > 0 && y1 - y0 > 0 && Math.abs(x0 + x1) < (x1 - x0) * 0.6 && Math.abs(y0 + y1) < (y1 - y0) * 0.6) {
        p.pad = { w: x1 - x0, h: y1 - y0, rot: 0, round: false, dx: (x0 + x1) / 2, dy: (y0 + y1) / 2 };
      } else note(raw, 'pad-shape', (raw.parts[p.part] || {}).name + ', broche ' + p.num);
    }
    for (const p of raw.pins) delete p.shape;
  }

  // ---------------------------------------------------------- GenCAD (.cad)

  function gencadTokens(line) {
    const out = [];
    const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
    let m;
    while ((m = re.exec(line))) out.push(m[1] !== undefined ? m[1] : m[2]);
    return out;
  }

  function gencadScale(w) {
    const n = num(w[2]) || 1000;
    switch ((w[1] || '').toUpperCase()) {
      case 'INCH': return 1000;
      case 'MM': return MM;
      case 'MM100': return MM / 100;
      case 'USER': return 1000 / n;
      case 'USERCM': return (MM * 10) / n;
      case 'USERMM': return MM / n;
      default: return 1;
    }
  }

  // D'anciens exports KiCad écrivent les arrondis du contour comme un trait qui va du
  // centre au début de l'arc. L'autre bout de l'arc est le bout de contour resté ouvert
  // au même rayon. Le remplacement n'est gardé que s'il ferme tout le contour.
  function rounded(raw) {
    const segs = raw.segs;
    const spots = [];
    const at = (x, y) => {
      let i = spots.findIndex((s) => Math.hypot(s.x - x, s.y - y) < 0.4);
      if (i < 0) i = spots.push({ x, y, n: 0 }) - 1;
      return i;
    };
    if (segs.length > 2000) return;
    const ends = segs.map(([a, b, c, d]) => [at(a, b), at(c, d)]);
    for (const [p, q] of ends) {
      spots[p].n++;
      spots[q].n++;
    }
    const open = new Set(spots.map((s, i) => i).filter((i) => spots[i].n % 2));
    const apart = (i, j) => Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y);
    // Un trait qui commence dans le vide est soit un rayon, soit un vrai bord qui touche
    // la fin d'un arc. Les rayons, plus courts, sont essayés d'abord.
    const arcs = [];
    const lines = ends.map(([p, q], i) => ({ i, p, q, r: apart(p, q) })).filter((c) => spots[c.p].n === 1 && c.r > 1).sort((x, y) => x.r - y.r);
    for (const c of lines) {
      if (!open.has(c.p)) continue;
      const ways = [...open].filter((i) => i !== c.p && i !== c.q && Math.abs(apart(c.p, i) - c.r) < 0.4);
      if (!ways.length) continue;
      c.end = ways.sort((x, y) => apart(x, c.q) - apart(y, c.q))[0];
      open.delete(c.p);
      open.delete(c.end);
      arcs.push(c);
    }
    if (!arcs.length || open.size) return;
    const drop = new Set(arcs.map((c) => c.i));
    raw.segs = segs.filter((s, i) => !drop.has(i));
    for (const c of arcs) {
      const [o, a, b] = [spots[c.p], spots[c.q], spots[c.end]];
      const left = (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x) >= 0;
      raw.segs.push(...(left ? arcSegs(a.x, a.y, b.x, b.y, o.x, o.y) : arcSegs(b.x, b.y, a.x, a.y, o.x, o.y)));
    }
    for (const c of arcs) note(raw, 'arc-found', 'rayon de ' + Math.round(c.r) + ' mils');
  }

  // Certains exports (EasyEDA) décrivent une empreinte à partir de sa première broche,
  // mais donnent la position de son centre : tout le composant est décalé. Les pistes
  // tranchent : elles finissent au centre des pastilles. L'empreinte n'est recentrée que
  // si les bouts de piste tombent juste une fois recentrée, et presque jamais sans.
  function recentre(raw, shapes, comps, netAt) {
    const ends = new Map();
    for (const [net, t] of raw.traces) {
      for (let i = 0; i < t.length; i += 6) for (const q of [0, 2]) ends.set([net, Math.round(t[i + q]), Math.round(t[i + q + 1])].join('\u0001'), true);
    }
    if (!ends.size) return;
    const votes = new Map();
    for (const c of comps) {
      const shape = shapes.get(c.shape);
      if (!shape || shape.pins.length < 2) continue;
      if (!votes.has(shape)) {
        const xs = shape.pins.map((p) => p.x);
        const ys = shape.pins.map((p) => p.y);
        votes.set(shape, { cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, asis: 0, moved: 0, names: [] });
      }
      const v = votes.get(shape);
      if (Math.hypot(v.cx, v.cy) < 4) continue;
      const mx = c.mirror === 'MIRRORY' ? -1 : 1;
      const my = c.mirror === 'MIRRORX' ? -1 : 1;
      const a = (c.rot * Math.PI) / 180;
      const lands = (p, ox, oy) => {
        const px = (p.x - ox) * mx;
        const py = (p.y - oy) * my;
        const x = Math.round(c.x + px * Math.cos(a) - py * Math.sin(a));
        const y = Math.round(c.y + px * Math.sin(a) + py * Math.cos(a));
        const net = netAt(c, p);
        for (let i = -1; net && i <= 1; i++) for (let j = -1; j <= 1; j++) if (ends.has([net, x + i, y + j].join('\u0001'))) return 1;
        return 0;
      };
      for (const p of shape.pins) {
        v.asis += lands(p, 0, 0);
        v.moved += lands(p, v.cx, v.cy);
      }
      v.names.push(c.name);
    }
    for (const [shape, v] of votes) {
      if (v.moved < 4 || v.moved < 4 * v.asis) continue;
      for (const p of shape.pins) {
        p.x -= v.cx;
        p.y -= v.cy;
      }
      for (let i = 0; i < shape.lines.length; i += 2) {
        shape.lines[i] -= v.cx;
        shape.lines[i + 1] -= v.cy;
      }
      for (const name of v.names) note(raw, 'recentred', name);
    }
  }

  function parseGenCAD(text) {
    const raw = emptyRaw('GenCAD');
    let k = 1;
    let section = '';
    const pads = new Map();
    const stacks = new Map();
    const shapes = new Map();
    const devices = new Map();
    const comps = [];
    const netOf = new Map();
    const tracks = new Map();
    let cur = null;
    let signal = '';
    let art = false;
    let layer = 3;
    let width = 0;
    const nodeKey = (c, p) => c + '\u0001' + p;
    const face = (name) => ({ TOP: 1, BOTTOM: 2, ALL: 3 })[(name || '').toUpperCase()] || 0;
    const grow = (b, x, y) => {
      b.x0 = Math.min(b.x0, x);
      b.y0 = Math.min(b.y0, y);
      b.x1 = Math.max(b.x1, x);
      b.y1 = Math.max(b.y1, y);
    };

    for (const line of linesOf(text)) {
      const w = gencadTokens(line);
      if (!w.length) continue;
      const key = w[0].toUpperCase();
      if (key[0] === '$') {
        section = key.startsWith('$END') ? '' : key.slice(1);
        cur = null;
        continue;
      }
      const xy = (i) => [coord(w[i]) * k, coord(w[i + 1]) * k];

      if (section === 'HEADER') {
        if (key === 'UNITS') {
          k = gencadScale(w);
          raw.unit = k;
        }
      } else if (section === 'BOARD') {
        // Le contour peut être suivi de dessins (logos, textes) : ils n'en font pas partie.
        if (/^(ARTWORK|MASK|TEXT|FID)$/.test(key)) art = true;
        else if (/^(CUTOUT|OUTLINE)$/.test(key)) art = false;
        else if (art) continue;
        else if (key === 'LINE') raw.segs.push([...xy(1), ...xy(3)]);
        else if (key === 'ARC') raw.segs.push(...arcSegs(...xy(1), ...xy(3), ...xy(5)));
        else if (key === 'CIRCLE') {
          const [cx, cy] = xy(1);
          const r = num(w[3]) * k;
          raw.segs.push(...arcSegs(cx + r, cy, cx + r, cy, cx, cy));
        } else if (key === 'RECTANGLE') {
          const [x, y] = xy(1);
          const [dx, dy] = xy(3);
          raw.segs.push(...polyline([[x, y], [x + dx, y], [x + dx, y + dy], [x, y + dy]], true));
        }
      } else if (section === 'PADS') {
        if (key === 'PAD') {
          cur = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, type: (w[2] || '').toUpperCase() };
          pads.set(w[1], cur);
        } else if (cur) {
          if (key === 'CIRCLE') {
            const [cx, cy] = xy(1);
            const r = num(w[3]) * k;
            grow(cur, cx - r, cy - r);
            grow(cur, cx + r, cy + r);
          } else if (key === 'RECTANGLE') {
            const [x, y] = xy(1);
            const [dx, dy] = xy(3);
            grow(cur, x, y);
            grow(cur, x + dx, y + dy);
          } else if (key === 'LINE' || key === 'ARC') {
            grow(cur, ...xy(1));
            grow(cur, ...xy(3));
          }
        }
      } else if (section === 'PADSTACKS') {
        if (key === 'PADSTACK') {
          cur = { drilled: num(w[2]) !== 0, faces: 0, inner: false, copper: false, pads: {} };
          stacks.set(w[1], cur);
        } else if (key === 'PAD' && cur) {
          const l = (w[2] || '').toUpperCase();
          const f = face(l);
          cur.faces |= f;
          if (/^INNER/.test(l)) cur.inner = true;
          if (f || cur.inner || !/MASK|PASTE|SILK/.test(l)) cur.copper = true;
          const rank = f ? 'copper' : 'other';
          if (!cur.pads[rank]) cur.pads[rank] = { name: w[1], rot: num(w[3]) };
        }
      } else if (section === 'TRACKS') {
        if (key === 'TRACK') tracks.set(w[1], num(w[2]) * k);
      } else if (section === 'SHAPES') {
        if (key === 'SHAPE') {
          cur = { pins: [], lines: [] };
          shapes.set(w[1], cur);
        } else if (key === 'PIN' && cur) {
          const [x, y] = xy(3);
          cur.pins.push({ num: w[1], stack: w[2], x, y, rot: num(w[6]) });
        } else if (key === 'LINE' && cur) cur.lines.push(...xy(1), ...xy(3));
        else if (key === 'ARC' && cur) for (const seg of arcSegs(...xy(1), ...xy(3), ...xy(5))) cur.lines.push(...seg);
        else if (key === 'CIRCLE' && cur) {
          const [cx, cy] = xy(1);
          const r = num(w[3]) * k;
          if (r > 0) for (const seg of arcSegs(cx + r, cy, cx + r, cy, cx, cy)) cur.lines.push(...seg);
        } else if (key === 'RECTANGLE' && cur) {
          const [x, y] = xy(1);
          const [dx, dy] = xy(3);
          for (const seg of polyline([[x, y], [x + dx, y], [x + dx, y + dy], [x, y + dy]], true)) cur.lines.push(...seg);
        }
      } else if (section === 'COMPONENTS') {
        if (key === 'COMPONENT') {
          cur = { name: w[1] || '', x: 0, y: 0, side: 'T', rot: 0, shape: '', mirror: '', device: '', value: '', sheet: '', text: '' };
          comps.push(cur);
        } else if (cur) {
          if (key === 'PLACE') [cur.x, cur.y] = xy(1);
          else if (key === 'LAYER') cur.side = (w[1] || '').toUpperCase() === 'BOTTOM' ? 'B' : 'T';
          else if (key === 'ROTATION') cur.rot = num(w[1]);
          else if (key === 'SHAPE') {
            cur.shape = w[1] || '';
            cur.mirror = (w[2] || '').toUpperCase();
          } else if (key === 'DEVICE') cur.device = w.slice(1).join(' ');
          else if (key === 'VALUE') cur.value = w.slice(1).join(' ');
          else if (key === 'SHEET') cur.sheet = (/(?:^|,)\s*Value:\s*(.+)$/i.exec(w[1] || '') || [])[1] || '';
          else if (key === 'TEXT' && !cur.text && w[7] && w[7] !== cur.name && !/^[%$]|REF\*\*/.test(w[7])) cur.text = w[7];
        }
      } else if (section === 'DEVICES') {
        if (key === 'DEVICE') {
          cur = { value: '', part: '' };
          devices.set(w.slice(1).join(' '), cur);
        } else if (cur) {
          if (key === 'VALUE') cur.value = w.slice(1).join(' ');
          else if (key === 'PART') cur.part = w.slice(1).join(' ');
        }
      } else if (section === 'SIGNALS') {
        if (key === 'SIGNAL') signal = w.slice(1).join(' ');
        else if (key === 'NODE') netOf.set(nodeKey(w[1], w[2]), signal);
      } else if (section === 'TESTPINS') {
        if (key === 'TESTPIN' && w.length >= 5) {
          const [x, y] = xy(2);
          const bottom = w.some((s) => s.toUpperCase() === 'BOTTOM');
          raw.nails.push({ x, y, net: w[4], side: bottom ? 'B' : 'T', name: w[1] });
        }
      } else if (section === 'ROUTES') {
        const add = (map, values) => {
          if (!map.has(signal)) map.set(signal, []);
          map.get(signal).push(...values);
        };
        if (key === 'ROUTE') {
          signal = w.slice(1).join(' ');
          layer = 3;
          width = 0;
        } else if (key === 'LAYER') {
          layer = face(w[1]);
          raw.layered = true;
        } else if (key === 'TRACK') width = tracks.get(w[1]) || 0;
        // Une plume de moins d'un mil trace le bord d'une zone de cuivre, pas une piste.
        else if (key === 'LINE' || key === 'ARC') {
          if (width > 0 && width <= 1.05) note(raw, 'pour');
          else if (key === 'LINE') add(raw.traces, [...xy(1), ...xy(3), layer, width]);
          else for (const seg of arcSegs(...xy(1), ...xy(3), ...xy(5))) add(raw.traces, [...seg, layer, width]);
        } else if (key === 'VIA') add(raw.vias, [...xy(2), (stacks.get(w[1]) || {}).faces || 3]);
      }
    }

    rounded(raw);
    recentre(raw, shapes, comps, (c, p) => netOf.get(nodeKey(c.name, p.num)) || '');

    const named = [...stacks.values()].some((s) => s.copper);
    const seen = new Set();
    const used = new Set();
    for (const c of comps) {
      const id = [c.side, c.x, c.y, c.shape, c.name].join('\u0001');
      if (seen.has(id)) continue;
      seen.add(id);
      if (!shapes.has(c.shape)) note(raw, 'shape-unknown', c.name);
      const shape = shapes.get(c.shape) || { pins: [], lines: [] };
      const dev = devices.get(c.device) || devices.get(c.device.replace(/ /g, '_')) || devices.get(c.name) || {};
      // KiCad et EasyEDA n'ont pas de champ VALUE : la valeur est dans SHEET ou dans le texte imprimé.
      const value = c.value || dev.value || c.sheet || c.text;
      let desc = dev.part || (/^DEV_/.test(c.device) || c.device.startsWith(c.name + '_') ? '' : c.device);
      // Certains exports collent le repère après la référence, ou ne mettent qu'un numéro.
      if (desc.endsWith(' ' + c.name)) desc = desc.slice(0, -c.name.length - 1);
      if (/^Device\d+$/i.test(desc)) desc = '';
      const through = shape.pins.some((p) => (stacks.get(p.stack) || {}).drilled);
      const index = raw.parts.length;
      const mirrored = /^MIRROR[XY]$/.test(c.mirror);
      const mx = c.mirror === 'MIRRORY' ? -1 : 1;
      const my = c.mirror === 'MIRRORX' ? -1 : 1;
      const a = (c.rot * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const turn = (x, y) => [x * mx * cos - y * my * sin, x * mx * sin + y * my * cos];
      const body = [];
      for (let i = 0; i < shape.lines.length; i += 2) {
        const [x, y] = turn(shape.lines[i], shape.lines[i + 1]);
        body.push(c.x + x, c.y + y);
      }
      raw.parts.push({
        name: c.name, side: through ? 'O' : c.side, mount: through ? 'th' : 'smd',
        value, desc: desc === value ? '' : desc, pkg: c.shape, body, rot: a,
      });
      for (const p of shape.pins) {
        const key = nodeKey(c.name, p.num);
        used.add(key);
        const st = stacks.get(p.stack);
        // Une ouverture dans la pâte à souder n'est pas une broche : il n'y a pas de cuivre.
        if (named && st && !st.copper) {
          note(raw, 'no-copper', c.name);
          continue;
        }
        // Face de la pastille. Une empreinte marquée MIRROR est décrite vue du dessus :
        // posée dessous, ses faces s'échangent.
        let side = c.side;
        const faces = st ? st.faces : 0;
        if (st && st.drilled) side = 'O';
        else if (faces === 3) side = 'O';
        else if (faces) side = (faces === 1) !== (mirrored && c.side === 'B') ? 'T' : 'B';
        const [x, y] = turn(p.x, p.y);
        // KiCad écrit « none » pour une pastille sans numéro.
        const pin = { part: index, num: p.num === 'none' ? '' : p.num, net: netOf.get(key) || '', x: c.x + x, y: c.y + y, side };
        const pick = st ? st.pads.copper || st.pads.other : { name: p.stack, rot: 0 };
        const box = pick && pads.get(pick.name);
        if (box && box.x1 > box.x0 && box.y1 > box.y0) {
          const own = ((p.rot + pick.rot) * Math.PI) / 180;
          const ox = (box.x0 + box.x1) / 2;
          const oy = (box.y0 + box.y1) / 2;
          const [dx, dy] = turn(ox * Math.cos(own) - oy * Math.sin(own), ox * Math.sin(own) + oy * Math.cos(own));
          pin.pad = { w: box.x1 - box.x0, h: box.y1 - box.y0, rot: a + mx * my * own, round: /^(ROUND|OBLONG|FINGER)/.test(box.type), dx, dy };
        }
        raw.pins.push(pin);
      }
    }
    for (const [key, net] of netOf) if (!used.has(key)) note(raw, 'node-unknown', key.replace('\u0001', ', broche ') + ' (' + net + ')');
    return raw;
  }

  // ------------------------------------------------- .cad « Panel » (C_PIN)

  function parsePanelCAD(text) {
    const raw = emptyRaw('CAD');
    raw.unit = 1000;
    const ids = new Map();
    const rows = linesOf(text).map((l) => l.trim()).filter(Boolean).map(words);
    const clean = (n) => (n || '').replace(/^\//, '');
    for (const w of rows) {
      if (w[0] !== 'COMP' || !w[1]) continue;
      ids.set(w[1], raw.parts.length);
      raw.parts.push({ name: w[1], desc: w[2] || '', side: w[7] === '1' ? 'T' : 'B', mount: 'smd' });
    }
    let net = '';
    for (const w of rows) {
      if (w[0] === 'C_PIN') {
        let cut = w[1].lastIndexOf('-');
        if (!ids.has(w[1].slice(0, cut))) cut = w[1].indexOf('-');
        const part = ids.get(cut < 0 ? w[1] : w[1].slice(0, cut));
        raw.pins.push({ part: part === undefined ? -1 : part, num: cut < 0 ? '' : w[1].slice(cut + 1), x: coord(w[2]) * 1000, y: coord(w[3]) * 1000, net: clean(w[8]) });
      } else if (w[0] === 'NET') net = clean(w[1]);
      else if (w[0] === 'N_VIA') raw.nails.push({ net, x: coord(w[1]) * 1000, y: coord(w[2]) * 1000, side: num(w[4]) === 1 ? 'T' : 'B', via: true });
    }
    return raw;
  }

  // ------------------------------------------------------------------- .fz

  const zlibAt = (b, i) => b[i] === 0x78 && ((b[i] << 8) | b[i + 1]) % 31 === 0;

  function parseFZ(bytes, key) {
    if (!zlibAt(bytes, 4)) {
      if (!key) throw new KeyError('fz', false);
      bytes = SondeCrypt.rc6Decrypt(bytes, key);
      if (!zlibAt(bytes, 4)) throw new KeyError('fz', true);
    }
    const raw = emptyRaw('FZ');
    const ids = new Map();
    let k = 1;
    let block = '';
    for (const line of linesOf(decodeText(inflate(bytes, 4)))) {
      const t = line.trim();
      if (/^UNIT:\s*millimeters/i.test(t)) k = MM;
      const f = t.split('!');
      if (f[0] === 'A') block = f[1];
      if (f[0] !== 'S') continue;
      if (block === 'REFDES') {
        ids.set(f[1], raw.parts.length);
        raw.parts.push({ name: f[1], pkg: f[3] || '', side: f[4] === 'YES' ? 'B' : 'T', mount: 'smd' });
      } else if (block === 'NET_NAME') {
        const part = ids.get(f[2]);
        // Selon la variante, le vrai repère de broche est en 3e ou 4e colonne.
        const real = f[3] && f[3] !== '0';
        const pin = { part: part === undefined ? -1 : part, net: f[1], num: real ? f[3] : f[4], name: real ? f[4] : '', x: coord(f[5]), y: coord(f[6]) };
        if (num(f[8]) > 0) pin.r = num(f[8]);
        raw.pins.push(pin);
      } else if (block === 'TESTVIA') {
        raw.nails.push({ net: f[2], x: coord(f[6]), y: coord(f[7]), side: f[8] === 'T' ? 'T' : 'B' });
      }
    }
    if (k !== 1) {
      // Beaucoup de fichiers annoncent des millimètres mais sont écrits en mils.
      // Une carte mesure moins de 700 mm : au-delà, l'annonce est fausse.
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of raw.pins) {
        if (!Number.isFinite(p.x)) continue;
        lo = Math.min(lo, p.x);
        hi = Math.max(hi, p.x);
      }
      if (hi - lo > 700) {
        note(raw, 'unit-wrong', Math.round(hi - lo) + ' de large');
        k = 1;
      }
      raw.unit = k;
      for (const p of raw.pins.concat(raw.nails)) {
        p.x *= k;
        p.y *= k;
        if (p.r) p.r *= k;
      }
    }
    // Deuxième bloc : la nomenclature (référence fabricant et description).
    const n = bytes.length;
    const len = bytes[n - 4] | (bytes[n - 3] << 8) | (bytes[n - 2] << 16) | (bytes[n - 1] << 24);
    const at = n - len + 4;
    if (len > 8 && at > 4 && zlibAt(bytes, at)) {
      for (const line of linesOf(decodeText(inflate(bytes, at))).slice(2)) {
        const f = line.split('\t');
        if (f.length < 4) continue;
        for (const ref of f[3].split(/[\s,]+/)) {
          const part = ids.get(ref);
          if (part !== undefined) raw.parts[part].desc = f[1].replace(/^\/\//, '');
        }
      }
    }
    return raw;
  }

  // ------------------------------------------------------------- détection

  // Dernier contrôle, commun à tous les formats : rien d'illisible ne passe, et
  // chaque point garde ses coordonnées d'origine (sx, sy) pour la vérification.
  function settle(raw) {
    const name = (p) => (raw.parts[p.part] ? raw.parts[p.part].name + ', broche ' : 'broche ') + (p.num || p.name || '?');
    const ok = (p) => Number.isFinite(p.x) && Number.isFinite(p.y);
    raw.counts = Object.assign({ parts: raw.parts.length, pins: raw.pins.length, nails: raw.nails.length }, raw.read);
    raw.pins = raw.pins.filter((p) => ok(p) || note(raw, 'pin-coord', name(p)));
    raw.nails = raw.nails.filter((p) => ok(p) || note(raw, 'nail-coord', p.net || p.name));
    raw.segs = raw.segs.filter((s) => s.every(Number.isFinite) || note(raw, 'outline-coord'));
    for (const [map, step] of [[raw.traces, 6], [raw.vias, 3]]) {
      for (const [net, list] of map) {
        if (list.every(Number.isFinite)) continue;
        const kept = [];
        for (let i = 0; i < list.length; i += step) {
          const one = list.slice(i, i + step);
          if (one.every(Number.isFinite)) kept.push(...one);
          else note(raw, 'trace-coord', net);
        }
        map.set(net, kept);
      }
    }
    for (const p of raw.pins) {
      if (!raw.parts[p.part]) {
        note(raw, 'pin-orphan', (p.net || 'sans net') + ' en ' + Math.round(p.x) + ', ' + Math.round(p.y));
        p.part = -1;
      }
      if (!(p.r > 0)) p.r = 0;
    }
    for (const part of raw.parts) if (part.body && !part.body.every(Number.isFinite)) part.body = null;
    for (const p of raw.pins.concat(raw.nails)) {
      p.sx = p.x;
      p.sy = p.y;
    }
    return raw;
  }

  // keys : { xzz, fz }, clés de l'utilisateur déjà converties, ou absentes.
  function parseRaw(bytes, fileName, keys, unit) {
    return settle(readAny(bytes, fileName, keys, unit));
  }

  function readAny(bytes, fileName, keys, unit) {
    const ext = (/\.([^.]+)$/.exec(fileName || '') || ['', ''])[1].toLowerCase();
    const head = latin1(bytes.subarray(0, 4096));
    const has = (s) => head.includes(s);

    if (!bytes.length) throw new BoardError('Le fichier est vide.');
    if (head.startsWith('%PDF')) throw new BoardError('C’est un schéma PDF. Sonde ouvre les fichiers boardview, à demander avec le schéma de la carte.');
    if (/^(PK\x03\x04|Rar!|7z\xbc\xaf)/.test(head)) throw new BoardError('C’est une archive. Décompresse-la, puis ouvre le fichier boardview qu’elle contient.');
    if (head.startsWith('\x1f\x8b\x08')) return readAny(gunzip(bytes), fileName.replace(/\.gz$/i, ''), keys, unit);

    if (BRD_MAGIC.every((b, i) => bytes[i] === b) || (has('str_length:') && has('var_data:'))) return parseBRD(bytes);
    if (has('dd:1.3?,r?-=bb')) return parseBDV(decodeText(decodeBDV(bytes)));
    if (has('<<format.asc>>') || has('<<pins.asc>>') || has('<<nails.asc>>')) return parseBDV(decodeText(bytes));
    if (has('BVRAW_FORMAT_1')) return parseBVR1(decodeText(bytes));
    if (has('BVRAW_FORMAT_3')) return parseBVR3(decodeText(bytes));
    if (/\$HEADER[\s\S]*GENCAD/i.test(head)) return parseGenCAD(decodeText(bytes));
    if (has('BRDOUT:')) return parseBRD2(decodeText(bytes));
    if (has('###Panel Added')) return parsePanelCAD(decodeText(bytes));
    if (SondePADS.matches(bytes)) return SondePADS.parse(bytes, { BoardError, emptyRaw, polyline, note, decodeText });
    if (SondeXZZ.matches(bytes)) return SondeXZZ.parse(bytes, keys && keys.xzz, { BoardError, KeyError, emptyRaw, polyline, note });
    if (ext === 'fz' || zlibAt(bytes, 4)) return parseFZ(bytes, keys && keys.fz);

    if (ext === 'asc') return parseBDV(joinASC([bytes]));

    const cad = SondeCAD.matches(head);
    const tools = { BoardError, emptyRaw, note, unit };
    if (cad) return SondeCAD.read[cad](decodeText(bytes), tools);

    // Format inconnu. En texte, ses colonnes se devinent et se contrôlent ; sinon Sonde refuse.
    const text = readable(bytes);
    const raw = text && SondeGuess.read(text, tools);
    if (raw) return raw;
    const why = known(head, ext);
    if (why) throw unknown(why, bytes, fileName);
    if (ext === 'tvw' || ext === 'bv' || ext === 'pcb') throw unknown('Le format .' + ext + ' n’est pas pris en charge. Essaie une version .brd, .bdv, .bvr, .cad ou .pcb (XZZ ou PADS) de la même carte.', bytes, fileName);
    throw unknown(text ? 'Ce fichier est du texte, mais Sonde n’y trouve pas de tableau donnant la place des broches.' : 'Format non reconnu. Sonde ouvre les fichiers .pcb (XZZ ou PADS), .brd, .bdv, .asc, .bvr, .brd2, .cad, .fz, .kicad_pcb, et les tableaux de broches en texte.', bytes, fileName);
  }

  // Formats reconnus mais pas encore lus : dire lequel, et quoi demander à la place.
  function known(head, ext) {
    if (/Standard (Jet|ACE) DB/.test(head)) return 'Ce fichier est une base de données Access, sans doute un boardview .bv. Sonde ne sait pas encore la lire. Essaie une version .brd ou .cad de la même carte.';
    if (/<IPC-2581/.test(head)) return 'Ce fichier est au format IPC-2581. Sonde ne sait pas encore le lire.';
    if (/^\s*\*?!?PADS-/.test(head)) return 'Ce fichier est un export texte de PADS. Sonde ne sait pas encore le lire.';
    // Eagle d'avant la version 6 : des blocs de 24 octets, au lieu du texte lisible d'aujourd'hui.
    if (/^\x10[\x00\x80][\s\S]{22}\x11\x00/.test(head)) return 'Ce .brd vient d’un ancien Eagle, d’avant la version 6. Sonde ne lit que les suivantes. Ouvre-le dans un Eagle plus récent, enregistre-le, puis redonne-le à Sonde.';
    if (ext === 'brd') return 'Ce .brd n’est pas un boardview connu. Il vient sans doute d’Allegro, un logiciel de conception que Sonde ne sait pas lire.';
    return '';
  }

  // Un refus garde de quoi ajouter le format plus tard : sa signature, jamais son contenu.
  function unknown(message, bytes, fileName) {
    const count = new Array(256).fill(0);
    const part = bytes.subarray(0, 1 << 20);
    for (const b of part) count[b]++;
    const mix = count.reduce((s, n) => (n ? s - (n / part.length) * Math.log2(n / part.length) : s), 0);
    const zlib = [];
    for (let i = 0; i + 1 < part.length && zlib.length < 8; i++) if (part[i] === 0x78 && /^(1|94|156|218)$/.test(String(part[i + 1])) && zlibAt(part, i)) zlib.push(i);
    const e = new BoardError(message);
    e.sample = ['Diagnostic Sonde : format inconnu', 'Extension : ' + ((/\.([^.]+)$/.exec(fileName || '') || ['', 'aucune'])[1]), 'Taille : ' + bytes.length + ' octets',
      'Début : ' + [...bytes.subarray(0, 64)].map((b) => b.toString(16).padStart(2, '0')).join(' '), 'Mélange : ' + mix.toFixed(2) + ' bits sur 8 (au-dessus de 7,9 : compressé ou chiffré)',
      'Blocs compressés possibles : ' + (zlib.join(', ') || 'aucun'), 'Texte : ' + (readable(bytes) ? 'oui' : 'non')].join('\r\n') + '\r\n';
    return e;
  }

  // Le texte d'un fichier, ou '' s'il est binaire.
  function readable(bytes) {
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe;
    if (wide) return new TextDecoder('utf-16le').decode(bytes);
    const part = bytes.subarray(0, 65536);
    let odd = 0;
    for (const b of part) if (b < 9 || (b > 13 && b < 32)) odd++;
    return odd > part.length * 0.002 ? '' : decodeText(bytes);
  }

  function gunzip(b) {
    let at = 10;
    const flags = b[3];
    if (flags & 4) at += 2 + b[at] + b[at + 1] * 256;
    for (const f of [8, 16]) if (flags & f) { while (b[at]) at++; at++; }
    if (flags & 2) at += 2;
    return inflate(b, at, true);
  }

  // Contenu d'une archive .zip : [{ name, bytes() }]. Les fichiers sous mot de passe sont écartés.
  function unzip(b) {
    const u16 = (i) => b[i] | (b[i + 1] << 8);
    const u32 = (i) => (u16(i) | (u16(i + 2) << 16)) >>> 0;
    let end = b.length - 22;
    while (end >= 0 && end > b.length - 66000 && u32(end) !== 0x06054b50) end--;
    if (end < 0 || u32(end) !== 0x06054b50) throw new BoardError('Cette archive .zip est incomplète ou abîmée.');
    const out = [];
    let at = u32(end + 16);
    for (let n = u16(end + 10); n > 0 && u32(at) === 0x02014b50; n--) {
      const [flags, how, size, start] = [u16(at + 8), u16(at + 10), u32(at + 20), u32(at + 42)];
      const name = decodeText(b.subarray(at + 46, at + 46 + u16(at + 28)));
      at += 46 + u16(at + 28) + u16(at + 30) + u16(at + 32);
      if (flags & 1 || (how !== 0 && how !== 8) || name.endsWith('/')) continue;
      out.push({ name: name.split(/[\\/]/).pop(), bytes: () => { const from = start + 30 + u16(start + 26) + u16(start + 28); return how ? inflate(b, from, true) : b.slice(from, from + size); } });
    }
    return out;
  }

  return { parseRaw, unzip, inflate, decodeText, joinASC, note, BoardError, KeyError };
})();
