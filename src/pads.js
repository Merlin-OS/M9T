/* Lecture des .pcb PADS (PowerPCB, PADS Layout), le fichier binaire du logiciel
 * de conception. Rien n'y est chiffré. Beaucoup de cartes de téléphones circulent
 * sous cette forme, redessinées à la main : même extension que les .pcb XZZ, mais
 * aucun rapport.
 *
 * Un répertoire donne la taille de chaque table, et les tables se suivent. Elles
 * sont enregistrées décalées : le début d'une fiche peut se trouver à la fin de
 * la table d'avant, et certaines valeurs d'une fiche sont rangées dans la suivante.
 *
 * Les pistes ne sont pas lues. Le lecteur dit si le fichier en contient.
 */
var SondePADS = (function () {
  'use strict';

  const MIL = 38100;
  const DEGREE = 1800000;
  const TESTED = 0x2027; // la seule version essayée avec un vrai fichier
  const END = '{2FE18320-6448-11d1-A412-000000000000}';

  // Taille d'une fiche dans chaque table utilisée.
  const SIZES = { 4: [64], 10: [112], 11: [20], 12: [12], 13: [20], 14: [112], 15: [36], 16: [8], 17: [224], 19: [88], 22: [112], 23: [416, 424], 24: [68] };
  const [PADS, DRAWINGS, PIECES, POINTS, ARCS, SHAPES, SPOTS, CHOICES, TYPES, PINS, PARTS, NETS, LINKS] = Object.keys(SIZES).map(Number);

  function matches(bytes) {
    return bytes.length > 0x200 && bytes[0] === 0 && bytes[1] === 0xff && bytes[3] === 0x20 && !(bytes[6] | bytes[7] | bytes[8] | bytes[9]);
  }

  function parse(bytes, tools) {
    const { BoardError, emptyRaw, polyline, note, decodeText } = tools;
    const broken = () => new BoardError('Ce .pcb PADS est incomplet ou abîmé.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const int = (at) => view.getInt32(at, true);
    const mil = (at) => view.getInt32(at, true) / MIL;
    const text = (at, max) => {
      let end = at;
      while (end < at + max && bytes[end]) end++;
      return decodeText(bytes.subarray(at, end)).trim();
    };
    const raw = emptyRaw('PCB (PADS)');

    try {
      const { count, size, start } = directory();
      const version = view.getUint16(2, true);
      if (version !== TESTED) note(raw, 'pads-version', 'version ' + version.toString(16));
      const shapes = readShapes(count, start);
      const parts = readParts(count, start, shapes);
      connect(count, start, parts);
      draw(count, start, parts, shapes);
      const tracks = countTracks(count, size, start);
      note(raw, tracks ? 'tracks-unread' : 'tracks-none', tracks > 0 ? tracks + ' morceaux' : '');
    } catch (e) {
      if (e instanceof RangeError || e instanceof TypeError) throw broken();
      throw e;
    }
    // Une carte redessinée n'a qu'une couche : ses deux faces sont côte à côte.
    raw.flat = raw.parts.every((p) => p.side === 'T') && !!SondeOutline.plan(raw);
    return raw;

    // -------------------------------------------------------------- tables

    function directory() {
      const n = int(26);
      if (n < 60 || n > 200 || int(30) !== n * 16) throw broken();
      if (!latin(bytes.length - 42, 38).startsWith(END)) throw broken();
      const count = [];
      const size = [];
      for (let i = 0; i < n; i++) {
        const at = 10 + 16 * i;
        count.push(int(at));
        size.push(int(at + 4));
        if (count[i] < 0 || size[i] < 0) throw broken();
      }
      const start = [];
      let at = 6 + 16 * n + size[2] + size[3];
      for (let i = 4; i < 30; i++) {
        start[i] = at;
        at += size[i];
      }
      if (at > bytes.length) throw broken();
      for (const [i, wanted] of Object.entries(SIZES)) {
        if (count[i] && !wanted.includes(size[i] / count[i])) throw new BoardError('Ce .pcb PADS vient d’une version du logiciel que Sonde ne sait pas encore lire.');
      }
      if (!count[PARTS]) throw new BoardError('Ce .pcb PADS ne contient aucun composant.');
      return { count, size, start };
    }

    function latin(at, n) {
      return String.fromCharCode(...bytes.subarray(at, at + n));
    }

    // Empreintes : la place et la pastille de chaque broche, autour de l'origine du composant.
    function readShapes(count, start) {
      const pads = [];
      for (let i = 0, at = start[PADS] - 28; i < count[PADS]; i++, at += 64) {
        pads.push({ w: mil(at + 28), drill: mil(at + 32), long: mil(at + 36), rot: int(at + 48) / DEGREE, code: bytes[at + 57] });
      }
      const list = [];
      for (let i = 0, at = start[SHAPES]; i < count[SHAPES]; i++, at += 112) {
        const shape = { name: text(at, 44), spots: [], lines: [] };
        const choice = new Map();
        for (let k = 0, c = start[CHOICES] + 8 * int(at + 44); k < int(at + 88); k++, c += 8) choice.set(int(c), pads[int(c + 4)]);
        const first = int(at + 68);
        const n = int(at + 72);
        if (first < 0 || n < 0 || first + n > count[SPOTS]) throw broken();
        for (let k = 0; k < n; k++) {
          const s = start[SPOTS] + 36 * (first + k);
          shape.spots.push({ x: mil(s), y: mil(s + 4), pad: choice.get(k + 1) || choice.get(0) || null });
        }
        list.push(shape);
      }
      return list;
    }

    function padOf(pad, rot, name) {
      if (!pad || !(pad.w > 0)) return null;
      // 0 ovale, 1 et 4 rectangulaires, 2 ronde, 3 carrée.
      if (pad.code > 4) {
        note(raw, 'pad-code', name);
        return null;
      }
      const long = pad.code === 2 || pad.code === 3 || !(pad.long > 0) ? pad.w : pad.long;
      return { w: long, h: pad.w, rot, round: pad.code === 0 || pad.code === 2, dx: 0, dy: 0 };
    }

    function readParts(count, start, shapes) {
      const parts = [];
      const base = start[PARTS] - 44;
      for (let i = 0; i < count[PARTS]; i++) {
        const at = base + 112 * i;
        const box = [0, 4, 8, 12].map((d) => mil(at + 76 + d));
        parts.push({
          name: text(at + 44, 16), x: mil(at + 60), y: mil(at + 64), rot: (int(at + 68) / DEGREE) * (Math.PI / 180), bottom: !!(bytes[at + 72] & 1),
          box, type: int(at + 112 + 4), shape: shapes[int(at + 112 + 8)] || null,
        });
      }

      // Le fichier garde l'encombrement de chaque composant : il prouve que les
      // broches sont bien placées, et dans quel sens tourne un composant du dessous.
      const place = (part, x, y, back) => {
        const a = back ? -part.rot : part.rot;
        const lx = part.bottom ? -x : x;
        return [part.x + lx * Math.cos(a) - y * Math.sin(a), part.y + lx * Math.sin(a) + y * Math.cos(a)];
      };
      const fits = (part, [x, y]) => x >= part.box[0] - 1 && x <= part.box[2] + 1 && y >= part.box[1] - 1 && y <= part.box[3] + 1;
      const score = (back) => parts.reduce((n, p) => n + (p.bottom && p.shape ? p.shape.spots.filter((s) => fits(p, place(p, s.x, s.y, back))).length : 0), 0);
      const reversed = score(true) > score(false);

      const types = start[TYPES] - 44;
      let read = 0;
      parts.forEach((part, i) => {
        const side = part.bottom ? 'B' : 'T';
        const back = part.bottom && reversed;
        part.place = (x, y) => place(part, x, y, back);
        part.first = raw.pins.length;
        const out = { name: part.name, side, mount: 'smd', value: '', pkg: '', body: [], rot: back ? -part.rot : part.rot };
        raw.parts.push(out);
        if (!part.name || !part.shape) {
          note(raw, 'part-unreadable', part.name || 'composant n° ' + (i + 1));
          return;
        }
        read++;
        // Souvent un simple numéro de rangement, qui n'apprend rien.
        if (!/^\d+$/.test(part.shape.name) && part.shape.name !== part.name) out.pkg = part.shape.name;
        const known = part.type >= 0 && part.type < count[TYPES];
        const pin = known ? int(types + 224 * (part.type + 1) + 4) : -1;
        const stop = !known ? -1 : part.type + 1 < count[TYPES] ? int(types + 224 * (part.type + 2) + 4) : count[PINS];
        let off = 0;
        part.shape.spots.forEach((s, k) => {
          // La première lettre est un code d'échange, pas le nom de la broche.
          const num = pin >= 0 && pin + k < stop ? text(start[PINS] + 88 * (pin + k) + 2, 16) : '';
          const [x, y] = part.place(s.x, s.y);
          if (!fits(part, [x, y])) off++;
          const turn = s.pad ? (s.pad.rot * Math.PI) / 180 : 0;
          const pad = padOf(s.pad, (back ? -part.rot : part.rot) + (part.bottom ? -turn : turn), part.name);
          const through = !!s.pad && s.pad.drill > 0;
          if (through) out.mount = 'th';
          raw.pins.push({ part: i, num: num || String(k + 1), x, y, r: pad ? Math.min(pad.w, pad.h) / 2 : 0, pad, net: '', side: through ? 'O' : side, through });
        });
        if (off) note(raw, 'part-box', part.name);
      });
      raw.expected = { parts: count[PARTS] };
      raw.read = { parts: read };
      return parts;
    }

    // Chaque liaison relie deux broches. Les groupes ainsi formés sont les nets, et
    // chaque net nomme une broche de son groupe.
    function connect(count, start, parts) {
      const up = raw.pins.map((_, i) => i);
      const root = (i) => {
        while (up[i] !== i) i = up[i] = up[up[i]];
        return i;
      };
      const pinAt = (part, n) => {
        const p = parts[part];
        return p && p.shape && raw.parts[part].name && n >= 1 && n <= p.shape.spots.length ? p.first + n - 1 : -1;
      };
      const links = [];
      for (let i = 0, at = start[LINKS] - 36; i < count[LINKS]; i++, at += 68) {
        const a = pinAt(int(at + 60), int(at + 68));
        const b = pinAt(int(at + 64), int(at + 72));
        if (a < 0 || b < 0) {
          note(raw, 'node-unknown', 'liaison n° ' + (i + 1));
          continue;
        }
        links.push(a);
        up[root(a)] = root(b);
      }
      const joined = new Map();
      for (const a of links) joined.set(root(a), (joined.get(root(a)) || 0) + 1);

      const names = new Map();
      const stride = count[NETS] ? (start[LINKS] - start[NETS]) / count[NETS] : 0;
      for (let i = 0, at = start[NETS] - 44; i < count[NETS]; i++, at += stride) {
        const name = text(at + 76, 48);
        const pin = pinAt(int(at + 64), int(at + 68));
        // Rangements internes du logiciel, sans broche à eux.
        if (!name || name.startsWith('___')) continue;
        if (pin < 0) {
          if (!name.startsWith('$$$')) note(raw, 'net-empty', name);
          continue;
        }
        const id = root(pin);
        const other = names.get(id);
        if (name.startsWith('$$$') && (other || !int(at + 60))) continue;
        if (other && !other.startsWith('$$$')) {
          note(raw, 'net-twice', other + ' et ' + name);
          continue;
        }
        names.set(id, name);
        if (int(at + 60) !== (joined.get(id) || 0)) note(raw, 'net-short', name);
      }
      let unnamed = 0;
      raw.pins.forEach((pin, i) => {
        const id = root(i);
        if (!names.has(id) && joined.has(id)) {
          names.set(id, 'Sans nom ' + ++unnamed);
          note(raw, 'net-unnamed', names.get(id));
        }
        pin.net = names.get(id) || '';
      });
    }

    // Dessins : contour de la carte, et cadre de chaque empreinte.
    function draw(count, start, parts, shapes) {
      const byName = new Map();
      for (const s of shapes) byName.set(s.name, byName.has(s.name) ? null : s);
      const border = [];
      const free = [];
      for (let i = 0, at = start[DRAWINGS] - 44; i < count[DRAWINGS]; i++, at += 112) {
        const next = at + 112;
        const kind = view.getUint16(next + 28, true);
        const n = int(next + 24);
        const piece = int(next + 8);
        const arcs = int(next + 16);
        const target = kind === 1 ? border : kind === 0 ? free : kind === 2 ? (byName.get(text(at + 44, 40)) || {}).lines : null;
        if (!target || !n) continue;
        if (piece < 0 || n < 0 || piece + n > count[PIECES]) throw broken();
        const x = mil(at + 88);
        const y = mil(at + 92);
        let point = int(next + 12);
        for (let k = 0; k < n; k++) {
          const p = start[PIECES] - 12 + 20 * (piece + k);
          const corners = int(p + 16);
          if (point < 0 || corners < 0 || point + corners > count[POINTS]) throw broken();
          for (const s of outline(bytes[p + 20], point, corners, arcs)) target.push([s[0] + x, s[1] + y, s[2] + x, s[3] + y]);
          point += corners;
        }
      }

      function outline(code, first, n, arcs) {
        const at = (i) => start[POINTS] + 12 * (first + i);
        const pts = [];
        if (code === 2 && n === 2) {
          // Un cercle : les deux bouts d'un diamètre.
          const [x1, y1, x2, y2] = [mil(at(0)), mil(at(0) + 4), mil(at(1)), mil(at(1) + 4)];
          const r = Math.hypot(x2 - x1, y2 - y1) / 2;
          for (let i = 0; i < 36; i++) pts.push([(x1 + x2) / 2 + r * Math.cos((i * Math.PI) / 18), (y1 + y2) / 2 + r * Math.sin((i * Math.PI) / 18)]);
          return polyline(pts, true);
        }
        for (let i = 0; i < n; i++) {
          pts.push([mil(at(i)), mil(at(i) + 4)]);
          const arc = int(at(i) + 8);
          if (arc < 0 || i + 1 >= n || arcs + arc >= count[ARCS]) continue;
          // Le cercle entier, puis l'angle de départ et l'ouverture en dixièmes de degré.
          const a = start[ARCS] + 20 * (arcs + arc);
          const [x0, y0, x1, y1] = [0, 4, 8, 12].map((d) => mil(a + d));
          const from = (view.getInt16(a + 16, true) * Math.PI) / 1800;
          const sweep = (view.getInt16(a + 18, true) * Math.PI) / 1800;
          const steps = Math.ceil(Math.abs(sweep) / (Math.PI / 18));
          for (let k = 1; k < steps; k++) {
            const t = from + (sweep * k) / steps;
            pts.push([(x0 + x1) / 2 + ((x1 - x0) / 2) * Math.cos(t), (y0 + y1) / 2 + ((y1 - y0) / 2) * Math.sin(t)]);
          }
        }
        return polyline(pts, code === 1);
      }

      parts.forEach((part, i) => {
        if (part.shape) for (const s of part.shape.lines) raw.parts[i].body.push(...part.place(s[0], s[1]), ...part.place(s[2], s[3]));
      });

      if (border.length) {
        raw.segs = border;
        return;
      }
      // Pas de contour déclaré : des lignes fermées qui entourent les broches en tiennent lieu.
      const closed = SondeOutline.loops(free);
      const around = closed.filter((path) => path.length > 3);
      const held = raw.pins.filter((p) => around.some((path) => SondeOutline.inside(path, p.x, p.y))).length;
      if (closed.added.length || held < raw.pins.length * 0.9) return;
      raw.segs = free;
      note(raw, 'outline-lines');
    }

    // Nombre de morceaux de piste, ou -1 si cette partie du fichier est illisible.
    function countTracks(count, size, start) {
      try {
        const paged = [65, 66, 45, 46, 47, 48, 41, 42, 74];
        const many = (k) => size[k] || 0;
        const pages = {};
        let at = start[26] + size[26] - 12 * paged.reduce((n, k) => n + many(k), 0);
        for (const k of paged) {
          pages[k] = 0;
          for (let i = 0; i < many(k); i++, at += 12) pages[k] += int(at + 8);
        }
        at = start[29] + size[29] + pages[41] * 188 + pages[42] * 80 + pages[45] * 124;
        let live = 0;
        for (let i = 0; i < pages[46]; i++, at += 40) if (int(at) >= 0 && int(at + 4)) live++;
        at += pages[47] * 24 + pages[48] * 864 + size[49] + live * 4 + size[51] + size[50];
        for (let k = 52; k < 62; k++) at += size[k];
        if (at < 0 || at + size[62] > bytes.length || (count[62] && size[62] / count[62] !== 48)) return -1;
        let n = 0;
        for (let i = 0; i < count[62]; i++) {
          // La table tourne sur elle-même : la dernière fiche commence à la fin.
          const flags = i + 1 < count[62] ? at + 32 + 48 * i + 32 : at + 16;
          if (!(int(flags) & 0x1100) && int(flags + 4) > 0) n++;
        }
        return n;
      } catch (e) {
        return -1;
      }
    }
  }

  return { matches, parse };
})();
