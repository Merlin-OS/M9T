/* Vérifie que chaque format redonne exactement la même carte.
 *   node tests/run.js      (ou jsc tests/run.js sur Mac, depuis la racine)
 */
const isNode = typeof process !== 'undefined' && process.versions && process.versions.node;
const SOURCES = ['crypt', 'geo', 'outline', 'xzz', 'pads', 'parsers', 'board', 'check', 'demo'].map((n) => 'src/' + n + '.js');
const print_ = isNode ? console.log : print;
const readBytes = isNode ? (p) => new Uint8Array(require('fs').readFileSync(p)) : (p) => new Uint8Array(read(p, 'binary'));
for (const f of SOURCES) {
  if (isNode) require('vm').runInThisContext(require('fs').readFileSync(f, 'utf8'), f);
  else load(f);
}

let failed = 0;
let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    print_('ok   ' + name);
  } catch (e) {
    failed++;
    print_('RATÉ ' + name + '\n     ' + e.message);
  }
}
function same(got, want, what) {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error((what || '') + '\n     obtenu  ' + a + '\n     attendu ' + b);
}
function throws(fn, check) {
  try {
    fn();
  } catch (e) {
    if (!check(e)) throw new Error('mauvaise erreur : ' + e.message);
    return;
  }
  throw new Error('aucune erreur levée');
}

const KEYS = {
  xzz: SondeCrypt.readKey('0x0123456789ABCDEF', 'xzz'),
  fz: Int32Array.from({ length: 44 }, (_, i) => Math.imul(0x9e3779b9, i + 1)),
};
const open = (name, keys) => SondeBoard.load(readBytes('tests/fixtures/' + name), name, keys === undefined ? KEYS : keys);

const PINS = [
  'C1.1 1200,300 PP3V3', 'C1.2 1200,340 GND', 'R1.1 900,500 SIG1', 'R1.2 940,500 PP3V3',
  'U1.1 450,450 PP3V3', 'U1.2 550,450 GND', 'U1.3 550,550 SIG1', 'U1.4 450,550 Non connecté',
];
const pinsOf = (b) => b.parts.flatMap((p) => p.pins.map((q) => `${p.name}.${q.num || q.order} ${Math.round(q.x)},${Math.round(q.y)} ${q.net.name}`));
const sidesOf = (b) => b.parts.map((p) => p.name + p.side).join(' ');

const FORMATS = {
  'plain.brd': 'BRD', 'encoded.brd': 'BRD', 'board.brd2': 'BRD2', 'plain.bdv': 'BDV', 'encoded.bdv': 'BDV', 'v1.bvr': 'BVR',
  'v3.bvr': 'BVR 3', 'gencad.cad': 'GenCAD', 'panel.cad': 'CAD', 'plain.fz': 'FZ', 'encrypted.fz': 'FZ',
  'phone.pcb': 'PCB (XZZ)', 'phone-xor.pcb': 'PCB (XZZ)', 'pads.pcb': 'PCB (PADS)',
};
for (const [file, format] of Object.entries(FORMATS)) {
  test(file, () => {
    const b = open(file);
    same(b.format, format, 'format');
    same(pinsOf(b), PINS, 'broches');
    same(sidesOf(b), b.flat ? 'C1T R1T U1T' : 'C1B R1T U1T', 'faces');
    const box = Object.values(b.bounds).map(Math.round);
    if (!b.outlineGuessed) same(box, [0, 0, 2000, 1000], 'contour');
    if (!b.outlineGuessed) same(b.outline.length, 1, 'contour fermé');
    if (!['v3.bvr', 'panel.cad', 'pads.pcb'].includes(file)) same(b.pins.filter((p) => p.test).map((p) => [p.x, p.y, p.net.name]), [[1500, 800, 'SIG1']], 'point de test');
  });
}

test('valeurs des composants (GenCAD, FZ, PCB)', () => {
  same(open('gencad.cad').parts.map((p) => p.value), ['22uF', '10K', 'PMIC']);
  same(open('phone.pcb').parts.map((p) => p.value), ['22uF', '10K', 'PMIC']);
  same(open('plain.fz').parts.map((p) => p.desc), ['22uF', '10K', 'PMIC']);
});
test('diodes de référence du .pcb', () => {
  const b = open('phone.pcb');
  same(b.netByName.get('PP3V3').diode, '0,452');
  same(b.netByName.get('SIG1').diode, 'OL');
  same(b.netByName.get('GND').diode, '0,000');
  same(b.partByName.get('R1').pins[1].diode, '0,451');
});
if (typeof TextDecoder !== 'undefined') test('tensions et description des lignes du .pcb', () => {
  const b = open('pack.pcb');
  same(b.nets.find((n) => n.name === 'PP1V8_S2').volt, '1,800');
  same(b.nets.find((n) => n.name === 'PP_VDD_MAIN').about, '主供电');
});

test('pistes et vias par net', () => {
  same(open('phone.pcb').netByName.get('SIG1').traces.slice(0, 5), [550, 550, 900, 500, 1]);
  same(open('phone.pcb').netByName.get('SIG1').vias.slice(0, 2), [700, 520]);
  same(open('gencad.cad').netByName.get('SIG1').traces.slice(0, 5), [550, 550, 900, 500, 1]);
});
// Compare une carte repliée à la position attendue de chaque broche.
function folded(b, truth, face) {
  const shift = {};
  const place = (no, x, y, what) => {
    const d = [x, y];
    shift[no] = shift[no] || d;
    if (Math.hypot(d[0] - shift[no][0], d[1] - shift[no][1]) > 0.02) throw new Error('mal placé : ' + what);
  };
  for (const [name, [side, no, pins]] of Object.entries(truth.parts)) {
    const part = b.partByName.get(name);
    if (!part || part.side !== face(side)) throw new Error('mauvaise face : ' + name);
    const byNum = new Map(part.pins.map((p) => [p.num, p]));
    for (const [num, x, y] of pins) place(no, byNum.get(num).x - x, byNum.get(num).y - y, name + '.' + num);
  }
  const tests = b.pins.filter((p) => p.test);
  same(tests.length, truth.tests.length, 'points de test');
  truth.tests.forEach(([side, no, net, x, y], i) => {
    same([tests[i].side, tests[i].net.name, tests[i].name], [face(side), net, 'TP' + (i + 1)], 'point de test');
    place(no, tests[i].x - x, tests[i].y - y, 'point de test ' + i);
  });
}
const readText = (p) => String.fromCharCode.apply(null, readBytes(p));
const TRUTH = JSON.parse(readText('tests/fixtures/pack.json'));

