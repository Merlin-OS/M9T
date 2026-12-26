/* Lecture des fichiers boardview.
 *
 * Chaque lecteur renvoie le même objet brut :
 *   { format, parts, pins, nails, segs, traces, vias, flat }
 * traces et vias rangent des coordonnées à plat, par nom de net.
 * Coordonnées en mils (millièmes de pouce), axe Y vers le haut, vu de dessus.
 * Côtés : 'T' dessus, 'B' dessous, 'O' les deux.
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
        return new TextDecoder('gb18030').decode(bytes);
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

  function emptyRaw(format) {
    return { format, parts: [], pins: [], nails: [], segs: [], traces: new Map(), vias: new Map(), flat: false };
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

  function inflate(src, pos) {
    const bad = () => new BoardError('Le contenu compressé du fichier est abîmé.');
    if ((src[pos] & 15) !== 8 || ((src[pos] << 8) | src[pos + 1]) % 31 !== 0) throw bad();
    pos += 2;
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
      if (block === 3) outline.push([int(w[0]), int(w[1])]);
      else if (block === 4) {
        const k = int(w[1]);
        raw.parts.push({
          name: w[0],
          mount: k & 0xc ? 'smd' : 'th',
          side: k === 1 || (k >= 4 && k < 8) ? 'T' : k === 2 || k >= 8 ? 'B' : 'O',
        });
      } else if (block === 5) {
        raw.pins.push({ x: int(w[0]), y: int(w[1]), probe: int(w[2]), part: int(w[3]) - 1, net: w[4] || '' });
      } else if (block === 6) {
        raw.nails.push({ probe: int(w[0]), x: int(w[1]), y: int(w[2]), side: int(w[3]) === 1 ? 'T' : 'B', net: w[4] || '' });
      }
    }
    // Certaines variantes ne donnent le net que par le numéro de clou de test.
    const byProbe = new Map(raw.nails.map((n) => [n.probe, n.net]));
    for (const p of raw.pins) if (!p.net) p.net = byProbe.get(p.probe) || '';
    raw.segs = polyline(outline, true);
    return raw;
  }

  // ----------------------------------------------------------------- .brd2

  function parseBRD2(text) {
    const raw = emptyRaw('BRD2');
    const nets = new Map();
    const outline = [];
    let block = '';
    let maxY = 0;
    for (const line of linesOf(text)) {
      const t = line.trim();
      if (!t) continue;
      const m = /^(BRDOUT|NETS|PARTS|PINS|NAILS):\s*(.*)$/.exec(t);
      if (m) {
        block = m[1];
        if (block === 'BRDOUT') maxY = int(words(m[2])[2]);
        continue;
      }
      const w = words(t);
      const side = (s) => (s === '1' ? 'T' : s === '2' ? 'B' : 'O');
      if (block === 'BRDOUT') outline.push([int(w[0]), int(w[1])]);
      else if (block === 'NETS') nets.set(w[0], w[1] || '');
      else if (block === 'PARTS') raw.parts.push({ name: w[0], first: int(w[5]), side: side(w[6]), mount: 'smd' });
      else if (block === 'PINS') {
        const s = side(w[3]);
        raw.pins.push({ x: int(w[0]), y: s === 'T' ? int(w[1]) : maxY - int(w[1]), net: nets.get(w[2]) || '', side: s, part: -1 });
      } else if (block === 'NAILS') {
        const top = w[4] === '1';
        raw.nails.push({ probe: int(w[0]), x: int(w[1]), y: top ? int(w[2]) : maxY - int(w[2]), net: nets.get(w[3]) || '', side: top ? 'T' : 'B' });
      }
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
      delete part.first;
    });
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

  function parseBDV(text) {
    const raw = emptyRaw('BDV');
    const outline = [];
    let block = '';
    for (const line of linesOf(text)) {
      const t = line.trim();
      if (!t) continue;
      const m = /^<<(\w+)\.asc>>$/i.exec(t);
      if (m) {
        block = m[1].toLowerCase();
        continue;
      }
      if (block === 'format') {
        const p = /^(-?[\d.]+)[\s,]+(-?[\d.]+)$/.exec(t);
        if (p) outline.push([num(p[1]) * 1000, num(p[2]) * 1000]);
      } else if (block === 'pins') {
        const p = /^Part\s+(\S+)\s+\(([TB])\)/.exec(t);
        if (p) {
          raw.parts.push({ name: p[1], side: p[2], mount: 'smd' });
          continue;
        }
        const w = words(t);
        if (raw.parts.length && w.length >= 5 && /^\d+$/.test(w[0]) && /^-?[\d.]+$/.test(w[2]) && /^-?[\d.]+$/.test(w[3])) {
          raw.pins.push({ part: raw.parts.length - 1, num: w[1], x: num(w[2]) * 1000, y: num(w[3]) * 1000, net: w[5] || '' });
        }
      } else if (block === 'nails') {
        const w = words(t);
        if (/^\D?\d+$/.test(w[0]) && w.length >= 8) {
          raw.nails.push({
            probe: int(w[0].replace(/^\D/, '')), x: num(w[1]) * 1000, y: num(w[2]) * 1000,
            side: w[5] === '(T)' ? 'T' : 'B', net: w[7] || '',
          });
        }
      }
    }
    raw.segs = polyline(outline, true);
    return raw;
  }

  // ------------------------------------------------------------------ .bvr

  function parseBVR1(text) {
    const raw = emptyRaw('BVR');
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
        if (p) outline.push([num(p[1]) * 1000, num(p[2]) * 1000]);
      } else if (block === 'pin' && /^\([TB]\)$/.test(w[1])) {
        const last = raw.parts[raw.parts.length - 1];
        if (!last || last.name !== w[0]) raw.parts.push({ name: w[0], side: w[1][1], mount: 'smd' });
        raw.pins.push({ part: raw.parts.length - 1, num: w[3] || w[2], x: num(w[4]) * 1000, y: num(w[5]) * 1000, net: w[7] || '' });
      } else if (block === 'nail') {
        const at = w.findIndex((s) => /^\([TB]\)$/.test(s));
        if (at > 2) raw.nails.push({ x: num(w[1]) * 1000, y: num(w[2]) * 1000, side: w[at][1], net: w[at + 2] || '' });
      }
    }
    raw.segs = polyline(outline, true);
    return raw;
  }

  function parseBVR3(text) {
    const raw = emptyRaw('BVR 3');
    let part = null;
    let pin = {};
    const newPart = () => ({ name: '', side: 'T', mount: 'smd', x: 0, y: 0, pins: [] });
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
        case 'PART_MOUNT': part.mount = val === 'SMD' ? 'smd' : 'th'; break;
        case 'PART_ORIGIN': [part.x, part.y] = words(val).map(num); break;
        case 'PIN_NUMBER': pin.num = val; break;
        case 'PIN_NAME': pin.name = val; break;
        case 'PIN_SIDE': pin.side = sideOf(val); break;
        case 'PIN_ORIGIN': [pin.x, pin.y] = words(val).map(num); break;
        case 'PIN_RADIUS': pin.r = num(val); break;
        case 'PIN_NET': pin.net = val; break;
        case 'PIN_END': part.pins.push(pin); pin = {}; break;
        case 'PART_END': {
          const i = raw.parts.length;
          for (const p of part.pins) {
            raw.pins.push(Object.assign(p, { part: i, x: (p.x || 0) + part.x, y: (p.y || 0) + part.y, net: p.net || '' }));
          }
          raw.parts.push({ name: part.name, side: part.side, mount: part.mount });
          part = newPart();
          break;
        }
        case 'OUTLINE_POINTS': {
          const v = words(val).map(num);
          const pts = [];
          for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]);
          raw.segs.push(...polyline(pts, true));
          break;
        }
        case 'OUTLINE_SEGMENTED': {
          const v = words(val).map(num);
          for (let i = 0; i + 3 < v.length; i += 4) raw.segs.push([v[i], v[i + 1], v[i + 2], v[i + 3]]);
          break;
        }
      }
    }
    return raw;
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
    let cur = null;
    let signal = '';
    const nodeKey = (c, p) => c + '\u0001' + p;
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
      const xy = (i) => [num(w[i]) * k, num(w[i + 1]) * k];

      if (section === 'HEADER') {
        if (key === 'UNITS') k = gencadScale(w);
      } else if (section === 'BOARD') {
        if (key === 'LINE') raw.segs.push([...xy(1), ...xy(3)]);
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
          cur = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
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
          cur = { drilled: num(w[2]) !== 0, top: false, bottom: false, pad: null };
          stacks.set(w[1], cur);
        } else if (key === 'PAD' && cur) {
          const l = (w[2] || '').toUpperCase();
          if (l === 'TOP') cur.top = true;
          if (l === 'BOTTOM') cur.bottom = true;
          if (!cur.pad) cur.pad = w[1];
        }
      } else if (section === 'SHAPES') {
        if (key === 'SHAPE') {
          cur = [];
          shapes.set(w[1], cur);
        } else if (key === 'PIN' && cur) {
          const [x, y] = xy(3);
          cur.push({ num: w[1], stack: w[2], x, y });
        }
      } else if (section === 'COMPONENTS') {
        if (key === 'COMPONENT') {
          cur = { name: w[1] || '', x: 0, y: 0, side: 'T', rot: 0, shape: '', mirror: '', flip: false, device: '', value: '' };
          comps.push(cur);
        } else if (cur) {
          if (key === 'PLACE') [cur.x, cur.y] = xy(1);
          else if (key === 'LAYER') cur.side = (w[1] || '').toUpperCase() === 'BOTTOM' ? 'B' : 'T';
          else if (key === 'ROTATION') cur.rot = num(w[1]);
          else if (key === 'SHAPE') {
            cur.shape = w[1] || '';
            cur.mirror = (w[2] || '').toUpperCase();
            cur.flip = (w[3] || '').toUpperCase() === 'FLIP';
          } else if (key === 'DEVICE') cur.device = w.slice(1).join(' ');
          else if (key === 'VALUE') cur.value = w.slice(1).join(' ');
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
        if (key === 'ROUTE') signal = w.slice(1).join(' ');
        else if (key === 'LINE') add(raw.traces, [...xy(1), ...xy(3)]);
        else if (key === 'ARC') for (const seg of arcSegs(...xy(1), ...xy(3), ...xy(5))) add(raw.traces, seg);
        else if (key === 'VIA') add(raw.vias, xy(2));
      }
    }

    const seen = new Set();
    for (const c of comps) {
      const id = [c.side, c.x, c.y, c.shape, c.name].join('\u0001');
      if (seen.has(id)) continue;
      seen.add(id);
      const shape = shapes.get(c.shape) || [];
      const dev = devices.get(c.device) || devices.get(c.device.replace(/ /g, '_')) || {};
      const through = shape.some((p) => (stacks.get(p.stack) || {}).drilled);
      const index = raw.parts.length;
      raw.parts.push({
        name: c.name, side: through ? 'O' : c.side, mount: through ? 'th' : 'smd',
        value: c.value || dev.value || '', desc: dev.part || c.device || '', pkg: c.shape,
      });
      const a = (c.rot * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const mx = c.mirror === 'MIRRORY' ? -1 : 1;
      const my = c.mirror === 'MIRRORX' ? -1 : 1;
      for (const p of shape) {
        const st = stacks.get(p.stack);
        const box = pads.get(st ? st.pad : p.stack);
        const px = p.x * mx;
        const py = p.y * my;
        const pin = {
          part: index, num: p.num, net: netOf.get(nodeKey(c.name, p.num)) || '',
          x: c.x + px * cos - py * sin, y: c.y + px * sin + py * cos,
          side: through && (!st || st.drilled || (st.top && st.bottom)) ? 'O' : c.side,
        };
        if (box && box.x1 > box.x0) pin.r = Math.min(box.x1 - box.x0, box.y1 - box.y0) / 2;
        raw.pins.push(pin);
      }
    }
    return raw;
  }

  // ------------------------------------------------- .cad « Panel » (C_PIN)

  function parsePanelCAD(text) {
    const raw = emptyRaw('CAD');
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
        if (part === undefined) continue;
        raw.pins.push({ part, num: cut < 0 ? '' : w[1].slice(cut + 1), x: num(w[2]) * 1000, y: num(w[3]) * 1000, net: clean(w[8]) });
      } else if (w[0] === 'NET') net = clean(w[1]);
      else if (w[0] === 'N_VIA') raw.nails.push({ net, x: num(w[1]) * 1000, y: num(w[2]) * 1000, side: num(w[4]) === 1 ? 'T' : 'B', via: true });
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
        if (part === undefined) continue;
        // Selon la variante, le vrai repère de broche est en 3e ou 4e colonne.
        const real = f[3] && f[3] !== '0';
        const pin = { part, net: f[1], num: real ? f[3] : f[4], name: real ? f[4] : '', x: num(f[5]) * k, y: num(f[6]) * k };
        if (num(f[8]) > 0) pin.r = num(f[8]) * k;
        raw.pins.push(pin);
      } else if (block === 'TESTVIA') {
        raw.nails.push({ net: f[2], x: num(f[6]) * k, y: num(f[7]) * k, side: f[8] === 'T' ? 'T' : 'B' });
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
          if (part !== undefined) raw.parts[part].desc = f[1];
        }
      }
    }
    return raw;
  }

  // ------------------------------------------------------------- détection

  // keys : { xzz, fz }, clés de l'utilisateur déjà converties, ou absentes.
  function parseRaw(bytes, fileName, keys) {
    const ext = (/\.([^.]+)$/.exec(fileName || '') || ['', ''])[1].toLowerCase();
    const head = latin1(bytes.subarray(0, 4096));
    const has = (s) => head.includes(s);

    if (!bytes.length) throw new BoardError('Le fichier est vide.');
    if (head.startsWith('%PDF')) throw new BoardError('C’est un schéma PDF. Sonde ouvre les fichiers boardview, à demander avec le schéma de la carte.');
    if (/^(PK\x03\x04|Rar!|7z\xbc\xaf)/.test(head)) throw new BoardError('C’est une archive. Décompresse-la, puis ouvre le fichier boardview qu’elle contient.');

    if (BRD_MAGIC.every((b, i) => bytes[i] === b) || (has('str_length:') && has('var_data:'))) return parseBRD(bytes);
    if (has('dd:1.3?,r?-=bb')) return parseBDV(decodeText(decodeBDV(bytes)));
    if (has('<<format.asc>>')) return parseBDV(decodeText(bytes));
    if (has('BVRAW_FORMAT_1')) return parseBVR1(decodeText(bytes));
    if (has('BVRAW_FORMAT_3')) return parseBVR3(decodeText(bytes));
    if (/\$HEADER[\s\S]*GENCAD/i.test(head)) return parseGenCAD(decodeText(bytes));
    if (has('BRDOUT:')) return parseBRD2(decodeText(bytes));
    if (has('###Panel Added')) return parsePanelCAD(decodeText(bytes));
    if (SondeXZZ.matches(bytes)) return SondeXZZ.parse(bytes, keys && keys.xzz, { BoardError, KeyError, emptyRaw, polyline });
    if (ext === 'fz' || zlibAt(bytes, 4)) return parseFZ(bytes, keys && keys.fz);

    if (ext === 'tvw' || ext === 'bv' || ext === 'pcb') throw new BoardError('Le format .' + ext + ' n’est pas pris en charge. Essaie une version .brd, .bdv, .bvr, .cad ou .pcb XZZ de la même carte.');
    if (ext === 'brd') throw new BoardError('Ce .brd vient d’un logiciel de conception (Allegro ou Eagle), ce n’est pas un boardview.');
    throw new BoardError('Format non reconnu. Sonde ouvre les fichiers .pcb (XZZ), .brd, .bdv, .bvr, .brd2, .cad et .fz.');
  }

  return { parseRaw, inflate, decodeText, BoardError, KeyError };
})();
