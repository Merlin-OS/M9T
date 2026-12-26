/* Lecture des .pcb XZZ, très répandus pour les téléphones et les consoles.
 *
 * Le contour, les nets, les pistes et les points de test sont en clair. Les
 * composants sont chiffrés en DES : la clé de l'utilisateur est nécessaire.
 * Les deux faces sont dessinées côte à côte dans le fichier, chacune vue de
 * son propre côté ; on garde cette disposition (raw.flat).
 */
var SondeXZZ = (function () {
  'use strict';

  const SCALE = 10000;
  const OUTLINE = 28;
  const MARK = 'v6v6555v6v6';

  function matches(bytes) {
    const at = (xor) => 'XZZPCB'.split('').every((c, i) => (bytes[i] ^ xor) === c.charCodeAt(0));
    return bytes.length > 0x44 && (at(0) || at(bytes[0x10]));
  }

  // Rien n'indique l'encodage : GB2312 pour les outils chinois, UTF-8 sinon.
  const EXPECTED = /^[\x00-\x7f\u00a0-\u00ff\u0370-\u03ff\u2000-\u22ff\u3000-\u9fff\uff00-\uffef]*$/;
  let utf8;
  let gb;
  function str(bytes) {
    let ascii = true;
    let out = '';
    for (const b of bytes) {
      if (b > 127) {
        ascii = false;
        break;
      }
      if (b) out += String.fromCharCode(b);
    }
    if (ascii) return out.trim();
    try {
      utf8 = utf8 || new TextDecoder('utf-8', { fatal: true });
      const t = utf8.decode(bytes);
      if (EXPECTED.test(t)) return t.trim();
    } catch (e) { /* pas de l'UTF-8 */ }
    try {
      gb = gb || new TextDecoder('gb18030');
      return gb.decode(bytes).trim();
    } catch (e) {
      return out.trim();
    }
  }

  function find(bytes, text) {
    const first = text.charCodeAt(0);
    for (let i = bytes.indexOf(first); i >= 0; i = bytes.indexOf(first, i + 1)) {
      let k = 1;
      while (k < text.length && bytes[i + k] === text.charCodeAt(k)) k++;
      if (k === text.length) return i;
    }
    return -1;
  }

  function parse(input, key, tools) {
    const { BoardError, KeyError, emptyRaw, polyline } = tools;
    const broken = () => new BoardError('Ce .pcb est incomplet ou abîmé.');
    if (!key) throw new KeyError('xzz', false);

    const mark = find(input, MARK);
    let bytes = input;
    if (input[0x10]) {
      bytes = new Uint8Array(input);
      const xor = input[0x10];
      const end = mark < 0 ? bytes.length : mark;
      for (let i = 0; i < end; i++) bytes[i] ^= xor;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decrypt = SondeCrypt.desDecryptor(key);
    const raw = emptyRaw('PCB (XZZ)');
    raw.flat = true;

    try {
      const main = view.getUint32(0x20, true) + 0x20;
      const nets = readNets(view.getUint32(0x28, true) + 0x20);
      const end = main + 4 + view.getUint32(main, true);
      if (end > bytes.length) throw broken();
      let tested = false;
      for (let at = main + 4; at + 5 <= end; ) {
        const type = bytes[at];
        const size = view.getUint32(at + 1, true);
        const from = at + 5;
        at = from + size;
        if (at > end) throw broken();
        if (type === 0x07) {
          const clear = decrypt(bytes.subarray(from, at));
          if (!tested) {
            if (!looksRight(clear)) throw new KeyError('xzz', true);
            tested = true;
          }
          readPart(clear, nets);
        } else if (type === 0x05) readLine(view, from, size, nets);
        else if (type === 0x01) readArc(view, from, size, nets);
        else if (type === 0x02 && size >= 28) {
          const net = nets.get(view.getUint32(from + 24, true));
          if (net) push(raw.vias, net, [mil(view, from), mil(view, from + 4)]);
        } else if (type === 0x09) {
          const pad = readPad(view, bytes, from, from + size, nets);
          raw.nails.push({ x: pad.x, y: pad.y, r: pad.r, net: pad.net, side: 'T', name: pad.num, diode: pad.diode });
        }
      }
    } catch (e) {
      if (e instanceof RangeError) throw broken();
      throw e;
    }

    // Certains fichiers écrivent la même taille factice sur toutes les broches.
    if (raw.pins.length > 100 && raw.pins.every((p) => p.r === raw.pins[0].r)) for (const p of raw.pins) p.r = 0;
    dropSerialValues();
    if (mark >= 0) readTail(bytes.subarray(mark + MARK.length));
    return raw;

    // ------------------------------------------------------------ détails

    function mil(v, at) {
      return v.getInt32(at, true) / SCALE;
    }

    function push(map, net, values) {
      let list = map.get(net);
      if (!list) map.set(net, (list = []));
      for (const v of values) list.push(v);
    }

    function readNets(start) {
      const map = new Map();
      const end = start + 4 + view.getUint32(start, true);
      if (end > bytes.length) throw broken();
      for (let at = start + 4; at + 8 <= end; ) {
        const size = view.getUint32(at, true);
        if (size < 8 || at + size > end) throw broken();
        map.set(view.getUint32(at + 4, true), str(bytes.subarray(at + 8, at + size)));
        at += size;
      }
      return map;
    }

    function readLine(v, at, size, nets) {
      const layer = v.getUint32(at, true);
      const seg = [mil(v, at + 4), mil(v, at + 8), mil(v, at + 12), mil(v, at + 16)];
      if (layer === OUTLINE) raw.segs.push(seg);
      else if (layer >= 1 && layer <= 16 && size >= 28) {
        const net = nets.get(v.getUint32(at + 24, true));
        if (net) push(raw.traces, net, seg);
      }
    }

    function readArc(v, at, size, nets) {
      const layer = v.getUint32(at, true);
      if (layer !== OUTLINE && (layer < 1 || layer > 16 || size < 32)) return;
      const [cx, cy, r, a0, a1] = [4, 8, 12, 16, 20].map((d) => mil(v, at + d));
      let sweep = a1 - a0;
      if (sweep < 0) sweep += 360;
      const n = Math.max(3, Math.ceil(sweep / 10));
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const a = ((a0 + (sweep * i) / n) * Math.PI) / 180;
        pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
      const segs = polyline(pts, false);
      if (layer === OUTLINE) raw.segs.push(...segs);
      else {
        const net = nets.get(v.getUint32(at + 28, true));
        if (net) for (const s of segs) push(raw.traces, net, s);
      }
    }

    // Même structure pour une broche de composant et un point de test.
    function readPad(v, b, at, end, nets) {
      const pad = { x: mil(v, at + 4), y: mil(v, at + 8), drill: mil(v, at + 12) };
      const len = v.getUint32(at + 20, true);
      const name = at + 24;
      if (name + len + 36 > end) throw broken();
      pad.num = str(b.subarray(name, name + len));
      const geo = name + len;
      pad.r = Math.min(mil(v, geo), mil(v, geo + 4)) / 2;
      pad.net = nets.get(v.getUint32(geo + 32, true)) || '';
      if (geo + 40 <= end) {
        const n = v.getUint32(geo + 36, true);
        if (n > 0 && n < 12 && geo + 40 + n <= end) pad.diode = str(b.subarray(geo + 40, geo + 40 + n));
      }
      return pad;
    }

    function looksRight(b) {
      if (b.length < 61) return false;
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const at = 26 + v.getUint32(22, true);
      if (v.getUint32(0, true) + 4 > b.length || at + 35 > b.length || b[at] !== 0x06) return false;
      return v.getUint32(at + 1, true) === 30 + v.getUint32(at + 31, true);
    }

    function readPart(b, nets) {
      if (!looksRight(b)) throw broken();
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const end = v.getUint32(0, true) + 4;
      const pkgLen = v.getUint32(22, true);
      let at = 26 + pkgLen;
      const nameLen = v.getUint32(at + 31, true);
      const part = {
        name: str(b.subarray(at + 35, at + 35 + nameLen)), pkg: str(b.subarray(26, 26 + pkgLen)),
        side: 'T', mount: 'smd', value: '',
      };
      const index = raw.parts.length;
      raw.parts.push(part);
      at += 35 + nameLen;
      while (at < end) {
        const type = b[at++];
        if (type === 0) continue;
        const size = v.getUint32(at, true);
        const from = at + 4;
        at = from + size;
        if (at > b.length) throw broken();
        if (type === 0x09) {
          const pad = readPad(v, b, from, at, nets);
          if (pad.drill > 0) part.mount = 'th';
          raw.pins.push({ part: index, num: pad.num, x: pad.x, y: pad.y, r: pad.r, net: pad.net, side: 'T', diode: pad.diode });
        } else if (type === 0x06 && size > 30 && !part.value) {
          const text = str(b.subarray(from + 30, at));
          if (text !== part.name) part.value = text;
        }
      }
    }

    // « Device1, Device2… » est un numéro d'export, pas une valeur.
    function dropSerialValues() {
      const values = raw.parts.map((p) => p.value).filter(Boolean);
      if (values.length < 20) return;
      const serial = values.filter((v) => /^[A-Za-z]+\d+$/.test(v)).length;
      if (new Set(values).size > values.length * 0.95 && serial > values.length * 0.8) for (const p of raw.parts) p.value = '';
    }

    // Fin du fichier : valeurs de diode de référence et vrais noms.
    function readTail(tail) {
      const diodes = new Map();
      const perNet = new Map();
      let json = null;
      let start = 0;
      let section = '';
      while (start < tail.length) {
        let stop = tail.indexOf(10, start);
        if (stop < 0) stop = tail.length;
        let line = str(tail.subarray(start, stop));
        start = stop + 1;
        const head = /^===([^{[]*)(.*)$/.exec(line);
        if (head) {
          section = head[1].trim();
          line = head[2];
        }
        if (!line) continue;
        const pin = /^=([^=]+)=([^=()]+)\(([^)]+)\)$/.exec(line);
        if (pin) diodes.set(pin[2] + '\u0001' + pin[3], pin[1]);
        else if (line[0] === '{' && !json) {
          try {
            json = JSON.parse(line);
          } catch (e) { /* bloc illisible : on garde le reste */ }
        } else if (section.startsWith('阻值')) {
          const net = /^([^=]+)=(OL|\d+)\.?$/.exec(line);
          if (net) perNet.set(net[1], net[2]);
        }
      }

      const list = (v) => (Array.isArray(v) ? v : []);
      const aliases = new Map();
      for (const p of list(json && json.part)) {
        for (const pad of list(p.pad)) {
          if (!pad.diode) continue;
          for (const n of [p.reference, p.alias]) if (n) diodes.set(n + '\u0001' + pad.name, String(pad.diode));
        }
        if (p.reference && p.alias) aliases.set(p.reference, p.alias);
      }
      const known = new Set(raw.parts.map((p) => p.name));
      const values = new Map(list(json && json.part).filter((p) => p.value).map((p) => [p.reference, String(p.value)]));

      for (const pin of raw.pins) {
        const d = diodes.get(raw.parts[pin.part].name + '\u0001' + pin.num);
        if (d !== undefined) pin.diode = d;
      }
      for (const part of raw.parts) {
        if (!part.value && values.has(part.name)) part.value = values.get(part.name);
        const alias = aliases.get(part.name);
        if (alias && !known.has(alias)) {
          known.add(alias);
          part.name = alias;
        }
      }

      const netNames = new Set(raw.pins.map((p) => p.net));
      const rename = new Map();
      for (const n of list(json && json.net)) {
        if (n.name && n.alias && netNames.has(n.name) && !netNames.has(n.alias)) {
          rename.set(n.name, n.alias);
          netNames.add(n.alias);
        }
      }
      if (rename.size) {
        for (const p of raw.pins) p.net = rename.get(p.net) || p.net;
        for (const p of raw.nails) p.net = rename.get(p.net) || p.net;
        for (const map of [raw.traces, raw.vias]) {
          for (const [from, to] of rename) {
            if (!map.has(from)) continue;
            map.set(to, map.get(from));
            map.delete(from);
          }
        }
      }
      raw.netDiodes = perNet;
    }
  }

  return { matches, parse };
})();