test('téléphone à deux étages : faces repliées, cartes séparées', () => {
  const b = open('pack.pcb');
  same([b.flat, b.foldable, b.boards, b.outline.length], [false, true, 2, 4]);
  folded(b, TRUTH, (s) => s);
  // Les pistes suivent : une broche seule sur sa face n'en a pas, d'où la marge.
  let on = 0;
  let all = 0;
  for (const net of b.nets) {
    if (!net.traces.length) continue;
    for (const p of net.pins) {
      if (!p.part) continue;
      all++;
      for (let i = 0; i < net.traces.length; i += 6) {
        if (Math.min(Math.hypot(net.traces[i] - p.x, net.traces[i + 1] - p.y), Math.hypot(net.traces[i + 2] - p.x, net.traces[i + 3] - p.y)) < 0.02) {
          on++;
          break;
        }
      }
    }
  }
  if (on < all * 0.99) throw new Error(`pistes décalées : ${on} broches sur ${all}`);
});

test('téléphone : mise à plat et échange des faces', () => {
  const load_ = (layout) => SondeBoard.load(readBytes('tests/fixtures/pack.pcb'), 'pack.pcb', KEYS, layout);
  const flat = load_({ flat: true });
  same([flat.flat, flat.foldable, flat.boards], [true, true, 1]);
  const swapped = load_({ swap: true });
  same([swapped.flat, swapped.swapped], [false, true]);
  for (const [name, [side]] of Object.entries(TRUTH.parts)) same(swapped.partByName.get(name).side, side === 'T' ? 'B' : 'T', name);
});

test('fichier de téléphone enregistré en miroir : remis à l’endroit', () => {
  const raw = SondeParsers.parseRaw(readBytes('tests/fixtures/pack.pcb'), 'pack.pcb', KEYS);
  // Les puces numérotées ne sont pas assez nombreuses dans ce petit fichier : on en ajoute.
  const chip = (cx, cy) => {
    const part = raw.parts.push({ name: 'X' + raw.parts.length, side: 'T', mount: 'smd', value: '' }) - 1;
    [[-10, 10], [-10, 0], [-10, -10], [10, -10], [10, 0], [10, 10]].forEach(([x, y], i) => raw.pins.push({ part, num: String(i + 1), x: cx + x, y: cy + y, r: 2, net: 'GND', side: 'T' }));
  };
  for (let i = 0; i < 10; i++) chip(50100 + i * 20, 50500);
  const straight = SondeOutline.winding(raw);
  for (const p of raw.pins.concat(raw.nails)) p.x = 101000 - p.x;
  for (const s of raw.segs) [s[0], s[2]] = [101000 - s[0], 101000 - s[2]];
  const turned = SondeOutline.winding(raw);
  same([turned.cw, turned.ccw], [straight.ccw, straight.cw]);
  SondeOutline.fold(raw, SondeOutline.plan(raw));
  const face = SondeOutline.winding({ parts: raw.parts, pins: raw.pins.filter((p) => raw.parts[p.part].side === 'T') });
  if (face.cw || !face.ccw && !SondeOutline.winding(raw).cw) throw new Error('dessus toujours en miroir : ' + JSON.stringify(face));
});

test('deux cartes voisines qui ne sont pas le miroir l’une de l’autre restent à plat', () => {
  const ell = (dx) => [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100], [0, 0]].map(([x, y]) => [x + dx, y]);
  const segs = (pts) => pts.slice(1).map((p, i) => [...pts[i], ...p]);
  const raw = { parts: [{ name: 'A' }, { name: 'B' }], pins: [{ part: 0, x: 20, y: 20, num: '1' }, { part: 1, x: 140, y: 20, num: '1' }], nails: [], segs: segs(ell(0)).concat(segs(ell(120))) };
  same(SondeOutline.plan(raw), null);
  raw.segs = segs(ell(0)).concat(segs(ell(0).map(([x, y]) => [220 - x, y])));
  same(SondeOutline.plan(raw).pairs.length, 1);
  // Un cadre de feuille autour des deux ne change rien.
  raw.segs.push(...segs([[-20, -20], [240, -20], [240, 120], [-20, 120], [-20, -20]]));
  same(SondeOutline.plan(raw).pairs.length, 1, 'avec un cadre');
});

test('contour : arrondis très fins, doublons et coins oubliés', () => {
  const fine = [];
  for (let i = 0; i < 40; i++) {
    const at = (k) => [3 * Math.cos((k * Math.PI) / 20), 3 * Math.sin((k * Math.PI) / 20)];
    fine.push([...at(i), ...at(i + 1)]);
  }
  const shuffled = fine.map((_, i) => fine[(i * 7) % 40]).concat([fine[3], fine[9]]);
  const one = SondeOutline.loops(shuffled);
  same([one.length, one[0].length], [1, 41]);
  // Un carré dont les quatre coins manquent, comme dans certains exports KiCad.
  const gaps = SondeOutline.loops([[5, 0, 95, 0], [100, 5, 100, 95], [95, 100, 5, 100], [0, 95, 0, 5]]);
  same([gaps.length, gaps[0].length], [1, 9]);
});

test('noms et types de lignes, y compris ceux de KiCad', () => {
  const kinds = { '/3V3': 'pwr', '/alim/5V': 'pwr', '3.3V': 'pwr', AVCC: 'pwr', USB_VBUS: 'pwr', PP1V8_S2: 'pwr', '+BATT': 'pwr', PP3V3_EN: 'sig', VBUS_DET: 'sig', '/GNDPLL0': 'gnd', GND: 'gnd', 'unconnected-(U1-Pad3)': 'nc', NC: 'nc', '/USB_DP': 'sig', 'PA03/VREFA': 'sig', 'PP_VDD_MAIN/VDD_MAIN_SNS': 'pwr', 'PP1V1_SDRAM/BUCK4_FB': 'pwr', 'PA08/I2S/SD1': 'sig', '/alim/PP3V3_EN': 'sig' };
  for (const [name, kind] of Object.entries(kinds)) same(SondeBoard.netKind(name), kind, name);
  const cad = '$HEADER\nGENCAD 1.4\nUNITS THOU\n$ENDHEADER\n$SHAPES\nSHAPE S\nPIN 1 P 0 0 TOP 0 0\nPIN 2 P 50 0 TOP 0 0\n$ENDSHAPES\n$COMPONENTS\n'
    + 'COMPONENT "R1"\nDEVICE "DEV_R1"\nPLACE 0 0\nLAYER TOP\nROTATION 0\nSHAPE "S" 0 0\nTEXT 0 0 40 0 0 SILKSCREEN_TOP "R1" 0 0 1 1\nTEXT 0 0 40 0 0 SILKSCREEN_TOP "4k7" 0 0 1 1\n'
    + 'COMPONENT "C1"\nDEVICE "CL05"\nPLACE 200 0\nLAYER BOTTOM\nROTATION 0\nSHAPE "S" 0 FLIP\nSHEET "RefDes: C1, Value: 1uF"\n$ENDCOMPONENTS\n'
    + '$SIGNALS\nSIGNAL "/~{RESET}"\nNODE R1 1\nNODE C1 1\nSIGNAL "A{slash}B"\nNODE R1 2\n$ENDSIGNALS\n';
  const b = SondeBoard.load(Uint8Array.from(cad, (c) => c.charCodeAt(0)), 'k.cad', {});
  same(b.parts.map((p) => [p.name, p.value, p.desc]), [['C1', '1uF', 'CL05'], ['R1', '4k7', '']]);
  same(b.nets.map((n) => n.name).sort(), ['/RESET#', 'A/B', 'Non connecté']);
});

test('clé absente ou fausse', () => {
  const need = (kind, wrong) => (e) => e instanceof SondeParsers.KeyError && e.kind === kind && e.wrong === wrong;
  throws(() => open('phone.pcb', {}), need('xzz', false));
  throws(() => open('phone.pcb', { xzz: SondeCrypt.readKey('1111111111111111', 'xzz') }), need('xzz', true));
  throws(() => open('encrypted.fz', {}), need('fz', false));
  throws(() => open('encrypted.fz', { fz: new Int32Array(44) }), need('fz', true));
  same(SondeCrypt.readKey('123', 'xzz'), null);
});
test('PADS : une carte redessinée, deux faces côte à côte', () => {
  const b = open('pads-flat.pcb');
  const of = (name) => b.partByName.get(name);
  const at = (p) => [Math.round(p.x), Math.round(p.y)];
  same([b.flat, b.foldable, b.outlineGuessed, b.outline.length], [false, true, false, 2], 'pliage et contour');
  same(Object.values(b.bounds).map(Math.round), [0, 0, 800, 900], 'contour');
  same(b.parts.map((p) => p.name + p.side), ['C1T', 'C2B', 'FX1B', 'Q1T', 'U1T', 'U2B'], 'faces');
  same(at(of('U1').pins[0]), [260, 340], 'A1 dessus');
  same(at(of('U2').pins[0]), [440, 260], 'A1 dessous, replié et tourné');
  same([b.votes.good, b.votes.bad, b.turned], [2, 0, false], 'sens des puces à billes');
  // Les numéros viennent du type ; au-delà, l'empreinte compte ses broches elle-même.
  same(of('Q1').pins.map((p) => p.num), ['C', 'B', 'E', '4'], 'noms de broches');
  same([of('Q1').pins[3].pad.w, of('Q1').pins[3].pad.h, of('Q1').pins[3].pad.round], [60, 30, true], 'pastille propre à une broche');
  same(of('Q1').pkg + '|' + of('U1').pkg, 'SOT-4|', 'boîtier : jamais un simple numéro');
});

test('PADS : composants inclinés, dessus, dessous et retournés', () => {
  const tilt = (a) => { const d = (a * 180) / Math.PI; return Math.round(((d % 180) + 180) % 180); };
  const flat = open('pads-flat.pcb');
  // Un cadre incliné du mauvais côté serait plus grand que le dessin (64 sur 16).
  for (const name of ['C1', 'C2']) same(Math.round(SondeGeo.area(flat.partByName.get(name).real)), 1024, name);
  same(['C1', 'C2'].map((n) => tilt(flat.partByName.get(n).pins[0].pad.rot)), [30, 150], 'pastilles');
  const bytes = Uint8Array.from(readBytes('tests/fixtures/pads.pcb'));
  const check = (b, why) => {
    const c1 = b.partByName.get('C1');
    same(pinsOf(b), PINS, why);
    same([Math.round(SondeGeo.area(c1.real)), tilt(c1.pins[0].pad.rot)], [6400, 60], why);
  };
  check(SondeBoard.load(bytes, 'a.pcb', {}), 'angle vu de dessus');
  // Même carte, angle noté vu de dessous : l'encombrement enregistré tranche.
  const at = bytes.findIndex((c, i) => c === 67 && bytes[i + 1] === 49 && !bytes[i + 2] && !bytes[i - 1]);
  const view = new DataView(bytes.buffer);
  same(view.getInt32(at + 24, true), 60 * 1800000, 'fiche de C1');
  view.setInt32(at + 24, -60 * 1800000, true);
  check(SondeBoard.load(bytes, 'a.pcb', {}), 'angle vu de dessous');
});

test('PADS : les liaisons du fichier, ni plus ni moins', () => {
  const b = open('pads-flat.pcb');
  const net = (name) => b.nets.find((n) => n.name === name).pins.map((p) => p.part.name + '.' + p.num).sort().join(' ');
  same(net('GND'), 'C1.2 FX1.1 FX1.2 Q1.C U2.A3', 'GND');
  same(net('USB_RST/RESET_L'), 'C2.1 U1.E5 U2.A1', 'ligne présente sur les deux faces');
  same(net('PP1V8'), 'C1.1 U1.A2', 'le vrai nom passe avant celui du logiciel');
  same(net('Sans nom 1'), 'Q1.B Q1.E', 'ligne que rien ne nomme');
  // NC est un rangement, pas une ligne : ces broches ne sont pas reliées entre elles.
  const nc = b.partByName.get('U1').pins[0].net;
  same([nc.kind, nc === b.partByName.get('U2').pins[24].net, b.nets.some((n) => n.name === 'NC')], ['nc', true, false], 'NC');
  same([...b.log.keys()].sort(), ['net-unnamed', 'outline-lines', 'tracks-none'], 'ce qui est signalé');
  same([...open('pads.pcb').log.keys()], ['tracks-unread'], 'pistes présentes mais non lues');
});

test('PADS : version inconnue signalée, disposition inconnue refusée', () => {
  const bytes = Uint8Array.from(readBytes('tests/fixtures/pads.pcb'));
  bytes[2] = 0x26;
  same([...SondeBoard.load(bytes, 'a.pcb', {}).log.keys()], ['pads-version', 'tracks-unread']);
  new DataView(bytes.buffer).setInt32(14 + 16 * 22, 96 * 3, true); // fiches de composant plus courtes
  throws(() => SondeBoard.load(bytes, 'a.pcb', {}), (e) => e instanceof SondeParsers.BoardError && /version/.test(e.message));
});

test('composant en L : sa vraie forme, à l’écran comme au clic', () => {
  const b = open('pads-flat.pcb');
  const fx = b.partByName.get('FX1');
  same([fx.shape.length, b.partByName.get('U1').shape], [1, null]);
  same(b.partByName.get('Q1').shape, null, 'dessiné en trois morceaux : un seul cadre');
  same(Math.round(SondeGeo.area(fx.box)), 120000, 'cadre droit');
  const under = (x, y) => { const h = SondeGeo.hit(b, 'B', x, y, 1, 0); return h && h.part.name; };
  same([under(500, 70), under(640, 200), under(400, 300), under(300, 300)], ['FX1', 'FX1', 'U2', null], 'clic dans la forme, puis dans son creux');
  const inside = fx.label.every(([x, y]) => SondeOutline.inside(fx.shape[0], x * 0.98 + (fx.label[0][0] + fx.label[2][0]) * 0.01, y * 0.98 + (fx.label[0][1] + fx.label[2][1]) * 0.01));
  same(inside, true, 'nom écrit dans la forme');
});

test('fichiers abîmés ou inconnus : une erreur claire, jamais un plantage', () => {
  const clear = (e) => e instanceof SondeParsers.BoardError;
  for (const name of Object.keys(FORMATS)) {
    const bytes = readBytes('tests/fixtures/' + name);
    for (const part of [0, 0.02, 0.3, 0.6, 0.9]) {
      try {
        SondeBoard.load(bytes.slice(0, Math.floor(bytes.length * part)), name, KEYS);
      } catch (e) {
        if (!clear(e)) throw new Error(name + ' coupé à ' + part + ' : ' + e);
      }
    }
  }
  const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  throws(() => SondeBoard.load(text('%PDF-1.7'), 'a.pdf'), clear);
  throws(() => SondeBoard.load(text('bonjour'), 'a.txt'), clear);
});

test('lecture des valeurs saisies', () => {
  const r = SondeBoard.readValue;
  same([r('0,452', 'd'), r('452', 'd'), r('452m', 'd'), r('OL', 'd') === Infinity, r('4k7', 'o'), r('10 kΩ', 'o'), r('1M', 'o'), r('0R', 'o'), r('3,3V', 'v'), r('abc', 'v'), r('', 'v')],
    [0.452, 0.452, 0.452, true, 4700, 10000, 1e6, 0, 3.3, null, null]);
});
test('verdict des mesures', () => {
  const j = (m, r, mode, kind) => SondeBoard.judge({ m, r }, mode, kind || 'sig').state;
  same([j('0,460', '0,452', 'd'), j('0,300', '0,452', 'd'), j('0,001', '0,452', 'd'), j('OL', '0,452', 'd'), j('OL', 'OL', 'd'), j('0,001', '', 'd'), j('0', '', 'd', 'gnd'), j('', '0,452', 'd'), j('3,28', '3,3', 'v'), j('2,1', '3,3', 'v')],
    ['ok', 'bad', 'bad', 'bad', 'ok', 'warn', '', '', 'ok', 'bad']);
});
test('import d’une liste de valeurs', () => {
  same([...SondeBoard.readBOM('Designator,Comment\n"C1, C2",100nF\nR1,10K')], [['C1', '100nF'], ['C2', '100nF'], ['R1', '10K']]);
  same([...SondeBoard.readBOM('R1;4,7K\nR2;0R')], [['R1', '4,7K'], ['R2', '0R']]);
});
test('net de l’autre côté d’un composant', () => {
  const b = open('plain.brd');
  same(SondeBoard.across(b.partByName.get('R1'), b.netByName.get('SIG1')).name, 'PP3V3');
  same(SondeBoard.across(b.partByName.get('U1'), b.netByName.get('SIG1')), null);
});
test('carte de démonstration', () => {
  const b = SondeBoard.load(Uint8Array.from(SondeDemo.file(), (c) => c.charCodeAt(0)), 'demo.cad');
  if (b.parts.length < 150 || b.nets.length < 100) throw new Error(b.parts.length + ' composants, ' + b.nets.length + ' nets');
  // Aucun composant ne doit en chevaucher un autre sur la même face.
  const boxes = b.parts.map((p) => ({ p, x0: Math.min(...p.box.map((c) => c[0])), x1: Math.max(...p.box.map((c) => c[0])), y0: Math.min(...p.box.map((c) => c[1])), y1: Math.max(...p.box.map((c) => c[1])) }));
  const hits = [];
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((c) => {
    if (a.p.side !== c.p.side && a.p.side !== 'O' && c.p.side !== 'O') return;
    if (a.x0 < c.x1 && c.x0 < a.x1 && a.y0 < c.y1 && c.y0 < a.y1) hits.push(a.p.name + '/' + c.p.name);
  }));
  same(hits, [], 'chevauchements');
});

// ------------------------------------------------ positions, faces et clics

const bytesOf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const textOf = (name) => { const b = readBytes('tests/fixtures/' + name); let s = ''; for (const c of b) s += String.fromCharCode(c); return s; };
const loadText = (s, name) => SondeBoard.load(bytesOf(s), name || 'essai', KEYS);
const swap = (s, from, to) => { if (!s.includes(from)) throw new Error('texte introuvable : ' + from); return s.replace(from, to); };
const levels = (b) => SondeCheck.run(b).checks.filter((c) => c.level !== 'ok').map((c) => c.code + ':' + c.n);
const bads = (b) => SondeCheck.run(b).checks.filter((c) => c.level === 'bad').map((c) => c.code + ':' + c.n);
const VIEWS = [];
for (const side of ['T', 'B']) for (const rot of [0, 1, 2, 3]) for (const scale of [0.04, 0.9, 18]) VIEWS.push({ x: 1234.5, y: -678.25, rot, side, scale });

test('écran ↔ carte : aller-retour exact, toutes rotations, faces et zooms', () => {
  for (const v of VIEWS) {
    const m = SondeGeo.matrix(v, 1013, 677);
    for (const [x, y] of [[0, 0], [1234.5, -678.25], [98765.4, -4321], [-0.01, 0.02]]) {
      const back = SondeGeo.toWorld(m, ...SondeGeo.toScreen(m, x, y));
      if (Math.hypot(back[0] - x, back[1] - y) > 1e-6) throw new Error(JSON.stringify(v) + ' : ' + back + ' au lieu de ' + [x, y]);
    }
    const mid = SondeGeo.toScreen(m, v.x, v.y);
    same([Math.round(mid[0] * 10), Math.round(mid[1] * 10)], [5065, 3385], 'le centre de la vue est au centre de l’écran');
  }
});

// Vue de dessous, la gauche et la droite s'échangent, jamais le haut et le bas.
test('retourner la carte échange gauche et droite seulement', () => {
  const at = (side) => { const m = SondeGeo.matrix({ x: 0, y: 0, rot: 0, scale: 1, side }, 200, 200); return SondeGeo.toScreen(m, 30, 40).map(Math.round); };
  same([at('T'), at('B')], [[130, 60], [70, 60]]);
});

test('cliquer au centre d’une broche choisit cette broche, sur toutes les cartes de test', () => {
  let tries = 0;
  for (const file of [...Object.keys(FORMATS), 'pack.pcb']) {
    const b = open(file);
    for (const p of b.pins) {
      for (const side of b.flat ? ['T'] : p.side === 'O' ? ['T', 'B'] : [p.side]) {
        for (const rot of [0, 1, 2, 3]) {
          const m = SondeGeo.matrix({ x: p.x + 40, y: p.y - 25, rot, side, scale: 1.5 }, 900, 600);
          const at = [p.x + (p.pad ? p.pad.dx : 0), p.y + (p.pad ? p.pad.dy : 0)];
          const got = SondeGeo.hit(b, side, ...SondeGeo.toWorld(m, ...SondeGeo.toScreen(m, ...at)), 1 / 1.5, 3);
          if (!got || !got.pin || (got.pin !== p && Math.hypot(got.pin.x - p.x, got.pin.y - p.y) > 1)) throw new Error(`${file} ${SondeCheck.pinName(p)} : ${got && got.pin ? SondeCheck.pinName(got.pin) : 'rien'}`);
          tries++;
        }
      }
    }
  }
  if (tries < 3600) throw new Error('trop peu d’essais : ' + tries);
});

test('la face cachée ne répond jamais au clic', () => {
  const b = open('gencad.cad');
  const [p] = b.partByName.get('C1').pins;
  same(SondeGeo.hit(b, 'T', p.x, p.y, 1, 3), null, 'dessus');
  same(SondeGeo.hit(b, 'B', p.x, p.y, 1, 3).pin.net.name, 'PP3V3', 'dessous');
  same(SondeGeo.hit(b, 'B', p.x, p.y, 1, 3, () => false), null, 'composant masqué');
});

test('forme des pastilles : la distance suit la rotation', () => {
  const pin = { x: 100, y: 50, pad: { w: 40, h: 10, rot: Math.PI / 2, round: false, dx: 0, dy: 0 } };
  same([[100, 69], [100, 71], [106, 50], [104, 50]].map(([x, y]) => SondeGeo.distance(pin, x, y) <= 0), [true, false, false, true]);
  const long = { x: 0, y: 0, pad: { w: 40, h: 10, rot: 0, round: true, dx: 0, dy: 0 } };
  same([[19, 0], [19, 4], [10, 4.5]].map(([x, y]) => SondeGeo.distance(long, x, y) <= 0), [true, false, true]);
});

test('grande carte : 60 000 broches, clics instantanés', () => {
  const raw = { format: 'essai', unit: 1, parts: [], pins: [], nails: [], segs: [], traces: new Map(), vias: new Map(), log: new Map(), expected: {}, counts: {} };
  for (let i = 0; i < 6000; i++) {
    raw.parts.push({ name: 'U' + i, side: i % 2 ? 'B' : 'T', mount: 'smd' });
    for (let k = 0; k < 10; k++) raw.pins.push({ part: i, num: String(k + 1), net: 'N' + ((i * 7 + k) % 9000), x: (i % 100) * 200 + (k % 5) * 25, y: Math.floor(i / 100) * 200 + (k > 4 ? 60 : 0) });
  }
  const b = SondeBoard.build(raw, 'grande');
  const t0 = Date.now();
  for (let i = 0; i < 20000; i++) {
    const p = b.pins[(i * 37) % b.pins.length];
    if (SondeGeo.hit(b, p.side, p.x, p.y, 1, 3).pin !== p) throw new Error('mauvaise broche');
  }
  const ms = Date.now() - t0;
  if (ms > 4000) throw new Error('20 000 clics en ' + ms + ' ms');
});

// ------------------------------------------ ce que les lecteurs refusent d'inventer

test('position illisible : la broche n’est pas placée, et le rapport le dit', () => {
  const cases = {
    'plain.brd': ['900 500 -99', '9x0 500 -99'], 'board.brd2': ['900 500 3 1', '900 5?0 3 1'], 'v1.bvr': ['0.900\t0.500', '\t0.500'],
    'v3.bvr': ['PIN_ORIGIN 40 0', 'PIN_ORIGIN 40'], 'panel.cad': ['R1-1 0.900 0.500', 'R1-1 --- 0.500'],
  };
  for (const [file, [from, to]] of Object.entries(cases)) {
    const b = loadText(swap(textOf(file), from, to), file);
    same(b.partByName.get('R1').pins.length, 1, file + ' : broches restantes');
    same(b.partByName.get('U1').pins.length, 4, file + ' : autres composants intacts');
    same(b.pins.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || (p.x === 0 && p.y === 0)), false, file + ' : aucun point à l’origine');
    if (!bads(b).includes('pin-coord:1')) throw new Error(file + ' : ' + bads(b));
  }
});

test('broche d’un composant inconnu : gardée à sa place, signalée', () => {
  const b = loadText(swap(textOf('panel.cad'), 'C_PIN R1-2 ', 'C_PIN R9-2 '), 'panel.cad');
  const [p] = b.pins.filter((q) => q.orphan);
  same([p.x, p.y, p.net.name, p.part, p.test], [940, 500, 'PP3V3', null, false]);
  same(bads(b), ['pin-orphan:1']);
});

test('fichier coupé : les totaux annoncés ne sont pas atteints', () => {
  const s = textOf('plain.brd');
  const b = loadText(s.slice(0, s.indexOf('1200 300 -99')), 'plain.brd');
  same(bads(b), ['counts:2']);
  same(SondeCheck.run(b).checks[0].items.map((i) => i.text), ['broches : 8 dans l’en-tête, 6 trouvées', 'points de test : 1 dans l’en-tête, 0 trouvés']);
});

test('ligne inexistante dans un BRD2 : broche sans liaison, signalée', () => {
  const b = loadText(swap(textOf('board.brd2'), '900 500 3 1', '900 500 77 1'), 'board.brd2');
  same(b.partByName.get('R1').pins[0].net.name, 'Non connecté');
  same(bads(b), ['net-unknown:1']);
});

test('les broches « (NC) » ne sont pas reliées entre elles', () => {
  const b = loadText(textOf('plain.bdv').replace('4 4 0.450 0.550 1 ', '4 4 0.450 0.550 1 (NC)'), 'plain.bdv');
  const p = b.partByName.get('U1').pins[3];
  same([p.net.name, p.net.kind], ['Non connecté', 'nc']);
});

test('deux lignes différentes au même endroit : signalé, rien n’est fusionné', () => {
  const b = loadText(swap(textOf('plain.brd'), '940 500 -99', '900 500 -99'), 'plain.brd');
  same(bads(b), ['clash:1']);
  same(b.partByName.get('R1').pins.map((p) => p.net.name), ['SIG1', 'PP3V3']);
});

test('point de test sur une broche : même ligne = broche accessible, autre ligne = signalé', () => {
  const one = loadText(swap(textOf('plain.brd'), '1 1500 800 1 SIG1', '1 900 500 1 SIG1'), 'plain.brd');
  same([one.pins.length, one.partByName.get('R1').pins[0].probe], [8, true]);
  const two = loadText(swap(textOf('plain.brd'), '1 1500 800 1 SIG1', '1 900 500 1 GND'), 'plain.brd');
  same([two.pins.length, levels(two).includes('nail-conflict:1')], [9, true]);
  const far = loadText(swap(textOf('plain.brd'), '1 1500 800 1 SIG1', '1 900 500 2 SIG1'), 'plain.brd');
  same([far.pins.length, far.partByName.get('R1').pins[0].probe], [9, false], 'même endroit, autre face');
});

test('toutes les cartes de test passent la vérification sans anomalie grave', () => {
  for (const file of [...Object.keys(FORMATS), 'pack.pcb']) same(bads(open(file)), [], file);
});

// --------------------------------------------------------- faces et empreintes

test('BVR 3 : une broche traversante est sur les deux faces', () => {
  const b = loadText(swap(textOf('v3.bvr'), 'PART_ORIGIN 900 500\r\n   PART_MOUNT SMD', 'PART_ORIGIN 900 500\r\n   PART_MOUNT Through hole'), 'v3.bvr');
  same(b.partByName.get('R1').pins.map((p) => p.side), ['O', 'O']);
  same(b.partByName.get('U1').pins.map((p) => p.side), ['T', 'T', 'T', 'T']);
});

const gencad = (o) => ['$HEADER', 'GENCAD 1.4', 'UNITS USER 1000', '$ENDHEADER', '$BOARD', ...(o.board || ['LINE 0 0 1000 0', 'LINE 1000 0 1000 800', 'LINE 1000 800 0 800', 'LINE 0 800 0 0']), '$ENDBOARD',
  '$PADS', 'PAD P RECTANGULAR -1', 'RECTANGLE -20 -5 40 10', '$ENDPADS', '$PADSTACKS', 'PADSTACK HAUT 0', 'PAD P TOP 0 0', 'PADSTACK BAS 0', 'PAD P BOTTOM 0 0', 'PADSTACK TROU 12', 'PAD P TOP 0 0', 'PAD P BOTTOM 0 0',
  'PADSTACK DEUX 0', 'PAD P TOP 0 0', 'PAD P BOTTOM 0 0', 'PADSTACK PATE 0', 'PAD P SOLDERPASTE_TOP 0 0', '$ENDPADSTACKS', '$SHAPES', ...o.shapes, '$ENDSHAPES', '$COMPONENTS', ...o.comps, '$ENDCOMPONENTS', '$SIGNALS', ...(o.nets || []), '$ENDSIGNALS',
  '$TRACKS', 'TRACK 0 8', 'TRACK 1 1', '$ENDTRACKS', '$ROUTES', ...(o.routes || []), '$ENDROUTES'].join('\r\n');

test('GenCAD : connecteur de bord, broches sur les deux faces', () => {
  const b = loadText(gencad({
    shapes: ['SHAPE BORD', 'PIN 1 HAUT 0 0 TOP 0 0', 'PIN 2 BAS 0 0 TOP 0 0', 'PIN 3 TROU 50 0 TOP 0 0', 'PIN 4 DEUX 100 0 TOP 0 0'],
    comps: ['COMPONENT J1', 'PLACE 200 300', 'LAYER TOP', 'ROTATION 0', 'SHAPE BORD 0 0', 'COMPONENT J2', 'PLACE 600 300', 'LAYER BOTTOM', 'ROTATION 0', 'SHAPE BORD MIRRORX FLIP'],
    nets: ['SIGNAL A', 'NODE J1 1', 'NODE J2 1', 'SIGNAL B', 'NODE J1 2', 'NODE J2 2'],
  }), 'bord.cad');
  same(b.parts.map((p) => p.name + ' ' + p.pins.map((q) => q.num + q.side).join(' ')), ['J1 1T 2B 3O 4O', 'J2 1B 2T 3O 4O']);
  same(bads(b), [], 'deux faces au même endroit : pas de conflit');
});

test('GenCAD : pastilles tournées, ouvertures sans cuivre retirées', () => {
  const b = loadText(gencad({
    shapes: ['SHAPE F', 'PIN 1 HAUT -50 0 TOP 0 0', 'PIN 2 HAUT 50 0 TOP 90 0', 'PIN none PATE 0 0 TOP 0 0'],
    comps: ['COMPONENT R1', 'PLACE 200 300', 'LAYER TOP', 'ROTATION 90', 'SHAPE F 0 0'],
  }), 'forme.cad');
  const [one, two] = b.partByName.get('R1').pins;
  same([b.pins.length, Math.round(one.x), Math.round(one.y), Math.round(two.y)], [2, 200, 250, 350]);
  same([[200, 268], [218, 250]].map(([x, y]) => SondeGeo.distance(one, x, y) <= 0), [true, false], 'broche 1, en hauteur');
  same([[200, 368], [218, 350]].map(([x, y]) => SondeGeo.distance(two, x, y) <= 0), [false, true], 'broche 2, en largeur');
  if (!levels(b).includes('no-copper:1')) throw new Error(String(levels(b)));
});

test('GenCAD : faces, couches internes et largeur des pistes', () => {
  const b = loadText(gencad({
    shapes: ['SHAPE F', 'PIN 1 HAUT 0 0 TOP 0 0'],
    comps: ['COMPONENT TP1', 'PLACE 100 100', 'LAYER TOP', 'ROTATION 0', 'SHAPE F 0 0'],
    nets: ['SIGNAL A', 'NODE TP1 1'],
    routes: ['ROUTE A', 'TRACK 0', 'LAYER TOP', 'LINE 100 100 300 100', 'LAYER BOTTOM', 'LINE 300 100 300 300', 'LAYER INNER1', 'LINE 300 300 500 300', 'TRACK 1', 'LAYER TOP', 'LINE 0 0 900 0'],
  }), 'pistes.cad');
  const t = b.netByName.get('A').traces;
  same([0, 1, 2].map((i) => [t[i * 6 + 4], t[i * 6 + 5]]), [[1, 8], [2, 8], [0, 8]]);
  same(t.length, 18, 'le bord d’une zone de cuivre n’est pas une piste');
});

test('GenCAD : arrondis écrits comme des rayons, retrouvés', () => {
  // Carré de 1000 à coins arrondis de 100. Chaque arc est écrit « centre, début ».
  const square = ['LINE 100 0 900 0', 'LINE 1000 100 1000 900', 'LINE 900 1000 100 1000', 'LINE 0 900 0 100'];
  const arcs = ['LINE 900 100 900 0', 'LINE 900 900 1000 900', 'LINE 100 900 100 1000', 'LINE 100 100 0 100'];
  const part = { shapes: ['SHAPE F', 'PIN 1 HAUT 0 0 TOP 0 0'], comps: ['COMPONENT TP1', 'PLACE 500 500', 'LAYER TOP', 'ROTATION 0', 'SHAPE F 0 0'] };
  const b = loadText(gencad({ board: square.concat(arcs), ...part }), 'rond.cad');
  same([b.outline.length, b.outlineAdded.length, b.log.get('arc-found').n], [1, 0, 4]);
  const near = b.outline[0].filter(([x, y]) => x > 900 && y > 900);
  if (!near.length || near.some(([x, y]) => Math.abs(Math.hypot(x - 900, y - 900) - 100) > 0.5)) throw new Error('arc faux : ' + near);
  // Sans preuve, rien n'est transformé : le raccord reste signalé.
  const open_ = loadText(gencad({ board: square.concat(arcs.slice(0, 3)), ...part }), 'rond.cad');
  same(open_.log.has('arc-found'), false);
});

test('GenCAD : empreinte décalée, recalée seulement si les pistes le prouvent', () => {
  const comps = [0, 1, 2].flatMap((i) => [`COMPONENT C${i}`, `PLACE ${200 + i * 200} 300`, 'LAYER TOP', 'ROTATION 0', 'SHAPE F 0 0']);
  const nets = [0, 1, 2].flatMap((i) => [`SIGNAL A${i}`, `NODE C${i} 1`, `SIGNAL B${i}`, `NODE C${i} 2`]);
  const shapes = ['SHAPE F', 'PIN 1 HAUT 0 0 TOP 0 0', 'PIN 2 HAUT 60 0 TOP 0 0'];
  const routes = (shift) => [0, 1, 2].flatMap((i) => [`ROUTE A${i}`, 'TRACK 0', 'LAYER TOP', `LINE ${200 + i * 200 - shift} 300 ${200 + i * 200 - shift} 700`, `ROUTE B${i}`, 'TRACK 0', 'LAYER TOP', `LINE ${260 + i * 200 - shift} 300 ${260 + i * 200 - shift} 700`]);
  const xs = (b) => b.partByName.get('C0').pins.map((p) => Math.round(p.x));
  same(xs(loadText(gencad({ shapes, comps, nets, routes: routes(0) }), 'droit.cad')), [200, 260], 'fichier juste : rien ne bouge');
  const moved = loadText(gencad({ shapes, comps, nets, routes: routes(30) }), 'decale.cad');
  same([xs(moved), moved.log.get('recentred').n], [[170, 230], 3], 'fichier décalé');
  same(xs(loadText(gencad({ shapes, comps, nets }), 'sans.cad')), [200, 260], 'aucune piste : aucune preuve');
});

test('pastille à côté de sa piste et pastilles qui se chevauchent : signalées', () => {
  const b = loadText(gencad({
    shapes: ['SHAPE F', 'PIN 1 HAUT 0 0 TOP 0 0'],
    comps: ['COMPONENT TP1', 'PLACE 100 100', 'LAYER TOP', 'ROTATION 0', 'SHAPE F 0 0', 'COMPONENT TP2', 'PLACE 130 102', 'LAYER TOP', 'ROTATION 0', 'SHAPE F 0 0'],
    nets: ['SIGNAL A', 'NODE TP1 1', 'SIGNAL B', 'NODE TP2 1'],
    routes: ['ROUTE A', 'TRACK 0', 'LAYER TOP', 'LINE 100 119 100 400'],
  }), 'doute.cad');
  same(levels(b).filter((c) => /overlap|missed/.test(c)).sort(), ['missed:1', 'overlap:1']);
});

test('BRD2 : dessous déjà vu à travers la carte, prouvé par les vias', () => {
  // Dix lignes, chacune avec un point dessus et un dessous au même endroit : aucun retournement.
  const pts = Array.from({ length: 10 }, (_, i) => [100 + i * 150, 100 + ((i * 37) % 10) * 70]);
  const file = (flip) => ['0', 'BRDOUT: 4 2000 1000', '0 0', '2000 0', '2000 1000', '0 1000', '', 'NETS: 10', ...pts.map((_, i) => `${i + 1} N${i}`), '', 'PARTS: 2', 'U1 0 0 10 10 0 1', 'U2 0 0 10 10 10 2', '',
    'PINS: 20', ...pts.map(([x, y], i) => `${x} ${y} ${i + 1} 1`), ...pts.map(([x, y], i) => `${x} ${flip ? 1000 - y : y} ${i + 1} 2`), '',
    'NAILS: 20', ...pts.map(([x, y], i) => `1 ${x} ${y} ${i + 1} 1`), ...pts.map(([x, y], i) => `2 ${x} ${flip ? 1000 - y : y} ${i + 1} 2`)].join('\r\n');
  for (const flip of [true, false]) {
    const b = loadText(file(flip), 'essai.brd');
    same(b.partByName.get('U2').pins.map((p) => [p.x, p.y]), pts, flip ? 'dessous retourné' : 'dessous droit');
  }
});

test('carte entière en miroir : remise à l’endroit, et réglage inverse possible', () => {
  // Douze puces à 8 broches, numérotées à l'envers.
  const part = (i, dir) => [`PART_NAME U${i}`, 'PART_SIDE T', `PART_ORIGIN ${200 + i * 150} 300`, 'PART_MOUNT SMD',
    ...[[0, 90], [0, 60], [0, 30], [0, 0], [60, 0], [60, 30], [60, 60], [60, 90]].flatMap(([x, y], k) => ['PIN_ID x', `PIN_NUMBER ${k + 1}`, 'PIN_SIDE T', `PIN_ORIGIN ${dir * x} ${y}`, 'PIN_RADIUS 8', `PIN_NET N${i}_${k}`, 'PIN_END']), 'PART_END'];
  const file = (dir) => ['BVRAW_FORMAT_3', ...Array.from({ length: 12 }, (_, i) => part(i, dir)).flat(), 'OUTLINE_SEGMENTED 0 0 2200 0 2200 0 2200 600 2200 600 0 600 0 600 0 0'].join('\r\n');
  const good = loadText(file(1), 'droit.bvr');
  const bad = loadText(file(-1), 'miroir.bvr');
  same([good.turned, bad.turned], [false, true]);
  same(SondeBoard.load(bytesOf(file(-1)), 'miroir.bvr', KEYS, { turn: true }).turned, false, 'annulé par l’utilisateur');
});

test('.fz qui annonce des millimètres mais contient des mils', () => {
  const stored = (s) => {
    const d = bytesOf(s);
    let a = 1, b = 0;
    for (const c of d) { a = (a + c) % 65521; b = (b + a) % 65521; }
    return [0x78, 0x01, 1, d.length & 255, d.length >> 8, ~d.length & 255, (~d.length >> 8) & 255, ...d, b >> 8, b & 255, a >> 8, a & 255];
  };
  const file = (k) => {
    const s = ['UNIT:millimeters', 'A!REFDES!COMP_INSERTION_CODE!SYM_NAME!SYM_MIRROR!SYM_ROTATE!', 'S!R1!1!PKG!NO!0!', 'A!NET_NAME!REFDES!PIN_NUMBER!PIN_NAME!PIN_X!PIN_Y!TEST_POINT!RADIUS!', `S!A!R1!1!N1!${100 * k}!${100 * k}!!${8 * k}!`, `S!B!R1!2!N2!${4100 * k}!${100 * k}!!${8 * k}!`].join('\r\n') + '\r\n';
    return Uint8Array.from([0, 0, 0, 0, ...stored(s), 0, 0, 0, 0]);
  };
  const span = (k) => { const b = SondeBoard.load(file(k), 'essai.fz', KEYS); const [p, q] = b.partByName.get('R1').pins; return [Math.round(q.x - p.x), b.log.has('unit-wrong')]; };
  same([span(1), span(0.0254)], [[4000, true], [4000, false]]);
});

test('.asc : plusieurs fichiers réunis, dans n’importe quel ordre', () => {
  const s = textOf('plain.bdv');
  const cut = s.split(/<<(\w+)\.asc>>\r\n/);
  const files = { format: 'Board Outline Contour\r\n' + cut[2], pins: 'Part Pins List\r\n' + cut[4], nails: 'Test Fixture Nails\r\n' + cut[6] };
  const joined = SondeParsers.joinASC([files.nails, files.pins, files.format].map(bytesOf));
  const b = loadText(joined, 'carte.asc');
  same(pinsOf(b), PINS);
  throws(() => SondeParsers.joinASC([bytesOf(files.nails), bytesOf(files.format)]), (e) => /pins\.asc/.test(e.message));
  throws(() => SondeParsers.joinASC([bytesOf('*PADS-LAYOUT-V9*'), bytesOf(files.pins)]), (e) => /PADS/.test(e.message));
});

test('rapport de vérification : texte complet et exportable', () => {
  const b = loadText(swap(textOf('plain.brd'), '900 500 -99', '9x0 500 -99'), 'plain.brd');
  const s = SondeCheck.text(b, SondeCheck.run(b));
  for (const part of ['plain.brd', '[GRAVE] Broches à la position illisible : 1', '[BON]', '[IMPOSSIBLE À VÉRIFIER]']) if (!s.includes(part)) throw new Error('absent du rapport : ' + part + '\n' + s);
});

print_('\n' + passed + ' réussis, ' + failed + ' ratés');
if (failed) {
  if (isNode) process.exit(1);
  else quit(1);
}
