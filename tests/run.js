/* Vérifie que chaque format redonne exactement la même carte.
 *   node tests/run.js      (ou jsc tests/run.js sur Mac, depuis la racine)
 */
const isNode = typeof process !== 'undefined' && process.versions && process.versions.node;
const SOURCES = ['crypt', 'geo', 'outline', 'xzz', 'pads', 'cad', 'guess', 'parsers', 'board', 'check', 'strokes', 'plugs', 'real', 'notation', 'bench', 'guide', 'plan', 'shelf', 'doctor', 'journal', 'machine', 'dossier'].map((n) => 'src/' + n + '.js').concat('tests/demo.js');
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

// Carte inventée au format des .brd2 tirés de KiCad. « extra » élargit les cadres d'un côté, comme le
// fait le texte ; « chip » n'élargit que celui de la puce.
const brd2 = (extra, chip = extra) => {
  const parts = [];
  const pins = [];
  for (let i = 0; i < 8; i++) {
    const x = 300 + i * 200;
    parts.push(`C${i + 1} ${x - 50} 530 ${x + 50 + extra} ${470 - extra} ${pins.length} 1`);
    pins.push(`${x - 30} 500 1 1`, `${x + 30} 500 2 1`);
  }
  parts.push(`U1 ${900 - 60 - chip} 1160 1100 960 ${pins.length} 1`);
  pins.push('880 1100 1 1', '880 1020 2 1', '1060 1020 1 1', '1060 1100 3 1', '1060 1100 0 1');
  parts.push(`J1 1350 1300 1700 900 ${pins.length} 1`);
  pins.push('1420 1000 1 1', '1420 1100 2 1', '1420 1200 3 1');
  return ['0', 'BRDOUT: 4 2200 1500', '0 0', '2200 0', '2200 1500', '0 1500', '', 'NETS: 3', '1 PP3V3', '2 GND', '3 SIG1', '',
    `PARTS: ${parts.length}`, ...parts, '', `PINS: ${pins.length}`, ...pins, '', 'NAILS: 0', ''].join('\n');
};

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
  'kicad.kicad_pcb': 'KiCad', 'kicad-ancien.kicad_pcb': 'KiCad', 'eagle.brd': 'Eagle', 'test.d356': 'IPC-D-356', 'inconnu.txt': 'Texte',
};
for (const [file, format] of Object.entries(FORMATS)) {
  test(file, () => {
    const b = open(file);
    same(b.format, format, 'format');
    same(pinsOf(b), PINS, 'broches');
    same(sidesOf(b), b.flat ? 'C1T R1T U1T' : 'C1B R1T U1T', 'faces');
    for (const p of b.parts) for (const q of p.pins) same(q.side, p.side, 'face de ' + p.name + '.' + q.num);
    const box = Object.values(b.bounds).map(Math.round);
    if (!b.outlineGuessed) same(box, [0, 0, 2000, 1000], 'contour');
    if (!b.outlineGuessed) same(b.outline.length, 1, 'contour fermé');
    if (!['v3.bvr', 'panel.cad', 'pads.pcb', 'test.d356', 'inconnu.txt'].includes(file) && !/kicad|eagle/.test(file)) same(b.pins.filter((p) => p.test).map((p) => [p.x, p.y, p.net.name]), [[1500, 800, 'SIG1']], 'point de test');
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
  same([j('0,460', '0,452', 'd'), j('0,300', '0,452', 'd'), j('0,001', '0,452', 'd'), j('OL', '0,452', 'd'), j('OL', 'OL', 'd'), j('0,001', '', 'd'), j('', '0,452', 'd'), j('3,28', '3,3', 'v'), j('2,1', '3,3', 'v'), j('abc', '1', 'v')],
    ['ok', 'bad', 'bad', 'bad', 'ok', 'warn', '', 'ok', 'bad', '']);
});
test('type de ligne : les alimentations de processeur sont reconnues, pas leurs voisines', () => {
  const type = (n) => SondeBoard.ruleOf(n, SondeBoard.netKind(n));
  const wrong = (list, want) => list.split(' ').filter((n) => type(n) !== want).map((n) => n + ' : ' + type(n));
  same(wrong('VCORE +VCC_CORE VCCCORE CPU_CORE +VGA_CORE +APU_CORE_NB PPVCORE_S0_CPU PPVCC_S0_CPU PPVCCGT_S0_CPU VCCGT NVVDD VDDCR_SOC +VDDC VDD_GFX PP_CPU PP_VDD_CPU PP_GPU PP_SOC PP_CPU_PCORE PP1V0_CORE /Alim/VCORE PP_VDD_CPU/VDD_CPU_SNS VCORE_SENSE PPVDD_GPU_AWAKE PPVDD_PCPU_AWAKE PPVDD_ECPU_AWAKE PPVDD_SOC_S1', 'core'), []);
  same(wrong('PP3V3 PP3V3_S0_GPU PP1V8_GPU PP1V05_S0_CPU PPVCCIO_S0_CPU VCCSA VDD_CPU_PLL PP_GPU_SRAM PP3V3_CORE VCC_VGA +5V_GPU VBUS PPBUS_G3H PP_VDD_MAIN VBAT PPBUS_AON PP1V8_AWAKE PPVDD_CPU_SRAM_AWAKE PPVDD_DISP_S1 PP3V3_S2SW_ENET', 'pwr'), []);
  same(wrong('VCORE_EN CPU_CORE_PG CPU_CORE_VID0 CPU_RST_L SOC_XIN SPI_CORE CORE_CLK SCORE', 'sig'), []);
  same([type('GND'), type('NC')], ['gnd', 'nc']);
});
test('type de ligne : une bobine transmet le type de l’autre côté', () => {
  const b = SondeBoard.load(Uint8Array.from(SondeDemo.file(), (c) => c.charCodeAt(0)), 'demo.cad');
  const got = (n) => { const x = b.netByName.get(n); return [x.kind, x.rule, x.like ? x.like.net.name : '']; };
  same(got('SW_CORE'), ['sig', 'core', 'PP_CORE']);
  same(got('SW_3V3'), ['sig', 'pwr', 'PP3V3']);
  same(got('PP_CORE'), ['pwr', 'core', '']);
  same(got('I2C1_SDA'), ['sig', 'sig', '']); // reliée au 3,3 V par une résistance, pas une bobine
});
test('mesures : alimentation de processeur', () => {
  const j = (m, r, mode) => { const v = SondeBoard.judge({ m, r }, mode, 'core'); return [v.state, v.text]; };
  // Sans référence, quelques ohms ou moins ne prouvent rien.
  for (const m of ['0,05', '0,6', '3', '10']) same(j(m, '', 'o'), ['', 'Souvent normal ici'], m + ' Ω');
  same(j('0,004', '', 'd'), ['', 'Souvent normal ici']);
  same(j('60', '', 'o'), ['', 'Sans référence']);
  same(j('0', '', 'v'), ['warn', 'Pas de tension']);
  // Avec référence : un court-circuit franc n'est jamais conforme.
  same(j('0,1', '0,8', 'o'), ['bad', 'Court-circuit probable']);
  same(j('0,001', '0,012', 'd'), ['bad', 'Court-circuit probable']);
  same(j('0,02', '0,1', 'o'), ['warn', 'Trop proche de zéro pour conclure']);
  // Deux cartes saines : jusqu'à trois fois d'écart (GTX 980 Ti, 1,5 à 5 Ω).
  same([j('1,5', '3', 'o')[0], j('5', '3', 'o')[0], j('1,5', '5', 'o')[0], j('5', '1,5', 'o')[0]], ['ok', 'ok', 'warn', 'warn']);
  same([j('0,3', '3', 'o')[0], j('40', '3', 'o')[0], j('OL', '3', 'o')[0]], ['bad', 'bad', 'bad']);
  // La tension suit la charge : 0,64 à 1,1 V sur une même carte.
  same([j('0,64', '1,1', 'v')[0], j('1,1', '0,64', 'v')[0], j('1,8', '0,9', 'v')[0], j('0', '0,9', 'v')], ['ok', 'ok', 'bad', ['bad', 'Pas de tension']]);
});
test('mesures : autres alimentations', () => {
  const j = (m, r, mode) => { const v = SondeBoard.judge({ m, r }, mode, 'pwr'); return [v.state, v.text]; };
  same([j('1', '', 'o'), j('0,002', '', 'd')], [['warn', 'Proche de zéro : court-circuit possible'], ['warn', 'Proche de zéro : court-circuit possible']]);
  same([j('4', '', 'o'), j('0,015', '', 'd')], [['warn', 'Basse : à comparer'], ['warn', 'Basse : à comparer']]);
  same([j('15', '', 'o'), j('0,35', '', 'd'), j('3,3', '', 'v')], [['', 'Sans référence'], ['', 'Sans référence'], ['', 'Sans référence']]);
  same([j('0', '', 'v'), j('0,01', '3,3', 'v')], [['warn', 'Pas de tension'], ['bad', 'Pas de tension']]);
  same([j('4', '40', 'o'), j('0,015', '0,45', 'd'), j('20', '40', 'o')], [['bad', 'Court-circuit probable'], ['bad', 'Court-circuit probable'], ['bad', 'Écart de −50 %']]);
  same([j('3,2', '3,3', 'v')[0], j('3,0', '3,3', 'v')[0]], ['ok', 'bad']);
  // Nom non reconnu, mais référence presque nulle : jugée comme un cœur de processeur.
  same(j('0,1', '0,8', 'o'), ['bad', 'Court-circuit probable']);
});
test('mesures : signaux et masse', () => {
  const j = (m, r, mode, kind) => { const v = SondeBoard.judge({ m, r }, mode, kind); return [v.state, v.text]; };
  same([j('0', '', 'v', 'sig'), j('1,65', '1,8', 'v', 'sig'), j('1,5', '1,8', 'v', 'sig')], [['', 'Sans référence'], ['ok', 'Conforme'], ['bad', 'Écart de −17 %']]);
  same([j('1', '', 'o', 'sig'), j('0,015', '', 'd', 'sig')].map((x) => x[0]), ['warn', 'warn']);
  same([j('0,2', '', 'o', 'gnd'), j('0,001', '', 'd', 'gnd'), j('0', '', 'v', 'gnd')].map((x) => x[0]), ['ok', 'ok', 'ok']);
  same([j('OL', '', 'o', 'gnd'), j('0,45', '', 'd', 'gnd'), j('1,2', '', 'v', 'gnd')].map((x) => x[1]), Array(3).fill('Devrait être proche de zéro'));
});
test('vue réaliste : la lumière vient du haut à gauche, carte pivotée ou retournée', () => {
  for (const side of ['T', 'B']) {
    for (let rot = 0; rot < 4; rot++) {
      const m = SondeGeo.matrix({ x: 300, y: -40, scale: 0.7, rot, side }, 800, 600);
      const [lx, ly] = SondeReal.light(m);
      const [ax, ay] = SondeGeo.toScreen(m, 0, 0);
      const [bx, by] = SondeGeo.toScreen(m, lx, ly);
      if (!(bx - ax > 0 && Math.abs(bx - ax - (by - ay)) < 1e-9)) throw new Error(side + rot + ' : ' + [bx - ax, by - ay]);
    }
  }
});
test('vue réaliste : aspect de chaque composant de la démo', () => {
  const b = SondeBoard.load(Uint8Array.from(SondeDemo.file(), (c) => c.charCodeAt(0)), 'demo.cad');
  const { looks, rings } = SondeReal.prepare(b);
  const look = (n) => looks.get(b.partByName.get(n));
  same(['U1', 'U3', 'L2', 'C1001', 'Y1', 'J4'].map((n) => look(n).style), ['cpu', 'chip', 'coil', 'small', 'lid', 'plug']);
  same(b.parts.filter((p) => SondeBoard.family(p) === 'c').every((p) => /^cap\d$/.test(look(p.name).mat)), true);
  same(b.parts.filter((p) => /^R\d/.test(p.name)).every((p) => look(p.name).mat === 'res'), true);
  same(rings.length, 5); // les cinq trous de fixation du fichier
  // Même valeur, même teinte.
  same(look('C1001').mat, look('C1002').mat);
});
test('vue réaliste : aucun boîtier hors de son composant, aucune valeur illisible', () => {
  for (const f of ['plain.brd', 'board.brd2', 'plain.bdv', 'v1.bvr', 'v3.bvr', 'gencad.cad', 'panel.cad', 'plain.fz', 'pads.pcb', 'pads-flat.pcb']) {
    const b = open(f);
    for (const [part, k] of SondeReal.prepare(b).looks) {
      const { cx, cy, ux, uy, w, h } = k.body;
      if (![cx, cy, ux, uy, w, h, k.size].every(Number.isFinite) || w <= 0 || h <= 0) throw new Error(f + ' ' + part.name + ' : ' + JSON.stringify(k.body));
      const [x0, y0, x1, y1] = part.extent;
      for (const path of k.polys) for (const [x, y] of path) if (x < x0 - 1 || x > x1 + 1 || y < y0 - 1 || y > y1 + 1) throw new Error(f + ' ' + part.name + ' déborde : ' + [x, y] + ' de ' + part.extent);
    }
  }
});
test('vue réaliste : rien d’électrique n’est inventé', () => {
  const pin = (num, x, y) => ({ num, x, y, r: 6, side: 'T', net: { kind: 'sig', rule: 'sig' } });
  const box = [[-60, -60], [60, -60], [60, 60], [-60, 60]];
  const make = (name, pins) => ({ name, value: '', pins, box, frame: [box], label: box, extent: [-60, -60, 60, 60], shape: null, real: null, side: 'T' });
  const one = (part) => SondeReal.prepare({ parts: [part], pins: part.pins, outline: [], bounds: { x0: -99, y0: -99, x1: 99, y1: 99 }, partsIn: () => [part] }).looks.get(part);
  const corners = (a, b, c, d) => [pin(a, -50, 50), pin(b, -50, -50), pin(c, 50, -50), pin(d, 50, 50)];
  // Le point d'une puce est du côté de la broche 1, et absent si le fichier ne la nomme pas.
  const u = one(make('U1', corners('1', '2', '3', '4'))).one;
  same([Math.sign(u[0]), Math.sign(u[1])], [-1, 1]);
  const v = one(make('U2', corners('2', '3', '1', '4'))).one;
  same([Math.sign(v[0]), Math.sign(v[1])], [1, -1]);
  same(one(make('U3', corners('', '', '', ''))).one, undefined);
  // Une diode ou un condensateur à deux broches : aucun repère de polarité.
  same(['D1', 'C1'].map((n) => one(make(n, [pin('1', -40, 0), pin('2', 40, 0)])).one), [undefined, undefined]);
});
test('vue réaliste : le nom est au milieu du boîtier dessiné, pas du cadre du fichier', () => {
  const b = SondeBoard.load(Uint8Array.from(SondeDemo.file(), (c) => c.charCodeAt(0)), 'demo.cad');
  for (const n of ['U1', 'U3', 'L2', 'Y1']) {
    const part = b.partByName.get(n);
    const { cx, cy } = SondeReal.prepare(b).looks.get(part).body;
    const f = SondeReal.face(b, part);
    same([(f[0][0] + f[2][0]) / 2, (f[0][1] + f[2][1]) / 2].map(Math.round), [cx, cy].map(Math.round), n);
  }
  same(SondeReal.face(b, b.partByName.get('C1001')), null);
});
test('vue réaliste : les broches cachées sous une puce reviennent de près', () => {
  const b = SondeBoard.load(Uint8Array.from(SondeDemo.file(), (c) => c.charCodeAt(0)), 'demo.cad');
  const ball = b.partByName.get('U1').pins[150];
  same([SondeReal.xray(b, 0.1), SondeReal.xray(b, 2)], [0, 1]);
  same([SondeReal.hidden(b, ball, 0.1), SondeReal.hidden(b, ball, 2)], [true, false]);
  // Le même zoom n'est pas « près » pour une carte aux broches deux fois plus petites.
  const small = { parts: [], outline: [], bounds: b.bounds, pins: b.pins.map((p) => ({ r: p.r / 2 })) };
  if (!(SondeReal.xray(small, 0.6) < SondeReal.xray(b, 0.6))) throw new Error('le seuil ne suit pas la taille des broches');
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

const utf8 = (s) => (typeof TextEncoder === 'undefined' ? bytesOf(s) : new TextEncoder().encode(s));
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

test('BRD2 tiré de KiCad : cadres élargis par le texte, recentrés sur les broches', () => {
  const box = (b, n) => b.partByName.get(n).extent.map(Math.round);
  const b = loadText(brd2(70), 'kicad.brd');
  same(box(b, 'C1'), [250, 470, 350, 530]);
  same(box(b, 'U1'), [840, 960, 1100, 1160]); // recentré : 40 mils de chaque côté des broches
  same(box(b, 'J1'), [1350, 900, 1700, 1300]); // un connecteur garde son cadre
  same(SondeCheck.text(b, SondeCheck.run(b)).includes('Cadres élargis par du texte'), true);
});
// Carte inventée : des composants à deux broches, plus ceux de la liste « nom:nombre de broches:ligne ».
const named = (names) => {
  const parts = [];
  const pins = [];
  const nets = ['GND', 'PP3V3', 'PPVDD_GPU_AWAKE', 'BUCK1_LX0', 'PP3V3_S2_REG_SNS', 'PP1V8_SNS'];
  names.forEach((one, i) => {
    const [name, n, net] = one.split(':');
    const x = 100 + (i % 20) * 100;
    const y = 100 + Math.floor(i / 20) * 100;
    parts.push(`${name} ${x - 20} ${y + 30} ${x + 60} ${y - 30} ${pins.length} 1`);
    for (let k = 0; k < +(n || 2); k++) pins.push(`${x + (k % 5) * 10} ${y + Math.floor(k / 5) * 10} ${k ? (net ? nets.indexOf(net.split('+')[1] || net) + 1 : 1) : net ? nets.indexOf(net.split('+')[0]) + 1 : 2} 1`);
  });
  return ['0', 'BRDOUT: 4 2200 1500', '0 0', '2200 0', '2200 1500', '0 1500', '', `NETS: ${nets.length}`, ...nets.map((n, i) => `${i + 1} ${n}`), '',
    `PARTS: ${parts.length}`, ...parts, '', `PINS: ${pins.length}`, ...pins, '', 'NAILS: 0', ''].join('\n');
};
const PAGED = [...Array.from({ length: 40 }, (_, i) => `${'CR'[i % 2]}${'5DNPL'[i % 5]}${100 + i}`), 'CX001'];
test('mes cartes : le nom du fichier donne la marque, la catégorie et le modèle', () => {
  const say = (n) => { const d = SondeShelf.describe(n); return [d.brand, d.kind, d.title, d.number].join('|'); };
  same(say('820-02009  820-02009-A.brd'), 'Apple|iMac|iMac 24 pouces M1, 2021|820-02009-A');
  same(say('A2337 820_02016.brd'), 'Apple|MacBook Air|MacBook Air 13 pouces M1, 2020|820-02016');
  same(say('iphone_xs-max top.pcb'), 'Apple|iPhone|iPhone Xs Max top|');
  same(say('iPhone SE 2020.pcb'), 'Apple|iPhone|iPhone SE 2020|');
  same(say('mnt-reform-motherboard.brd'), 'MNT|PC portables|MNT reform motherboard|');
  same(say('LA-K371P.brd'), 'Compal|PC portables|LA-K371P|');
  same(say('SM-G991B.pcb'), 'Samsung|Téléphones|SM-G991B|');
});
test('mes cartes : sans certitude, aucun modèle inventé', () => {
  const say = (n) => { const d = SondeShelf.describe(n); return [d.brand, d.kind, d.title, d.number].join('|'); };
  same(say('820-99999-B.brd'), 'Apple||820-99999-B|820-99999-B');
  same(say('MacBook Pro 820-88888.bvr'), 'Apple|MacBook Pro|MacBook Pro 820-88888|820-88888');
  same(say('carte 4820-02009.brd'), '||carte 4820-02009|');
  same(say('820-020091.brd'), '||820-020091|');
  same(say('power switch.brd'), '||power switch|');
  same(say('x.brd'), '||x|');
});
test('mes cartes : rangées par marque, catégorie et nom, sans marque à la fin', () => {
  const cards = ['x.brd', 'iPhone 12.pcb', 'iPhone 7.pcb', '820-01700.brd', '820-99999.brd', '820-02009.brd', 'LA-K371P.brd'].map((name) => Object.assign({ name }, SondeShelf.describe(name)));
  const show = (q) => SondeShelf.arrange(cards, q).map((g) => g.brand + ':' + g.kinds.map((k) => k.kind + '=' + k.cards.map((c) => c.name.split('.')[0]).join('+')).join(','));
  same(show(''), ['Apple:iMac=820-02009,iPhone=iPhone 7+iPhone 12,MacBook Pro=820-01700,=820-99999', 'Compal:PC portables=LA-K371P', ':=x']);
  same(show('apple m1'), ['Apple:iMac=820-02009']);
  same(show('02009'), ['Apple:iMac=820-02009']);
  same(show('telephone'), []);
});
test('cartes Apple récentes : la lettre de page ne change pas le type du composant', () => {
  const b = loadText(named([...PAGED, 'CN001', 'UN000:8', 'LP700:2:BUCK1_LX0+PPVDD_GPU_AWAKE', 'JE500:8', 'QV000:3', 'DP710', 'FLP900', 'DSJ700', 'XW77C0', 'PP80A0:1', 'TPL001:1', 'ZT0400:1', 'YJ540:4']), 'apple.brd');
  const fam = (n) => SondeBoard.family(b.partByName.get(n));
  same(['CN001', 'UN000', 'LP700', 'JE500', 'QV000', 'DP710', 'FLP900', 'DSJ700', 'YJ540', 'XW77C0', 'ZT0400'].map(fam).join(''), 'culjqdldyxx');
  // La bobine est reconnue : la sortie du régulateur se juge comme le processeur graphique.
  const sw = b.nets.find((n) => n.name === 'BUCK1_LX0');
  same([sw.rule, sw.like.part.name], ['core', 'LP700']);
  // Points de test et jonctions de cuivre : aucun boîtier inventé.
  same(['XW77C0', 'PP80A0', 'TPL001', 'ZT0400', 'CN001'].map((n) => SondeReal.prepare(b).looks.get(b.partByName.get(n)).style), ['bare', 'bare', 'bare', 'pad', 'small']);
  same(b.partByName.get('PP80A0').pins[0].r, 9);
});
test('vue réaliste : la puce d’alimentation n’a pas l’aspect du processeur', () => {
  const b = loadText(named([...PAGED, 'U0600:900:PPVDD_GPU_AWAKE', 'U8100:300:PPVDD_GPU_AWAKE', 'U9000:400:PPVDD_GPU_AWAKE']), 'apple.brd');
  same(['U0600', 'U8100', 'U9000'].map((n) => { const k = SondeReal.prepare(b).looks.get(b.partByName.get(n)); return k.style + '/' + k.mat; }), ['cpu/base', 'chip/chip', 'cpu/base']);
});
// ---------------------------------------------------------------- schéma PDF
// schema.brd et ses PDF sont inventés ; les PDF chiffrés viennent d'un autre logiciel (make_schema.py).
const hex = (u8) => Array.from(u8, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(s.match(/../g).map((x) => parseInt(x, 16)));
const fixture = (name) => readBytes('tests/fixtures/' + name);
const pagesOf = (bytes) => { const pdf = SondePlan.open(bytes); return Array.from({ length: pdf.pages }, (_, n) => pdf.texts(n)); };
const planned = (pdf) => {
  const b = SondeBoard.load(fixture('schema.brd'), 'schema.brd', KEYS);
  const parts = SondePlan.gather(pagesOf(fixture(pdf || 'schema.pdf')), b);
  SondeReal.prepare(b); // la carte était déjà dessinée quand le schéma arrive
  SondePlan.apply(b, parts);
  return { b, parts, look: (n) => SondeReal.prepare(b).looks.get(b.partByName.get(n)), part: (n) => b.partByName.get(n) };
};
test('chiffrement des PDF : vecteurs publiés de MD5, RC4 et AES-128', () => {
  same(['', 'abc', 'message digest'].map((s) => hex(SondeCrypt.md5(bytesOf(s)))), ['d41d8cd98f00b204e9800998ecf8427e', '900150983cd24fb0d6963f7d28e17f72', 'f96b697d7cb7938d525a2f31aaf161d0']);
  same(hex(SondeCrypt.rc4(bytesOf('Key'), bytesOf('Plaintext'))), 'bbf316e8d940af0ad3');
  // NIST SP 800-38A, F.2.2 : le vecteur initial, puis les blocs ; un dernier bloc plein de complément.
  const iv = '000102030405060708090a0b0c0d0e0f';
  const text = SondeCrypt.aesDecrypt(unhex('2b7e151628aed2a6abf7158809cf4f3c'), unhex(iv + '7649abac8119b246cee98e9b12e9197d5086cb9b507219ee95db113a917678b2'));
  same(hex(text).slice(0, 32), '6bc1bee22e409f96e93d7e117393172a');
});
test('schéma : valeur, tension, type, boîtier et page de chaque composant', () => {
  const { parts } = planned();
  const say = (n) => { const s = parts[n]; return [s.page, s.value, s.volt, s.type, s.box, (s.size || []).join('x'), s.off ? 'non monté' : ''].join('|'); };
  same(say('C101'), '1|22 µF|25 V|POLY-TANT|CASED2-SM|287x169|');
  same(say('C102'), '1|22 µF|25 V|POLY-TANT|CASED2-SM|287x169|non monté');
  same(say('C103'), '1|0,1 µF|6,3 V|CERM-X5R|0402|40x20|');
  same(say('C104'), '1|1000 pF|2 kV|X7R|1206|126x63|');
  same(say('C105'), '1|220 µF|6,3 V|TANT|CASE-B-SM|138x110|');
  same(say('L101'), '1|0,47 µH|||PXMS082D-SM|315x315|');
  same(say('L102'), '1|1 µH|||PXKA20161B-COMBO|79x63|');
  same(say('U101'), '1|ABC1234X|||QFN||');
  same(say('R101'), '2|100 kΩ|||201|24x12|');
  same(say('R102'), '2|10 Ω|||402|40x20|non monté');
  same(say('R103'), '2|0 Ω|||0201|24x12|');
  same(say('R104'), '2|0,002 Ω|||2010|197x98|');
  same(parts.ZT101.ring, { boss: true, size: [118, 69] });
  // Sans valeur écrite, un numéro de broche n'en devient pas une. Un boîtier impossible n'est pas retenu.
  same([parts.R105.value, parts.R105.box, parts.R106.value, parts.R106.size], [undefined, '201', '47 kΩ', undefined]);
  // Colonne : chacune a son « NOSTUFF ». Un seul « NOSTUFF » entre deux bobines : il est écrit au
  // même endroit que les trois autres, donc à L305, et ne retire jamais la voisine.
  same(['L201', 'L202', 'L203', 'L304', 'L305', 'L306'].map((n) => !!(parts[n] || {}).off), [true, true, true, false, true, false]);
  same(Object.keys(parts).length, 21); // J101 n'est pas dans le schéma : rien n'est inventé
});
test('schéma chiffré sans mot de passe : lu comme en clair ; protégé : refusé, avec la raison', () => {
  const clear = JSON.stringify(planned().parts);
  for (const f of ['schema-aes.pdf', 'schema-rc4.pdf']) same(JSON.stringify(planned(f).parts), clear, f);
  throws(() => SondePlan.open(fixture('schema-mot-de-passe.pdf')), (e) => /demande un mot de passe/.test(e.message));
  throws(() => SondePlan.open(fixture('schema-sans-copie.pdf')), (e) => /interdisent de copier/.test(e.message));
  throws(() => SondePlan.open(bytesOf('0\nBRDOUT: 1 1 1')), (e) => /pas un PDF/.test(e.message));
  // Fichier coupé : une erreur claire ou moins de texte, jamais un plantage.
  const whole = fixture('schema.pdf');
  for (const part of [0.05, 0.3, 0.6, 0.9, 0.99]) {
    try { pagesOf(whole.subarray(0, whole.length * part)); } catch (e) { if (!(e instanceof SondeParsers.BoardError)) throw new Error(`coupé à ${part} : ${e.message}`); }
  }
});
test('schéma : texte en morceaux, retours à la ligne et échappements du PDF', () => {
  const draw = 'q 1 0 0 1 100 0 cm BT /F1 10 Tf 1 0 0 1 0 100 Tm [(C1)-20(0) 0 (1)] TJ 8 TL (2\\0622UF) \' T* (a\\(b\\)) Tj ET Q BT /F1 10 Tf 0 1 -1 0 5 5 Tm (VERTICAL) Tj ET';
  const file = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${draw.length}>>stream\n${draw}\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Courier>>endobj\n%%EOF`;
  same(pagesOf(bytesOf(file))[0].map((t) => [t.t, Math.round(t.x), Math.round(t.y), Math.round(t.s), t.turn]), [['C101', 100, 100, 10, 0], ['222UF', 100, 92, 10, 0], ['a(b)', 100, 84, 10, 0], ['VERTICAL', 5, -5, 10, 1]]);
});
test('schéma d’une autre carte : refusé', () => {
  const { parts, b } = planned();
  same(SondePlan.trusted(parts, b), true);
  const other = loadText(textOf('plain.brd'), 'plain.brd');
  same(SondePlan.trusted(SondePlan.gather(pagesOf(fixture('schema.pdf')), other), other), false);
  same(SondePlan.trusted({}, b), false);
  // Quelques repères en commun ne suffisent pas : R101 ou C101 existent sur beaucoup de cartes.
  const third = loadText(named([...Array.from({ length: 40 }, (_, i) => 'R' + (500 + i)), 'R101', 'R102', 'R103', 'C101', 'C102']), 'x.brd');
  same(SondePlan.trusted(SondePlan.gather(pagesOf(fixture('schema.pdf')), third), third), false);
});
test('avec le schéma : chaque pièce a sa taille, son aspect, et ce qui n’est pas monté disparaît', () => {
  const { look, part, b } = planned();
  const say = (n) => { const k = look(n); return `${k.style} ${Math.round(k.body.w)}x${Math.round(k.body.h)}`; };
  same(['C101', 'C105', 'C103', 'C104', 'R101', 'L101', 'L102', 'ZT101'].map(say), ['block 287x169', 'block 138x110', 'small 40x20', 'small 126x63', 'small 24x12', 'coil 315x315', 'coil 79x63', 'ring 118x118']);
  same(['C102', 'R102'].map((n) => look(n).style), ['bare', 'bare']);
  same(['C101', 'C103', 'R101', 'L101'].map((n) => look(n).mat.replace(/\d$/, '')), ['block', 'cap', 'res', 'coil']);
  // Trait de polarité du côté qui n'est pas à la masse : ici la broche de gauche.
  same([part('C101').pins.map((p) => p.net.name), look('C101').plus], [['PPBUS', 'GND'], -1]);
  same([part('C101').value, part('C102').absent, part('C101').absent], ['22 µF 25 V', true, false]);
  // La zone où l'on clique suit la vraie taille.
  const { box } = part('C101');
  const [cx, cy] = [(box[0][0] + box[2][0]) / 2, (box[0][1] + box[2][1]) / 2];
  same([80, 95].map((dy) => { const h = SondeGeo.hit(b, 'T', cx, cy + dy, 1, 0); return h && h.part.name; }), ['C101', null]);
  const [{ x, y }] = part('ZT101').pins;
  same((SondeGeo.hit(b, 'T', x, y - 55, 1, 0) || { part: {} }).part.name, 'ZT101');
});
test('sans schéma : tailles habituelles d’après l’écart des broches', () => {
  const b = SondeBoard.load(fixture('schema.brd'), 'schema.brd', KEYS);
  const look = (n) => SondeReal.prepare(b).looks.get(b.partByName.get(n));
  const say = (n) => { const k = look(n); return `${k.style} ${Math.round(k.body.w)}x${Math.round(k.body.h)}`; };
  same(['C101', 'C102', 'C103', 'C104', 'R101', 'R102', 'R104', 'L102', 'J101'].map(say), ['block 287x169', 'block 287x169', 'small 40x20', 'small 126x63', 'small 24x12', 'small 40x20', 'small 197x98', 'coil 79x60', 'plug 174x186']);
  const coil = look('L101').body;
  same([Math.round(coil.w), Math.round(coil.h)], [307, 307]);
});
test('sans schéma : une grosse bobine estimée ne recouvre pas les broches voisines', () => {
  const text = textOf('schema.brd').split('\n');
  // Une résistance posée 100 mils au-dessus de L101 : la bobine doit s'arrêter avant.
  const b0 = loadText(text.join('\n'), 'x.brd');
  const [p, q] = b0.partByName.get('L101').pins;
  const y = p.y + 100;
  const pins = +text.find((l) => l.startsWith('PINS:')).slice(5);
  const parts = +text.find((l) => l.startsWith('PARTS:')).slice(6);
  const more = text.join('\n').replace(`PARTS: ${parts}`, `PARTS: ${parts + 1}`).replace('\n\nPINS:', `\nR999 0 0 10 10 ${pins} 1\n\nPINS:`).replace(`PINS: ${pins}`, `PINS: ${pins + 2}`).replace('\n\nNAILS', `\n${Math.round((p.x + q.x) / 2)} ${y} 3 1\n${Math.round((p.x + q.x) / 2) + 20} ${y} 1 1\n\nNAILS`);
  const b = loadText(more, 'x.brd');
  const { h } = SondeReal.prepare(b).looks.get(b.partByName.get('L101')).body;
  if (!b.partByName.get('R999') || h > 200 || h < 120) throw new Error('hauteur de la bobine : ' + h);
});
test('vue réaliste : les mémoires du processeur sont du côté de leurs alimentations', () => {
  const file = (memory) => {
    const all = [];
    const names = [...PAGED];
    let text = named([...names, 'U0600:900:PPVDD_GPU_AWAKE']);
    const b = loadText(text, 'apple.brd');
    const u = b.partByName.get('U0600');
    for (const p of u.pins) all.push(p);
    const [x0, y0, x1, y1] = u.extent;
    const low = (p) => (p.y - y0) / (y1 - y0);
    // Change la ligne de 60 broches : elles deviennent des alimentations de mémoire.
    const ram = { name: 'PP0V6_VDDQL', kind: 'pwr', pins: [] };
    for (const p of all.filter((p) => (memory === 'bas' ? low(p) < 0.3 : memory === 'droite' ? (p.x - x0) / (x1 - x0) > 0.7 : false)).slice(0, 90)) p.net = ram;
    if (memory === 'partout') all.forEach((p, i) => { if (i % 9 === 0) p.net = ram; });
    SondeReal.forget(b);
    return SondeReal.prepare(b).looks.get(u).sip;
  };
  same(['bas', 'droite', 'partout', 'aucune'].map((m) => file(m) || 0), [3, 2, 0, 0]);
});
test('mes cartes : un schéma ne va qu’avec sa carte', () => {
  const g = SondeShelf.goesWith;
  same([g('820-02009  820-02009-A PDF.pdf', '820-02009-A.brd'), g('schematic 820_02009.pdf', '820-02009  820-02009-A.brd'), g('LA-K371P schematic.pdf', 'LA-K371P.brd'), g('LA-K371P.pdf', 'la_k371p.brd')], [true, true, true, true]);
  same([g('820-01700.pdf', '820-02009-A.brd'), g('facture.pdf', '820-02009-A.brd'), g('LA-K371PX.pdf', 'LA-K371P.brd'), g('x1 notice.pdf', 'x1.brd')], [false, false, false, false]);
});
test('autres cartes : CN reste un connecteur', () => {
  const pc = Array.from({ length: 45 }, (_, i) => 'CR'[i % 2] + (i + 1) * 7);
  for (const names of [[...pc, 'CN101', 'PC301', 'XW1001', 'PP1001:1'], [...PAGED.slice(0, 12), 'CN101', 'PC301', 'XW1001', 'PP1001:1'], [...PAGED, ...pc.slice(0, 9), 'CN101', 'PC301', 'XW1001', 'PP1001:1']]) {
    const b = loadText(named(names), 'pc.brd');
    same(['CN101', 'PC301'].map((n) => SondeBoard.family(b.partByName.get(n))), ['j', 'c']);
    same(['XW1001', 'PP1001'].map((n) => SondeReal.prepare(b).looks.get(b.partByName.get(n)).style), ['small', 'pad']);
  }
});
test('alimentation nommée _SNS : jugée comme une alimentation si elle relie beaucoup de broches', () => {
  const b = loadText(named([...PAGED, 'U5000:20:PP3V3_S2_REG_SNS', 'U5001:3:PP1V8_SNS']), 'sns.brd');
  same(['PP3V3_S2_REG_SNS', 'PP1V8_SNS'].map((n) => b.nets.find((x) => x.name === n).rule), ['pwr', 'sig']);
});
test('BRD2 aux cadres déjà justes : rien ne change', () => {
  const b = loadText(brd2(0), 'juste.brd2');
  same(b.partByName.get('C1').extent.map(Math.round), [250, 470, 350, 530]);
  same(b.partByName.get('U1').extent.map(Math.round), [840, 960, 1100, 1160]);
  same(SondeCheck.text(b, SondeCheck.run(b)).includes('élargis par du texte'), false);
  // Une puce décentrée ne suffit pas : c'est peut-être sa vraie forme. Son nom reste au milieu du boîtier.
  const c = loadText(brd2(0, 60), 'juste.brd2');
  same(c.partByName.get('U1').extent.map(Math.round), [780, 960, 1100, 1160]);
  const g = SondeReal.face(c, c.partByName.get('U1'));
  same([(g[0][0] + g[2][0]) / 2, (g[0][1] + g[2][1]) / 2].map(Math.round), [970, 1060]);
});
test('pastille sans ligne sous une broche de la même puce : pas une anomalie grave', () => {
  const b = loadText(brd2(0), 'juste.brd2');
  const s = SondeCheck.text(b, SondeCheck.run(b));
  same([s.includes('[GRAVE]'), s.includes('[À SAVOIR] Pastilles sans ligne posées sur une broche de la même puce : 1')], [false, true]);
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

// ------------------------------------------------- écritures des fabricants

test('notations : valeur, boîtier, tension et montage, à la façon de chaque fabricant', () => {
  const say = (kind, t) => { const r = SondeNotation.read(kind, t); return r && [r.value, r.volt, r.codes.join(), r.off && 'non montée'].filter(Boolean).join(' | '); };
  const cases = {
    c: { '0.1U_0402_16V7K': '0,1 µF | 16 V | 0402', '330U_D2_2V_Y': '330 µF | 2 V | CASE-D2', '0.1U/10V_4': '0,1 µF | 10 V | 0402', '*10U/6.3V_8': '10 µF | 6,3 V | 0805 | non montée', 'SCD1U16V2KX-3GP': '0,1 µF | 16 V | 0402',
      'SC4D7U6D3V3KX-GP': '4,7 µF | 6,3 V | 0603', 'ST330U2VDM-4-GP': '330 µF | 2 V | CASE-D', 'C0.1u16X0402': '0,1 µF | 16 V | 0402', 'X_C10u6.3X50603': '10 µF | 6,3 V | 0603 | non montée', '10U/6/X5R/6.3V/M/X': '10 µF | 6,3 V | 0603 | non montée',
      '100nF/16V': '100 nF | 16 V', '2u2': '2,2 µF', '4,7µF': '4,7 µF', '16V': null, 'X5R': null, 'PP3V3_S5': null, '12P_0402_50V8J': '12 pF | 50 V | 0402' },
    r: { '10K_0402_5%': '10 kΩ | 0402', '0_0402_5%': '0 Ω | 0402', '100K/F_4': '100 kΩ | 0402', '4K7R2J-2-GP': '4,7 kΩ | 0402', '49D9R2F-GP': '49,9 Ω | 0402', '0R0402-PAD': '0 Ω | 0402', '10K/4/1/X': '10 kΩ | 0402 | non montée',
      '4k7': '4,7 kΩ', '4R7': '4,7 Ω', '10mΩ': '10 mΩ', '0R005': '0,005 Ω', '1/16W': null, '5%': null, '47K(NC)': '47 kΩ | non montée' },
    l: { '1.5UH_7X7X3': '1,5 µH | 7X7MM', '4.7UH_PCMB063T-4R7MS_5.5A_20%': '4,7 µH', '0.47UH-20%-12A': '0,47 µH', '600OHM': '600 Ω' },
  };
  for (const kind in cases) for (const t in cases[kind]) same(say(kind, t), cases[kind][t], t);
});

// Un PDF écrit à la main : une page, des textes [x, y, texte, quart de tour, taille].
const pdfOf = (texts, size = 7, font = '<</Type/Font/Subtype/Type1/BaseFont/Courier>>') => {
  const turn = ['1 0 0 1', '0 1 -1 0', '-1 0 0 -1', '0 -1 1 0'];
  const draw = 'BT /F1 ' + size + ' Tf ' + texts.map(([x, y, t, q, z]) => `/F1 ${z || size} Tf ${turn[q || 0]} ${x} ${y} Tm (${t.replace(/([()\\])/g, '\\$1')}) Tj`).join('\n') + ' ET';
  return bytesOf(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${draw.length}>>stream\n${draw}\nendstream endobj\n5 0 obj${font}endobj\n%%EOF`);
};
// Une carte de petites pièces : [nom, écart des broches].
const boardOf = (list) => {
  const pins = [];
  const parts = list.map(([name, d], i) => { const [x, y] = [300 + (i % 10) * 300, 300 + Math.floor(i / 10) * 300]; pins.push(`${x} ${y} 1 1`, `${x + d} ${y} 2 1`); return `${name} 0 0 10 10 ${i * 2} 1`; });
  return loadText(['0', 'BRDOUT: 5 3600 3600', '0 0', '3600 0', '3600 3600', '0 3600', '0 0', '', 'NETS: 2', '1 GND', '2 SIG1', '', `PARTS: ${parts.length}`, ...parts, '', `PINS: ${pins.length}`, ...pins, '', 'NAILS: 0', ''].join('\n'), 'essai.brd2');
};
const learn = (b, texts, more) => { const parts = SondePlan.gather(pagesOf(pdfOf(texts, ...(more || []))), b); SondePlan.apply(b, parts); return parts; };
const PITCH = { '0201': 20, '0402': 34, '0603': 56 };

test('schéma en colonnes serrées : chaque valeur va à sa pièce, jamais à la voisine du dessous', () => {
  // Repère au-dessus du dessin, valeur dessous : elle touche presque le repère suivant.
  const rows = [['C10', '0.1U_0402_16V7K'], ['C11', '10U_0603_6.3V6M'], ['C12', '1000P_0402_50V7K'], ['C13', '22P_0201_25V8J'], ['C14', '4.7U_0603_10V6K'], ['C15', '1U_0402_10V6K'], ['C16', '0.01U_0201_16V7K'], ['C17', '2.2U_0402_6.3V6M'], ['L18', '33_0201_5%'], ['C19', '3.3U_0603_10V6K']];
  for (const q of [0, 1, 2, 3]) {
    const b = boardOf(rows.map(([n, t]) => [n, PITCH[/_(\d{4})_/.exec(t)[1]]]));
    // La même page, lue droite, tournée d'un quart, à l'envers…
    const at = (x, y) => [[x, y], [-y, x], [-x, -y], [y, -x]][q];
    // C99 n'est pas sur la carte : sa valeur ne doit aller à personne.
    const texts = [...rows, ['C99', '47U_0805_6.3V6M']].flatMap(([n, t], i) => [[...at(100, 700 - i * 23.5), n, q], [...at(100, 700 - i * 23.5 - 15.8), t, q]]);
    learn(b, texts);
    same(rows.map(([n]) => b.partByName.get(n).value), ['0,1 µF 16 V', '10 µF 6,3 V', '1000 pF 50 V', '22 pF 25 V', '4,7 µF 10 V', '1 µF 10 V', '0,01 µF 16 V', '2,2 µF 6,3 V', '33 Ω', '3,3 µF 10 V'], 'quart de tour ' + q);
    same(rows.map(([n]) => b.partByName.get(n).spec.size[0]), [40, 63, 40, 24, 63, 40, 24, 40, 24, 63]);
  }
});
test('schéma : « DY » ou « @ » à côté d’une pièce, seulement si le schéma s’en sert vraiment', () => {
  const list = Array.from({ length: 12 }, (_, i) => 'R' + (20 + i));
  const sheet = (marked, stray) => list.flatMap((n, i) => [[100 + (i % 3) * 120, 700 - Math.floor(i / 3) * 40, n], [100 + (i % 3) * 120, 684 - Math.floor(i / 3) * 40, '10KR2J-3-GP'], marked.includes(n) && [100 + (i % 3) * 120 + 16, 700 - Math.floor(i / 3) * 40, 'DY']].filter(Boolean)).concat(Array.from({ length: stray }, (_, i) => [600, 700 - i * 20, 'DY']));
  const off = (marked, stray) => { const b = boardOf(list.map((n) => [n, 34])); learn(b, sheet(marked, stray)); return b.parts.filter((p) => p.absent).map((p) => p.name); };
  same(off(['R21', 'R25', 'R30'], 0), ['R21', 'R25', 'R30']);
  same(off(['R21'], 0), [], 'une seule fois : pas une preuve');
  same(off(['R21', 'R25', 'R30'], 12), [], 'surtout ailleurs : un autre sens');
  same(off(list.slice(0, 8), 0), [], 'plus de la moitié : ce n’est pas « non montée »');
});
test('schéma : la valeur corrige la nature d’une pièce au nom trompeur', () => {
  const b = boardOf([['L20', 76], ['SL21', 34], ['C22', 34], ['L23', 34], ['L24', 34]]);
  learn(b, [[100, 700, 'L20'], [100, 684, '0_0805_5%'], [100, 600, 'SL21'], [100, 584, '10U_0402_6.3V6M'], [100, 500, 'C22'], [100, 484, '1U_0402_10V6K'], [300, 700, 'L23'], [300, 684, '1UH_0402_20%'], [300, 600, 'L24'], [300, 584, '2.2UH_0402_20%']]);
  same(['L20', 'SL21', 'C22', 'L23'].map((n) => SondeBoard.family(b.partByName.get(n))), ['r', 'c', 'c', 'l']);
  same(SondeCheck.run(b).checks.find((c) => c.code === 'plan-kind').items.map((i) => i.text), ['L20 : résistances', 'SL21 : condensateurs']);
});
test('schéma : les pièces semblables se complètent, et seules les douteuses sont signalées', () => {
  const list = Array.from({ length: 24 }, (_, i) => 'C' + (100 + i));
  const b = boardOf([...list.map((n) => [n, 34]), ['C200', 34], ['C201', 34], ['L202', 90], ['C203', 34]]);
  const at = (i) => [60 + (i % 5) * 100, 700 - Math.floor(i / 5) * 60];
  learn(b, [...list.map((n) => [n, '1U_0402_10V6K']), ['C201', '1U_0201_10V6K'], ['L202', '4.7UH_PCMB_20%'], ['C203', '1U_1206_10V6K']].flatMap(([n, t], i) => [[...at(i), n], [at(i)[0], at(i)[1] - 16, t]]));
  const part = (n) => b.partByName.get(n);
  same([part('C200').spec, SondePlan.proof(part('C200'))], [{ size: [40, 20], like: 24 }, 'like']);
  same(SondePlan.proof(part('C100')), 'plan');
  const doubt = SondeCheck.run(b).checks.find((c) => c.code === 'plan-doubt');
  same([doubt.level, doubt.items.map((i) => i.text)], ['warn', ['C201 : le schéma écrit 0201, impossible avec l’écart de ses broches', 'C203 : le schéma écrit 1206, impossible avec l’écart de ses broches', 'L202 : taille estimée, absente du schéma']]);
  same(SondeCheck.run(boardOf([['C1', 34], ['C2', 34]])).checks.find((c) => c.code === 'plan-lack').n, 2);
});
test('schéma : semblables en désaccord, rien n’est déduit ; une seule à part, elle est signalée', () => {
  const run = (a, b) => {
    const list = Array.from({ length: a + b }, (_, i) => 'C' + (100 + i));
    const board = boardOf([...list, 'C300'].map((n) => [n, 28]));
    learn(board, list.flatMap((n, i) => { const [x, y] = [60 + (i % 6) * 90, 700 - Math.floor(i / 6) * 60]; return [[x, y, n], [x, y - 16, i < a ? '1U_0402_10V6K' : '1U_0201_10V6K']]; }));
    return [board.partByName.get('C300').spec, SondeCheck.run(board).checks.find((c) => c.code === 'plan-doubt').items.map((i) => i.text)];
  };
  same(run(10, 6), [null, ['C300 : taille estimée, absente du schéma']]);
  same(run(24, 1), [{ size: [40, 20], like: 24 }, ['C124 : sa taille ne ressemble pas à celle des pièces de même empreinte']]);
});
test('schéma : polices qui rangent ou dessinent leurs signes à leur façon', () => {
  const word = (s) => s.split('').map((ch) => String.fromCharCode(1 + 'C10.UF_4'.indexOf(ch))).join('');
  const names = '[1/C/one/zero/period/U/F/underscore/four]';
  const read = (font) => pagesOf(pdfOf([[100, 700, word('C10')]], 10, font))[0].map((t) => [t.t, Math.round(t.s), Math.round(t.w)]);
  same(read(`<</Type/Font/Subtype/Type1/FirstChar 1/Widths[500 500 500 500 500 500 500 500]/Encoding<</Differences${names}>>>>`), [['C10', 10, 15]]);
  same(read(`<</Type/Font/Subtype/Type3/FontBBox[0 0 1 1]/FontMatrix[0.8 0 0 0.8 0 0]/FirstChar 1/Widths[1 1 1 1 1 1 1 1]/Encoding<</Differences${names}>>>>`), [['C10', 8, 24]]);
});
test('schéma : les billes d’un processeur ne sont pas des repères', () => {
  const b = boardOf([['R48', 34], ['L17', 34], ['C30', 34], ['C31', 34]]);
  // « R48 » écrit petit, tout contre une valeur, sur le dessin du processeur.
  const parts = SondePlan.gather([[[300, 502, 'R48', 3], [300, 494, '10K_0402_1%', 7], [100, 700, 'R48', 7], [100, 684, '33_0402_5%', 7], [100, 600, 'C30', 7], [100, 584, '1U_0402_10V6K', 7], [100, 500, 'C31', 7], [100, 484, '1U_0402_10V6K', 7]].map(([x, y, t, s]) => ({ x, y, t, s, w: t.length * s * 0.6, turn: 0 }))], b);
  same(parts.R48.value, '33 Ω');
});

// ------------------------------------------- formats de conception, inconnus

test('KiCad et Eagle : valeur, boîtier, pistes, pièce non montée, perçages sans cuivre ignorés', () => {
  for (const f of ['kicad.kicad_pcb', 'kicad-ancien.kicad_pcb', 'eagle.brd']) {
    const b = open(f);
    const net = b.netByName.get('SIG1');
    // KiCad : une piste dessus et une à l'intérieur. Eagle : la liaison pas encore tracée ne compte pas.
    same([net.traces.slice(0, 5).map(Math.round), net.vias.map(Math.round), net.traces.filter((v, i) => i % 6 === 4)], [[550, 550, 900, 500, 1], [700, 520, 3], f === 'eagle.brd' ? [1] : [1, 0]], f);
    same(b.parts.map((p) => p.value), ['22uF', f === 'eagle.brd' ? '10K & 1%' : '10K', 'PMIC'], f);
    same(b.partByName.get('R1').absent, f === 'kicad.kicad_pcb', f + ' : dnp');
    same(SondeReal.prepare(b).looks.get(b.partByName.get('R1')).style, f === 'kicad.kicad_pcb' ? 'bare' : 'small', f + ' : emplacement vide');
    same(b.parts.length, 3, f);
    // La pastille suit la pièce tournée : 0,6 mm dans la longueur, tournée d'un quart pour C1.
    const pad = b.partByName.get('C1').pins[0].pad;
    same(Math.abs(Math.round(Math.sin(pad.rot))), 1, f + ' : pastille tournée');
  }
});
test('coins arrondis : à leur place, dans les trois écritures', () => {
  const near = (b, x, y) => SondeOutline.toEdge(b.outline[0], x, y);
  const s = textOf('kicad.kicad_pcb');
  const line = (a, b) => `(gr_line (start ${a}) (end ${b}) (layer "Edge.Cuts"))`;
  const mid = line('2.54 0', '50.8 0') + line('50.8 0', '50.8 -25.4') + line('50.8 -25.4', '0 -25.4') + line('0 -25.4', '0 -2.54') + '(gr_arc (start 0 -2.54) (mid 0.744 -0.744) (end 2.54 0) (layer "Edge.Cuts"))';
  // Milieu de l'arc : 29,3 mils des deux bords. Une corde passerait à 50.
  for (const [b, x, y] of [[open('eagle.brd'), 29.3, 29.3], [open('kicad-ancien.kicad_pcb'), 29.3, 970.7], [loadText(s.replace(/\(gr_rect.*/, mid), 'x.kicad_pcb'), 29.3, 29.3]]) same([b.outlineGuessed, near(b, x, y) < 1, Math.round(b.bounds.x0), Math.round(b.bounds.y0)], [false, true, 0, 0], b.format);
});
test('Eagle : une puce sous la carte est tournée, puis retournée', () => {
  const b = loadText(swap(textOf('eagle.brd'), 'rot="R90"', 'rot="MR90"'), 'x.brd');
  same(b.partByName.get('U1').pins.map((p) => [p.num, Math.round(p.x), Math.round(p.y), p.side].join(' ')), ['1 550 450 B', '2 450 450 B', '3 450 550 B', '4 550 550 B']);
});
test('KiCad : signes codés dans les noms, bord en courbe libre', () => {
  const s = textOf('kicad.kicad_pcb');
  same(loadText(s.replace(/"SIG1"/g, '"/CLK{slash}DATA{x}"'), 'x.kicad_pcb').partByName.get('R1').pins[0].net.name, '/CLK/DATA{x}');
  const edge = /\(gr_rect[\s\S]*?"Edge.Cuts"\)\)/.exec(s)[0] || '';
  const line = (a, b) => `(gr_line (start ${a}) (end ${b}) (layer "Edge.Cuts"))`;
  const b = loadText(s.replace(edge, line('0 0', '50.8 0') + line('50.8 0', '50.8 -25.4') + line('50.8 -25.4', '0 -25.4') + '(gr_curve (pts (xy 0 -25.4) (xy -5.08 -20.32) (xy -5.08 -5.08) (xy 0 0)) (layer "Edge.Cuts"))'), 'x.kicad_pcb');
  same([b.outline.length, b.outlineGuessed, Math.round(b.bounds.x0)], [1, false, -150]);
});
test('IPC-D-356 : unités, noms longs, et point vu des deux faces', () => {
  const s = textOf('test.d356');
  const span = (text) => { const [p, q] = loadText(text, 'x.d356').partByName.get('R1').pins; return Math.round(Math.hypot(q.x - p.x, q.y - p.y) * 100) / 100; };
  same([span(s), span(swap(s, 'CUST 0', 'CUST 1'))], [40, 15.75]);
  same(open('test.d356').netByName.has('NNAME1'), false);
  const twice = loadText(s.replace(/^327.*U1 +-1 .*$/m, (l) => l + '\n' + l.replace('A01', 'A02')), 'x.d356');
  same(twice.partByName.get('U1').pins.filter((p) => p.num === '1').map((p) => p.side), ['O']);
});

// La carte de démonstration, réécrite dans des formats qui n'existent pas.
const DEMO = () => loadText(SondeDemo.file(), 'demo.cad');
const strange = (b) => {
  const pins = b.parts.flatMap((p) => p.pins.map((q) => ({ r: p.name, n: q.num, x: q.x, y: q.y, net: q.net.kind === 'nc' ? '' : q.net.name, s: q.side })));
  const f = (v, k, d) => (v * k).toFixed(d);
  return {
    titres: ['Designator,Pin Number,"Pin X (mm)",Pin Y (mm),Net Name,Layer', ...pins.map((q) => [q.r, q.n, f(q.x, 0.0254, 4), f(q.y, 0.0254, 4), `"${q.net}"`, { T: 'TopLayer', B: 'Bottom', O: 'Both' }[q.s].replace('TopLayer', 'Top')].join(','))],
    'sans titre': pins.map((q) => `${q.r.padEnd(9)} ${q.n.padEnd(5)} ${f(q.x, 0.001, 5)} ${f(q.y, 0.001, 5)} ${q.s} ${q.net || 'N/C'}`),
    'deux tableaux': ['REFDES;SIDE;VALUE', ...b.parts.map((p) => [p.name, { T: 'TOP', B: 'BOTTOM', O: 'BOTH' }[p.side], p.value].join(';')), 'REFDES;PIN;X;Y;NET', ...pins.map((q) => [q.r, q.n, Math.round(q.x * 10), Math.round(q.y * 10), q.net].join(';'))],
    // Des mesures avant la position : ce ne sont pas des coordonnées.
    'colonnes en trop': pins.map((q, i) => [q.r, q.n, ((i * 7919) % 997) / 10, ((i * 104729) % 1009) / 10, q.net || 'NC', q.s, Math.round(q.x * 10), Math.round(q.y * 10)].join(';')),
    'broche collée': pins.map((q, i) => [i + 1, q.r + '.' + q.n, q.net || 'NC', f(q.x, 0.0254, 3), f(q.y, 0.0254, 3), q.s].join('\t')),
    'ordre inversé': pins.map((q) => [q.net || 'NC', q.s === 'B' ? 'B' : 'T', Math.round(q.x * 25.4), Math.round(q.y * 25.4), q.n, q.r].join('|')),
  };
};
test('formats jamais vus : même carte, broche par broche, dans six écritures', () => {
  const a = DEMO();
  const all = strange(a);
  for (const name in all) {
    const b = SondeBoard.load(utf8(all[name].join('\r\n')), 'carte.xyz', KEYS);
    same(b.format, 'Texte');
    for (const p of a.parts) {
      const q = b.partByName.get(p.name);
      p.pins.forEach((x, i) => {
        const y = q && q.pins[i];
        if (!y || y.num !== x.num || Math.hypot(x.x - y.x, x.y - y.y) > 0.6 || (x.net.kind === 'nc' ? y.net.kind !== 'nc' : y.net.name !== x.net.name)) throw new Error(`${name} : ${p.name}.${x.num} est faux`);
        if (name !== 'ordre inversé' && y.side !== x.side) throw new Error(`${name} : ${p.name}.${x.num} sur la mauvaise face`);
      });
    }
    same(SondeCheck.run(b).checks.find((c) => c.code === 'guessed').level, 'warn', name);
  }
});
test('formats jamais vus : une unité imposée, et un fichier trompeur toujours refusé', () => {
  const a = DEMO();
  const text = strange(a)['sans titre'].join('\n');
  same([undefined, { unit: 'mm' }].map((l) => { const b = SondeBoard.load(bytesOf(text), 'x', KEYS, l); return [b.guessed, Object.values(b.bounds)[2] > 1000]; }), [['pouce', true], ['mm', false]]);
  const rows = a.parts.flatMap((p) => p.pins.map((q) => [p.name, q.num, q.x, q.y, q.net.name]));
  const mixed = rows.map((r, i) => [r[0], r[1], rows[(i * 7919) % rows.length][2], rows[(i * 7919) % rows.length][3], r[4]].join(','));
  const no = {
    nomenclature: ['Ref,Value,Qty,Package', ...a.parts.map((p) => [p.name, '10K', 1, '0402'].join(','))], 'centres seuls': ['Designator,X,Y,Layer', ...a.parts.map((p) => [p.name, p.pins[0].x, p.pins[0].y, 'Top'].join(','))],
    'liaisons seules': rows.map((r) => [r[4].replace(/ /g, '_'), r[0], r[1], 1].join(' ')), 'positions mélangées': mixed, prose: Array.from({ length: 40 }, (_, i) => `La ligne ${i} parle de R${i} et de C${i}, sans rien placer.`),
  };
  for (const name in no) throws(() => SondeBoard.load(utf8(no[name].join('\n')), 'x.txt', KEYS), (e) => (e instanceof SondeParsers.BoardError && /pas de tableau/.test(e.message)) || !print_('     ' + name + ' : ' + e.message));
});
test('format illisible : le diagnostic donne la signature, jamais le contenu', () => {
  const secret = 'NOM_DE_CLIENT';
  const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * i * 31 + (i >> 3)) & 255);
  bytes.set(bytesOf(secret), 300);
  throws(() => SondeBoard.load(bytes, 'carte de paul.tvw', KEYS), (e) => /tvw/.test(e.message) && /Extension : tvw/.test(e.sample) && /Taille : 5000/.test(e.sample) && !/paul/.test(e.sample) && !e.sample.includes(secret) && !e.sample.includes([...bytesOf(secret)].map((b) => b.toString(16)).join(' ')));
});
if (isNode) test('archives .zip et fichiers .gz', () => {
  const zlib = require('zlib');
  const le = (n, size) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 255);
  const files = [['carte/plain.brd', readBytes('tests/fixtures/plain.brd'), 8, 0], ['lisez-moi.txt', bytesOf('bonjour'), 0, 0], ['secret.brd', bytesOf('chiffré'), 8, 1]];
  const [body, list] = [[], []];
  for (const [name, data, how, flags] of files) {
    const packed = how ? [...zlib.deflateRawSync(data)] : [...data];
    list.push(...le(0x02014b50, 4), ...le(20, 2), ...le(20, 2), ...le(flags, 2), ...le(how, 2), ...le(0, 8), ...le(packed.length, 4), ...le(data.length, 4), ...le(name.length, 2), ...le(0, 12), ...le(body.length, 4), ...bytesOf(name));
    body.push(...le(0x04034b50, 4), ...le(20, 2), ...le(flags, 2), ...le(how, 2), ...le(0, 8), ...le(packed.length, 4), ...le(data.length, 4), ...le(name.length, 2), ...le(0, 2), ...bytesOf(name), ...packed);
  }
  const zip = Uint8Array.from([...body, ...list, ...le(0x06054b50, 4), ...le(0, 4), ...le(3, 2), ...le(3, 2), ...le(list.length, 4), ...le(body.length, 4), 0, 0]);
  const inside = SondeParsers.unzip(zip);
  same(inside.map((f) => f.name), ['plain.brd', 'lisez-moi.txt']);
  same(pinsOf(SondeBoard.load(inside[0].bytes(), inside[0].name, KEYS)), PINS);
  same(String.fromCharCode(...inside[1].bytes()), 'bonjour');
  throws(() => SondeParsers.unzip(zip.subarray(0, zip.length - 30)), (e) => /incomplète/.test(e.message));
  same(pinsOf(SondeBoard.load(new Uint8Array(zlib.gzipSync(readBytes('tests/fixtures/plain.brd'))), 'plain.brd.gz', KEYS)), PINS);
});

// Pièges relevés sur de vrais schémas libres (Olimex, tinyVision, Quanta), refaits avec des valeurs inventées.
test('schéma où la valeur est un texte à part : chacune à sa pièce, même plus près de la voisine', () => {
  // Condensateurs debout, serrés : repère à gauche, valeur à droite du dessin, sur la même ligne.
  const caps = ['100nF', '10uF', '22pF', '1uF', '4.7uF', '330nF', '47pF', '2.2uF'];
  const res = ['10k', '4.7k', '220R', '1M', '33R', '2.2k'];
  const b = boardOf([...caps.map((_, i) => ['C' + (10 + i), 34]), ...res.map((_, i) => ['R' + (10 + i), 34]), ['FB1', 56], ['L5', 90]]);
  learn(b, [
    ...caps.flatMap((v, i) => [[100, 700 - i * 14.4, 'C' + (10 + i)], [126, 700 - i * 14.4, v]]),
    // Résistances en ligne : la valeur est sous le dessin, plus près du repère suivant que du sien.
    // Écrites de la dernière à la première : prises une par une, chacune volerait la valeur d'avant.
    ...res.flatMap((v, i) => [[250 + i * 30, 600, 'R' + (10 + i)], [264 + i * 30, 588, v]]).reverse(),
    [100, 400, 'FB1'], [100, 388, 'FB0603/600R/200mA'], [300, 400, 'L5'], [270, 388, 'ABCD3015S1R5NT(1.5uH/2.30A)'],
    // Numéros de broche en colonne, juste à gauche de R10.
    ...['11', '12', '13', '14'].map((t, i) => [236, 610 - i * 7, t]),
  ]);
  same(caps.map((_, i) => b.partByName.get('C' + (10 + i)).value), ['100 nF', '10 µF', '22 pF', '1 µF', '4,7 µF', '330 nF', '47 pF', '2,2 µF']);
  same(res.map((_, i) => b.partByName.get('R' + (10 + i)).value), ['10 kΩ', '4,7 kΩ', '220 Ω', '1 MΩ', '33 Ω', '2,2 kΩ']);
  same(['FB1', 'L5'].map((n) => b.partByName.get(n).value), ['600 Ω', '1,5 µH']);
});
test('schéma aux textes éparpillés : les mots d’un même bout de ligne vont ensemble', () => {
  const list = ['R40', 'R41', 'R42', 'R43', 'R44', 'R45'];
  const b = boardOf([...list.map((n) => [n, 34]), ['C50', 34], ['C51', 34], ['C52', 34]]);
  const say = { R40: ['220', '1%', 'CHIP'], R41: ['0', '1%', 'EMPTY'], R42: ['49.9', '1%', 'EMPTY'], R43: ['4.7K', '5%', 'CHIP'], R44: ['3', '1%', 'EMPTY'], R45: ['402', '1%', 'CHIP'] };
  learn(b, [
    ...list.flatMap((n, i) => {
      const [x, y] = [100 + (i % 2) * 200, 700 - (i >> 1) * 60];
      // « 49.9 » est loin de sa tolérance, mais exactement sur sa ligne.
      const far = n === 'R42' ? -40 : -4;
      return [[x, y, n, 0, 6], [x - 5, y - 6, '1', 0, 6], [x + 16, y - 6, '2', 0, 6], [x + far, y - 15, say[n][0], 0, 5.8], [x + 15, y - 15, say[n][1], 0, 5.8], [x - 18, y + 9, '1/16W', 0, 5.8], [x + 7, y + 9, say[n][2], 0, 5.8], [x + 32, y + 9, '0402LF', 0, 5.8]];
    }),
    // Valeur à gauche du dessin, sur la ligne du repère : colonne de liaison.
    ...['C50', 'C51', 'C52'].flatMap((n, i) => [[500, 700 - i * 15, n, 0, 6], [485, 695 - i * 15, '1', 0, 6], [498, 695 - i * 15, '2', 0, 6], [448, 700 - i * 15, ['0.22UF', '0.1UF', '10PF'][i], 0, 6.7], [519, 700 - i * 15, 'X7R', 0, 6.7], [537, 700 - i * 15, '10%', 0, 6.7]]),
  ]);
  same(list.map((n) => b.partByName.get(n).value.split(' (')[0]), ['220 Ω', '0 Ω', '49,9 Ω', '4,7 kΩ', '3 Ω', '402 Ω']);
  same(list.map((n) => (b.partByName.get(n).spec.size || [])[0]), [40, 40, 40, 40, 40, 40], 'boîtier 0402');
  same(b.parts.filter((p) => p.absent).map((p) => p.name), ['R41', 'R42', 'R44'], 'EMPTY : non montée');
  same(['C50', 'C51', 'C52'].map((n) => b.partByName.get(n).value), ['0,22 µF', '0,1 µF', '10 pF']);
});
test('schéma : ni numéro de broche, ni phrase, ni boîtier ne devient une valeur', () => {
  const b = boardOf(['R60', 'R61', 'R62', 'R63', 'R64'].map((n) => [n, 34]));
  learn(b, [
    // La page mélange deux tailles de numéros : le « 2 » le plus grand reste un numéro.
    ...[0, 1, 2, 3, 4, 5].flatMap((i) => [[400 + i * 40, 500, '1', 0, 6], [420 + i * 40, 500, '2', 0, 6]]),
    [100, 700, 'R60', 0, 12], [40, 700, '0', 0, 9], [20, 696, '1', 0, 7.1], [66, 696, '2', 0, 7.1],
    [100, 600, 'R61', 0, 12], [100, 612, 'Range: 1.67 A', 0, 7],
    [100, 500, 'R62', 0, 12], [100, 491, '0402', 0, 9],
    [100, 400, 'R63', 0, 12], [106, 391, '1', 0, 9], [94, 396, '1', 0, 6], [140, 396, '2', 0, 6],
    // Un numéro de broche suivi de la tolérance, sur la même ligne.
    [100, 300, 'R64', 0, 12], [150, 300, '33', 0, 9], [139, 293, '1', 0, 7.1], [146, 293, '5%', 0, 7.1], [172, 293, '2', 0, 7.1],
  ]);
  same(['R60', 'R61', 'R62', 'R63', 'R64'].map((n) => (b.partByName.get(n).spec || {}).value || ''), ['0 Ω', '', '', '1 Ω', '33 Ω']);
});
test('pièce non montée d’après sa valeur, dans le fichier de la carte', () => {
  const named = (values) => {
    const parts = values.map((v, i) => `(footprint "R" (layer "F.Cu") (at ${i * 5} 0) (property "Reference" "R${i + 1}") (property "Value" "${v}") (pad "1" smd rect (at -0.5 0) (size 0.5 0.5) (layers "F.Cu") (net 1 "A")) (pad "2" smd rect (at 0.5 0) (size 0.5 0.5) (layers "F.Cu") (net 2 "B")))`);
    return loadText(`(kicad_pcb (version 20221018) (generator pcbnew) (net 0 "") (net 1 "A") (net 2 "B") ${parts.join('\n')})`, 'essai.kicad_pcb').parts.filter((p) => p.absent).map((p) => p.value);
  };
  same(named(['10k', 'DNP', '10k DNP', 'NA', 'NA(4k7)', '(na)100K', '1k', '22R', '47k', '100k', '0R', '2k2', '5k1', 'NC7SZ04', 'DNPX1', 'NAND', '3k', '4k', '6k', '7k', '8k', '9k', '12k', '15k']), ['DNP', '10k DNP', 'NA', 'NA(4k7)', '(na)100K']);
  same(named(['NA', 'NA', 'NA', '10k', 'NA', 'DNI']), ['DNI'], '« NA » partout : sans objet, pas une pièce absente');
});
test('ancien fichier Eagle : refus clair, avec quoi faire', () => {
  const bytes = new Uint8Array(4000).fill(7);
  bytes.set([0x10, 0x80, 0x6d, 0, 0xb0, 0x58, 0, 0, 4, 0x10, 4, 10, 4, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0x11, 0], 0);
  throws(() => SondeBoard.load(bytes, 'vieille.brd', {}), (e) => /ancien Eagle.*enregistre-le/.test(e.message));
});
test('IPC-D-356 : une broche libre, au nom coupé par KiCad, reste une broche libre', () => {
  const row = (net, ref, num, x) => '327' + net.padEnd(14) + '   ' + ref.padEnd(6) + '-' + num.padEnd(4) + '      A01X+' + String(x).padStart(6, '0') + 'Y+005000X0400Y0400R000S2';
  const b = loadText(['P  CODE 00', 'P  UNITS CUST 0', row('TED-(J1-PADA8)', 'J1', 'A8', 10000), row('CTED-(U1-PAD4)', 'U1', '4', 20000), row('NET-(C2-PAD1)', 'C2', '1', 30000), row('NET-(C2-PAD1)', 'U1', '5', 20800), row('GND', 'J1', 'A9', 10800), row('GND', 'C2', '2', 30800), '999'].join('\n'), 'essai.d356');
  same(b.pins.map((p) => p.net.kind === 'nc'), [true, true, false, false, false, false]);
});
test('vue réaliste : trous et points ronds, volet de connecteur arrêté à la voisine', () => {
  const pad = (n, x, y, w, h, kind, extra) => `(pad "${n}" ${kind} (at ${x} ${y}) (size ${w} ${h}) ${extra || ''} (layers "F.Cu") (net 1 "A"))`;
  const part = (name, x, y, body) => `(footprint "X" (layer "F.Cu") (at ${x} ${y}) (property "Reference" "${name}") (property "Value" "") ${body})`;
  const flap = '(fp_rect (start -8 -6) (end 8 2) (layer "F.Fab") (width 0.1))';
  const b = loadText('(kicad_pcb (version 20221018) (generator pcbnew) (net 0 "") (net 1 "A") ' + [
    part('H1', 0, 0, pad(1, 0, 0, 6, 6, 'thru_hole circle', '(drill 3.2)')), part('TP1', 20, 0, pad(1, 0, 0, 1, 1, 'smd circle')), part('H2', 40, 0, pad(1, 0, 0, 3.5, 1.5, 'thru_hole oval', '(drill oval 3 1)')), part('TP2', 60, 0, pad(1, 0, 0, 1, 1, 'smd rect')),
    part('CN1', 30, 30, flap + Array.from({ length: 14 }, (_, i) => pad(i + 1, i - 6.5, 2.5, 0.4, 1.2, 'smd rect')).join('')), part('R1', 30, 24.5, pad(1, -0.5, 0, 0.5, 0.5, 'smd rect') + pad(2, 0.5, 0, 0.5, 0.5, 'smd rect')),
  ].join('\n') + ')', 'essai.kicad_pcb');
  const look = (n) => SondeReal.prepare(b).looks.get(b.partByName.get(n));
  same(['H1', 'TP1', 'H2', 'TP2'].map((n) => [look(n).style, !!look(n).round, !!look(n).soft, Math.round(look(n).hole || 0)]), [['ring', true, false, 126], ['pad', true, false, 0], ['pad', false, true, 0], ['pad', false, false, 0]]);
  // Volet ouvert, le dessin monte à 6 mm ; R1 est posée à 5,5 mm du centre : le corps s'arrête avant elle, pas les broches.
  const { cy, h, uy, w } = look('CN1').body;
  const tall = Math.abs(uy) > 0.5 ? w : h;
  const near = Math.min(...b.partByName.get('R1').box.map((c) => c[1]));
  same([cy + tall / 2 < near, tall > 200, tall < 345], [true, true, true], 'corps rogné : ' + Math.round(tall));
});

// ------------------------------------------------------------ banc de mesure
// La carte d'essai, plus quelques cas qu'elle n'a pas : { lignes: [[pièce, x, y, ligne], …], valeurs }.
const madeOf = (pins, values = {}) => {
  const nets = [...new Set(pins.map((p) => p[3]))];
  const parts = [...new Set(pins.map((p) => p[0]))];
  const rows = parts.flatMap((name) => pins.filter((p) => p[0] === name));
  let at = 0;
  const heads = parts.map((name) => { const own = rows.filter((p) => p[0] === name); const [xs, ys] = [own.map((p) => p[1]), own.map((p) => p[2])]; const line = `${name} ${Math.min(...xs) - 20} ${Math.min(...ys) - 20} ${Math.max(...xs) + 20} ${Math.max(...ys) + 20} ${at} 1`; at += own.length; return line; });
  const b = loadText(['0', 'BRDOUT: 5 3000 3000', '0 0', '3000 0', '3000 3000', '0 3000', '0 0', '', `NETS: ${nets.length}`, ...nets.map((n, i) => `${i + 1} ${n}`), '', `PARTS: ${parts.length}`, ...heads, '', `PINS: ${rows.length}`, ...rows.map((p) => `${p[1]} ${p[2]} ${nets.indexOf(p[3]) + 1} 1`), '', 'NAILS: 0', ''].join('\n'), 'essai.brd2');
  for (const name in values) Object.assign(b.partByName.get(name), { value: values[name], family: undefined });
  return b;
};
const benchOf = (b) => {
  const B = SondeBench.study(b);
  const net = (n) => b.netByName.get(n) || (() => { throw new Error('ligne absente : ' + n); })();
  const want = (mode, red, black = 'GND', power = 'off') => SondeBench.expect(B, { mode, red: net(red), black: net(black), power });
  return { B, net, want, text: (...a) => SondeBench.text(a[0], want(...a)) };
};
test('valeurs : µ d’un fichier Windows, chinois d’un fichier GBK, écritures d’atelier', () => {
  same(DEMO().partByName.get('C1013').value, '22 µF');
  const cad = SondeDemo.file().replace(/22 µF/g, '\xb5\xe7\xc8\xdd'); // « condensateur » en GBK
  same(loadText(cad, 'demo.cad').partByName.get('C1013').value, '电容');
  same([['c', '4u7'], ['c', '100 nF'], ['c', '1000 pF 50 V'], ['r', '4,7 kΩ'], ['r', '10K 1%'], ['r', '4R7'], ['r', 'R005'], ['r', '1M'], ['r', '0'], ['r', 'NC']].map(([k, v]) => { const x = SondeBench.amount(k, v); return x === null ? null : +x.toPrecision(4); }),
    [4.7e-6, 1e-7, 1e-9, 4700, 10000, 4.7, 0.005, 1e6, 0, null]);
});
test('multimètre : tension attendue selon que la carte est débranchée, branchée ou allumée', () => {
  const { text, want, B } = benchOf(DEMO());
  same([B.input.net.name, B.input.plug.name], ['VBUS_IN', 'J1']);
  same(['off', 'plug', 'on'].map((p) => text('v', 'PP3V3', 'GND', p)), ['environ 0 V', 'environ 3,3 V, ou 0 V', 'environ 3,3 V']);
  same(text('v', 'VBUS_FUSED', 'GND', 'plug'), 'environ 5 V'); // à travers le fusible F1
  same(text('v', 'PP_CORE', 'GND', 'on'), 'de 0,4 V à 1,4 V');
  same([text('v', 'I2C1_SDA', 'GND', 'on'), want('v', 'I2C1_SDA', 'GND', 'on').sure], ['environ 3,3 V', 'calc']); // tirée par R103
  same(text('v', 'PP3V3', 'PP1V8', 'on'), 'environ 1,5 V');
  same([text('v', 'SDIO_CLK', 'GND', 'on'), want('v', 'SDIO_CLK', 'GND', 'on').sure], ['Valeur inconnue', '']); // un signal ne se devine pas
});
test('multimètre : résistance, bip, capacité, et refus de mesurer sous tension', () => {
  const { text, want } = benchOf(DEMO());
  same([text('o', 'I2C1_SDA', 'PP3V3'), text('o', 'VBUS_IN', 'VBUS_FUSED'), text('b', 'SW_3V3', 'PP3V3')], ['4,7 kΩ, ou un peu moins', 'moins de 1 Ω', 'moins de 1 Ω']);
  same([text('c', 'VBAT', 'GND'), text('c', 'PP3V3', 'GND')], ['environ 30 µF', 'environ 72,3 µF']);
  for (const mode of ['o', 'b', 'd', 'c']) for (const power of ['plug', 'on']) same(/Débranche/.test(text(mode, 'PP3V3', 'GND', power)), true, mode + power);
  same(want('d', 'PP_CORE', 'GND').core, true);
});
test('multimètre : résistances en série, en parallèle et en pont', () => {
  const two = (name, x, a, b) => [[name, x, 500, a], [name, x + 60, 500, b]];
  const b = madeOf([...two('R1', 300, 'A', 'B'), ...two('R2', 500, 'B', 'C'), ...two('R3', 700, 'A', 'C'), ...two('R4', 900, 'C', 'GND'), ...two('R5', 1100, 'D', 'E'), ...two('R6', 1300, 'E', 'F'), ...two('R7', 1500, 'F', 'D')],
    { R1: '1 kΩ', R2: '2 kΩ', R3: '3 kΩ', R4: '500 Ω', R5: '100 Ω', R6: '100 Ω', R7: 'NC' });
  const { want } = benchOf(b);
  const ohms = (x, y) => { const w = want('o', x, y); return w.v === null ? null : Math.round(w.v); };
  same([ohms('A', 'C'), ohms('A', 'GND'), ohms('A', 'B'), ohms('D', 'F')], [1500, 2000, 833, 200]); // 3 k contre 3 k, puis 500 en série ; 1 k contre 5 k
});
test('multimètre : le verdict d’une mesure', () => {
  const { want } = benchOf(DEMO());
  const say = (mode, m, ...a) => { const v = SondeBench.verdict(mode, m, want(mode, ...a)); return [v.state, v.reads || '']; };
  same(say('v', 3.31, 'PP3V3', 'GND', 'on'), ['ok', '']);
  same(say('v', 0, 'PP3V3', 'GND', 'on'), ['bad', 'dead']);
  same(say('v', 2.2, 'PP3V3', 'GND', 'on')[1], 'off');
  same(say('o', 0.4, 'PP3V3', 'GND'), ['bad', 'short']);
  same(say('o', 480, 'PP3V3', 'GND'), ['ok', '']);
  same(say('o', 9000, 'I2C1_SDA', 'PP3V3'), ['bad', 'open']);
  same(say('d', 0.004, 'PP3V3', 'GND'), ['bad', 'short']);
  same(say('d', 0.45, 'PP3V3', 'GND'), ['ok', '']);
});
test('multimètre : où poser les pointes, et qui fabrique la ligne', () => {
  const { B, net } = benchOf(DEMO());
  const at = SondeBench.spot(B, net('PP3V3'), 'T');
  same([at.pin.part === at.mate.part, SondeBoard.family(at.pin.part), at.pin.net.name, at.mate.net.name, at.pin.side], [true, 'c', 'PP3V3', 'GND', 'T']);
  const made = (n) => SondeBench.sources(B, net(n)).map((s) => s.part.name);
  same([made('PP3V3'), made('PP_CORE'), made('VSYS'), made('PP5V')], [['U3', 'L2'], ['U3', 'L5'], ['U2', 'L1'], ['F2']]);
});
// Une broche d'une ligne sur une pièce donnée, et les billes cachées sous les puces.
const pinOf = (b, part, name) => b.partByName.get(part).pins.find((p) => p.net.name === name);
const buriedIn = (b) => (p) => SondeReal.covered(b, p);
// Le logiciel s'appelait Sonde. Ces adresses mènent aux cartes et aux mesures déjà rangées.
test('nom : le rangement des données n’a pas suivi le changement de nom', () => {
  const read = (f) => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8');
  const [win, app, shelf] = ['windows/M9T.cs', 'src/app.js', 'src/shelf.js'].map(read);
  same([win.includes('SpecialFolder.LocalApplicationData), "Sonde")'), win.includes('Page = "https://sonde.invalid/"'), app.includes("getItem('sonde:' + key)"), shelf.includes("const BASE = 'sonde';"), app.includes("data.app !== 'sonde'")], Array(5).fill(true));
});
test('guidage : chaque rond donne une valeur, chaque absence de rond a sa raison', () => {
  const b = DEMO();
  const { B, net } = benchOf(b);
  const hidden = buriedIn(b);
  const gnd = net('GND').pins[0];
  const wrong = [];
  for (const [mode, power] of [['v', 'on'], ['v', 'plug'], ['o', 'off'], ['d', 'off'], ['b', 'off'], ['c', 'off']]) {
    const L = SondeGuide.lines(B, { mode, power, side: 'T', hidden });
    const set = new Set([...L.strong, ...L.weak]);
    if (!set.size || !L.best.length || !L.best.every((p) => set.has(p))) wrong.push(mode + ' : aucun rond');
    for (const p of b.nets.flatMap((n) => n.pins)) {
      if (p === gnd || hidden(p) || (p.side !== 'O' && p.side !== 'T')) { if (set.has(p)) wrong.push('rond mal placé ' + p.net.name); continue; }
      const got = SondeGuide.reads(B, { mode, power, [SondeGuide.line(mode)]: p, [SondeGuide.ground(mode)]: gnd });
      if (SondeGuide.atGround(B, p)) { if (set.has(p)) wrong.push('rond de mesure à la masse'); } else if ((got.kind === 'value') !== set.has(p)) wrong.push([mode, p.net.name, got.kind].join(' '));
      if (got.kind === 'nothing' && !got.why) wrong.push('rien, sans raison : ' + p.net.name);
    }
  }
  same(wrong.slice(0, 5), []);
});
test('guidage : où il ne se passe rien, et pourquoi', () => {
  const b = DEMO();
  const { B, net } = benchOf(b);
  const [rail, gnd] = [net('PP3V3').pins[0], net('GND').pins[0]];
  const say = (o) => { const r = SondeGuide.reads(B, { mode: 'v', power: 'on', red: rail, black: gnd, ...o }); return [r.kind, r.why]; };
  same(say({})[0], 'value');
  same(say({ power: 'off' }), ['nothing', 'La carte est débranchée : aucune tension nulle part.']);
  // Carte branchée mais éteinte : une ligne qui n'arrive qu'au démarrage n'a pas de gros rond.
  const strong = (power) => SondeGuide.lines(B, { mode: 'v', power, side: 'T', hidden: () => false }).strong.some((p) => p.net.name === 'PP5V');
  same([strong('on'), strong('plug')], [true, false]);
  same(say({ red: net('PP3V3').pins[1], black: rail })[0], 'nothing');
  same(say({ red: net('GND').pins[1] }), ['nothing', 'Les deux pointes sont à la masse.']);
  same(say({ red: b.nets.find((n) => n.kind === 'nc').pins[0] }), ['nothing', 'Cette broche n’est reliée à rien.']);
  same(/vernis/.test(say({ red: { miss: true } })[1]), true);
  same(/boîtier/.test(say({ red: { miss: true, part: b.partByName.get('U1') } })[1]), true);
  same([say({ mode: 'o' })[0], say({ mode: 'o', power: 'off' })[0]], ['alert', 'value']);
  same(say({ mode: 'c', power: 'off', red: net('I2C1_SDA').pins[0] }), ['nothing', 'Aucun condensateur entre ces deux points.']);
  same(['v', 'o', 'd', 'b', 'c'].map(SondeGuide.idle), ['0,00 V', 'OL', 'OL', 'OL', '0,000 nF']);
});
test('guidage : l’autre pointe va au bon endroit, selon la pièce et le réglage', () => {
  const b = DEMO();
  const { B, net } = benchOf(b);
  const [r1, r2] = b.partByName.get('R103').pins;
  const cap = b.parts.find((p) => p.name[0] === 'C' && p.pins.some((q) => q.net.name === 'PP3V3') && p.pins.some((q) => q.net.name === 'GND'));
  const [hot, cold] = [cap.pins.find((q) => q.net.name === 'PP3V3'), cap.pins.find((q) => q.net.name === 'GND')];
  const to = (mode, pin) => SondeGuide.partner(B, mode, pin);
  same([to('o', r1) === r2, to('b', r1) === r2, to('v', r1) !== r2, SondeGuide.atGround(B, to('v', r1))], [true, true, true, true]);
  same(['v', 'o', 'd', 'c'].map((m) => to(m, hot) === cold), [true, true, true, true]);
  // Même si une autre masse est plus près, les deux pointes restent sur le condensateur.
  const wide = madeOf([['C1', 300, 500, 'A'], ['C1', 500, 500, 'GND'], ['R1', 300, 530, 'GND'], ['R1', 300, 600, 'B']]);
  same(SondeGuide.partner(SondeBench.study(wide), 'v', wide.partByName.get('C1').pins[0]).part.name, 'C1');
  same([to('c', cold) === hot, to('v', cold), to('v', { miss: true })], [true, null, null]);
  // En diode, les réparateurs mettent la rouge à la masse.
  same(['v', 'o', 'b', 'c', 'd'].map(SondeGuide.ground), ['black', 'black', 'black', 'black', 'red']);
  same(['v', 'd'].map(SondeGuide.line), ['red', 'black']);
  const near = SondeGuide.grounds(B, { pin: hot, side: 'T', hidden: buriedIn(b) });
  const under = SondeGuide.grounds(B, { pin: hot, side: 'B', hidden: buriedIn(b) });
  same([...under.near, ...under.big].filter((p) => p.side === 'T' || buriedIn(b)(p)).length, 0);
  same([near.near.length > 0 && near.near.length <= 10, [...near.near, ...near.big].every((p) => SondeGuide.atGround(B, p) && p.side !== 'B'), new Set(near.big.map((p) => p.part)).size === near.big.length], [true, true, true]);
});
test('guidage : une bille sous une puce renvoie vers un point qui se touche', () => {
  const b = DEMO();
  const { B } = benchOf(b);
  const hidden = buriedIn(b);
  const ball = pinOf(b, 'U1', 'PP3V3') || b.partByName.get('U1').pins.find((p) => p.net.kind === 'pwr');
  const at = SondeGuide.instead(B, ball, hidden);
  // La grosse masse sous une puce à broches est cachée elle aussi, pas les broches du bord.
  const { pins } = b.partByName.get('U3');
  const belly = pins.reduce((x, y) => (y.r > x.r ? y : x));
  same([belly.net.name, pins.filter(hidden).length, hidden(belly)], ['GND', 1, true]);
  same(SondeGuide.grounds(B, { pin: null, side: 'T', hidden }).big.includes(belly), false);
  same([hidden(ball), hidden(at), B.root(at.net) === B.root(ball.net), SondeGuide.instead(B, at, hidden)], [true, false, true, null]);
});
test('guidage : la broche à mesurer sur une pièce choisie par son nom', () => {
  const b = DEMO();
  const { B } = benchOf(b);
  const hidden = buriedIn(b);
  const on = (name, mode = 'v', power = 'on') => SondeGuide.start(B, b.partByName.get(name), { mode, power, hidden });
  same([on('R103').net.name, on('F2').net.kind, on('D1').net.name], ['PP3V3', 'pwr', 'VBUS_IN']);
  same([hidden(on('U3')), on('U3').net.kind], [false, 'pwr']); // une broche du bord, pas la masse du ventre
  same([hidden(on('U1')), on('U1').net.kind, SondeGuide.instead(B, on('U1'), hidden) !== null], [true, 'pwr', true]);
  // Une broche qui se touche passe avant une alimentation cachée.
  same(SondeGuide.start(B, b.partByName.get('R103'), { mode: 'v', power: 'on', hidden: (p) => p.net.name === 'PP3V3' }).net.name === 'PP3V3', false);
  const wrong = b.parts.filter((p) => p.pins.length && !p.pins.includes(on(p.name, 'o', 'off')));
  same(wrong.map((p) => p.name), []);
  const only = madeOf([['TP1', 300, 500, 'GND'], ['R1', 600, 500, 'A'], ['R1', 660, 500, 'GND']]);
  const M = SondeBench.study(only);
  same(SondeGuide.start(M, only.partByName.get('TP1'), { mode: 'v', power: 'on', hidden: () => false }).net.name, 'GND');
});
test('guidage : une phrase par pièce, seulement quand elle sert', () => {
  const b = DEMO();
  const { B } = benchOf(b);
  const say = (mode, name) => SondeGuide.about(B, mode, b.partByName.get(name).pins[0]);
  same([/en Ω, une pointe à chaque bout/.test(say('v', 'R103')), say('o', 'R103')], [true, '']);
  same([/diode/.test(say('v', 'D1')), /OL dans l’autre/.test(say('d', 'D1')), /oscilloscope/.test(say('v', 'Y1')), /transistor/.test(say('o', 'Q1')), /même ligne aux deux bouts/.test(say('v', 'L2')), /doit bipper/.test(say('b', 'L2')), /fusible/.test(say('v', 'F2'))], Array(7).fill(true));
  same([say('v', 'U1'), SondeGuide.about(B, 'v', { miss: true, part: null })], ['', '']);
  const off = madeOf([['R1', 300, 500, 'A'], ['R1', 360, 500, 'B']]);
  off.partByName.get('R1').absent = true;
  same(/n’est pas montée/.test(SondeGuide.about(SondeBench.study(off), 'o', off.partByName.get('R1').pins[0])), true);
});
test('multimètre : le VBUS d’un capteur de courant n’est pas un port USB', () => {
  const { text } = benchOf(madeOf([['C1', 300, 500, 'ISNS_CPU_VBUS'], ['C1', 360, 500, 'GND'], ['C2', 500, 500, 'PP_USBC_VBUS'], ['C2', 560, 500, 'GND']]));
  same([text('v', 'ISNS_CPU_VBUS', 'GND', 'on'), text('v', 'PP_USBC_VBUS', 'GND', 'on')], ['Valeur inconnue', 'environ 5 V']);
});
test('multimètre : une carte sans masse ni alimentation ne casse rien', () => {
  const b = madeOf([['R1', 300, 500, 'A'], ['R1', 360, 500, 'B']]);
  const B = SondeBench.study(b);
  same([B.input, SondeBench.text('v', SondeBench.expect(B, { mode: 'v', red: b.netByName.get('A'), black: null, power: 'on' })) !== ''], [null, true]);
  same(SondeDoctor.possible(B), []);
});
test('schéma : tension écrite à côté d’une ligne', () => {
  const b = madeOf([['C1', 300, 500, 'PP_VDDQ'], ['C1', 360, 500, 'GND'], ['C2', 500, 500, 'PP3V3_S2'], ['C2', 560, 500, 'GND'], ['C3', 700, 500, 'PP_AON'], ['C3', 760, 500, 'GND']]);
  const read = (texts) => SondePlan.rails(pagesOf(pdfOf(texts)), b);
  same(read([[100, 500, 'PP_VDDQ'], [100, 492, 'VOLTAGE=0.6V']]), { PP_VDDQ: 0.6 });
  same(read([[100, 500, 'PP3V3_S2'], [100, 492, 'VOLTAGE=1.8V']]), {}); // le nom dit autre chose
  same(read([[100, 500, 'PP_AON'], [100, 300, 'VOLTAGE=1.8V']]), {}); // trop loin
  same(read([[100, 500, 'PP_AON'], [100, 492, 'VOLTAGE=1.8V'], [400, 500, 'PP_AON'], [400, 492, 'VOLTAGE=3.3V']]), {}); // se contredit
  b.rails = { PP_VDDQ: 0.6 };
  const { text, want } = benchOf(b);
  same([text('v', 'PP_VDDQ', 'GND', 'on').replace(/, ou 0 V$/, ''), want('v', 'PP_VDDQ', 'GND', 'on').sure], ['environ 0,6 V', 'plan']);
});

// ------------------------------------------------------------ diagnostic
const cure = (key, values, first) => {
  const { B } = benchOf(DEMO());
  const done = {};
  const asked = [];
  for (let i = 0; i < 80; i++) {
    const e = SondeDoctor.examine(B, key, done, first);
    if (!e.next) return { end: e.end, asked, done, e };
    const s = e.next.step;
    asked.push(s.mode + ' ' + (s.net ? s.net.name : s.parts.map((p) => p.name).join(' ')));
    done[s.id] = values(s, B);
  }
  throw new Error('le diagnostic ne finit pas');
};
const right = (s, B) => (s.mode === 'look' ? 'ok' : s.mode === 'd' ? '0,45' : s.mode === 'o' ? '400' : String(SondeBench.expect(B, { mode: 'v', red: s.net, black: B.ground, power: s.power }).v || 0.8));
test('diagnostic : une panne décrite avec ses mots', () => {
  const said = (t) => SondeDoctor.understand(t)[0];
  same(said('il entre en DFU mais la restauration plante quand il installe l’OS, rond avec un point d’exclamation'), 'restore');
  same(said('La carte est morte, aucun signe de vie'), 'dead');
  same(said('pas d’image, écran noir'), 'display');
  same(said('il redémarre en boucle'), 'loop');
  same(said('plus de wifi'), 'wifi');
  same(said('le Wi-Fi et le Bluetooth ont disparu depuis une restauration'), 'wifi'); // deux indices contre un
  same(SondeDoctor.understand('bonjour'), []);
});
test('diagnostic : un court-circuit arrête la recherche et nomme les pièces', () => {
  const { end, asked } = cure('restore', (s, B) => (s.mode === 'o' && s.net.name === 'PP3V3' ? '0,3' : right(s, B)));
  same([end.kind, end.net.name, end.sure, end.made.map((p) => p.name)], ['short', 'PP3V3', true, ['U3', 'L2']]);
  same([end.chips.some((p) => p.name === 'U6'), end.caps.length > 5, end.chips.some((p) => p.name === 'U3')], [true, true, false]);
  same(asked[0][0], 'o'); // sans courant d'abord
});
test('diagnostic : une tension absente remonte jusqu’à ce qui l’alimente', () => {
  const one = cure('restore', (s, B) => (s.mode === 'v' && s.net.name === 'PP3V3' ? '0' : right(s, B)));
  same([one.end.kind, one.end.net.name, one.end.chip.name, one.end.input.name], ['dead', 'PP3V3', 'U3', 'VSYS']);
  const all = cure('restore', (s, B) => (s.mode === 'v' ? '0' : right(s, B)));
  same([all.end.kind, all.end.trail.length > 1, all.end.trail[1].name], ['dead', true, 'VSYS']);
});
test('diagnostic : tout est bon, ou rien n’a été mesuré', () => {
  const good = cure('restore', right);
  same([good.end.kind, good.end.none, /soudures/.test(good.end.text)], ['clear', false, true]);
  const none = cure('restore', () => 'skip');
  same([none.end.kind, none.end.none, /rien ne permet de conclure/.test(none.end.text)], ['clear', true, true]);
  let n = 0;
  same(/2 mesures ont été passées/.test(cure('restore', (s, B) => (n++ < 2 ? 'skip' : right(s, B))).end.text), true);
  same(new Set(good.asked).size, good.asked.length); // jamais deux fois la même
});
test('diagnostic : les pannes proposées et les étapes rejouées suivent la carte', () => {
  const { B } = benchOf(DEMO());
  same(['restore', 'dead', 'wifi', 'short'].every((k) => SondeDoctor.possible(B).includes(k)), true);
  same(SondeDoctor.possible(B).includes('camera'), false);
  const steps = SondeDoctor.replay(B, 'restore', 'check').map((s) => s.id + ':' + s.state);
  same([steps[0], steps.find((s) => /^check/.test(s)), steps[steps.length - 1]], ['input:ok', 'check:stop', 'end:never']);
  same(SondeDoctor.replay(B, 'restore').find((s) => s.state === 'stop').id, 'copy');
  same(cure('restore', () => 'skip', ['wifi']).e.boxes[0].circuit.key, 'wifi'); // le journal passe devant
});
test('diagnostic : une prise se regarde avant de se mesurer, et ses fils se vérifient', () => {
  const { B } = benchOf(DEMO());
  const wire = (d) => cure('button', (s) => (s.mode === 'd' ? d : 'ok'));
  same(wire('0,45').asked, ['look J5', 'd PWR_BTN_L']);
  same([wire('0,45').end.kind, wire('0,001').end.kind, wire('OL').end.kind], ['clear', 'short', 'cut']);
  const bent = cure('button', () => 'bad');
  same([bent.end.kind, bent.end.parts.map((p) => p.name), bent.asked.length], ['plug', ['J5'], 1]);
  same(cure('dead', right).asked[0], 'look J1'); // la prise d'arrivée d'abord
  same(cure('short', right).asked.some((x) => /^look/.test(x)), false); // un court-circuit se cherche au multimètre
  const all = cure('plugs', right);
  same([all.asked.length, all.end.kind], [1, 'clear']);
  same(SondeDoctor.circuit(B, 'plugs').plugs.length, B.board.parts.filter((p) => SondeBoard.family(p) === 'j').length);
  const serves = (n) => SondeDoctor.serves(B, B.board.partByName.get(n));
  same([serves('J1'), serves('J3'), serves('J4'), serves('J7')], ['Arrivée du courant', 'Écran', 'Ventilateur', 'Son']);
  same(['keys', 'lid'].some((k) => SondeDoctor.possible(B).includes(k)), false); // rien à montrer : pas proposé
  // Un fil de bouton qui n'arrive à aucune prise ne se montre pas.
  const lost = benchOf(madeOf([['U1', 300, 500, 'PWR_BTN_L'], ['U1', 360, 500, 'PP1V8_MIC'], ['U1', 420, 500, 'GND'], ['C1', 700, 500, 'PP1V8_MIC'], ['C1', 760, 500, 'GND']], {})).B;
  same([SondeDoctor.possible(lost).includes('button'), SondeDoctor.circuit(lost, 'mic').rails.length], [false, 0]);
});
test('diagnostic : le nom de la feuille d’un schéma KiCad ne trompe pas', () => {
  const b = madeOf([['J1', 300, 500, '/WiFi et HDMI/TX0'], ['J1', 360, 500, '/WiFi et HDMI/TX1'], ['J1', 420, 500, '/WiFi et HDMI/FAN_PWM'], ['U1', 700, 500, 'GND']], {});
  const { B } = benchOf(b);
  same([SondeDoctor.serves(B, b.partByName.get('J1')), SondeDoctor.circuit(B, 'wifi').plugs.length], ['Ventilateur', 0]);
});
test('diagnostic : la mémoire vive d’une puce Apple est dans le boîtier du processeur', () => {
  const balls = Array.from({ length: 240 }, (_, i) => ['U1', 300 + (i % 20) * 30, 300 + Math.floor(i / 20) * 30, i < 12 ? 'PP1V06_DRAM' : i < 100 ? 'GND' : 'NET' + i]);
  const { B } = benchOf(madeOf([...balls, ['C1', 1500, 300, 'PP1V06_DRAM'], ['C1', 1560, 300, 'GND']], {}));
  const it = SondeDoctor.circuit(B, 'ram');
  same([it.chips.map((p) => p.name), !!it.inside, it.rails.map((n) => n.name)], [['U1'], true, ['PP1V06_DRAM']]);
});
test('piste : chaque cause qui se voit sur la carte y mène, au bon endroit', () => {
  const none = { see: {}, done: {} };
  for (const [key, c] of Object.entries(SondeMachine.CAUSES)) {
    const at = SondeMachine.placeOf(key, none);
    same(!!at, !['simple', 'logiciel'].includes(c.kind) || key === 'firmware', key);
    if (!at) continue;
    same(!!SondeDoctor.SYMPTOMS[at.fault], true, key);
    for (const x of at.first) same(!!SondeDoctor.CIRCUITS[x], true, key + ' ' + x);
  }
  // Une restauration ratée se mesure pendant la copie, le stockage d'abord.
  same(SondeMachine.placeOf('nand', none), { fault: 'storage', first: ['storage'] });
  same(SondeMachine.placeOf('nand', { see: {}, done: { restore: 'install' } }), { fault: 'restore', first: ['storage'] });
  same(SondeMachine.placeOf('ram', { see: {}, done: { restore: 'install' } }), { fault: 'restore', first: ['ram'] });
  same(SondeMachine.placeOf('panel', { see: {}, done: { restore: 'install' } }).fault, 'display');
  const { B } = benchOf(DEMO());
  const led = SondeDoctor.examine(B, 'restore', {}, ['wifi'], 'Désigné par la piste retenue.').boxes[0];
  same([led.circuit.key, led.why], ['wifi', 'Désigné par la piste retenue.']); // absent de la liste de cette panne
});
test('multimètre : les gestes de l’atelier se lisent comme en vrai', () => {
  const b = DEMO();
  const { B, net } = benchOf(b);
  const [g1, g2] = net('GND').pins.filter((p) => p.part && p.part.pins.length === 2);
  const read = (mode, red, black) => { const r = SondeGuide.reads(B, { mode, power: 'off', red, black }); return [r.kind, !!r.want.beep]; };
  same([read('b', g1, g2), read('o', g1, g2)[0], read('d', g1, g2)[0], read('v', g1, g2)[0], read('c', g1, g2)[0]], [['value', true], 'value', 'value', 'nothing', 'nothing']);
  const chirp = (caps) => {
    const list = caps.flatMap((c, i) => [['C' + i, 300 + i * 200, 500, 'PP3V3'], ['C' + i, 360 + i * 200, 500, 'GND']]);
    const made = benchOf(madeOf([...list, ['U1', 3000, 500, 'PP3V3'], ['U1', 3060, 500, 'GND']], Object.fromEntries(caps.map((c, i) => ['C' + i, c]))));
    return made.want('b', 'PP3V3', 'GND').chirp;
  };
  same([chirp(['10uF']), Math.round(chirp(['470uF', '470uF']) * 1000)], [0, 28]); // un gros réservoir fait un bip bref
});

// --------------------------------------------------------------- journaux
test('journal : une restauration arrêtée à la copie du système', () => {
  const r = SondeJournal.read('Found device in DFU mode\nSending iBEC (120000 bytes)...\nWaiting for NAND (28)\nCreating partition map (11)\nRestoring image (13)\n[====    ] 34.0%\nERROR: Unable to restore device');
  same([r.kind, r.symptom, r.stop, r.percent, r.first], ['restore', 'restore', 'copy', 34, ['storage', 'ram']]);
  same(r.rows.filter((x) => x.kind === 'step').map((x) => x.text), ['Attente de la NAND', 'Partage du stockage', 'Copie du système']);
});
test('journal : codes d’erreur, relecture fausse, réussite, plantage, texte sans rapport', () => {
  const alone = SondeJournal.read('The operation couldn’t be completed. (AMRestoreErrorDomain error 4041.)');
  same([alone.code, alone.stop, /4041/.test(alone.more.join())], [4041, null, true]);
  same(/câble/.test(SondeJournal.read('AMRestoreErrorDomain error 4013').more.join()), true);
  const digest = SondeJournal.read('Restoring image (13)\nVerifying restore (14)\nAPFS digest mismatch\nGot status 14');
  same([digest.stop, digest.status, /relecture/.test(digest.say)], ['check', 14, true]);
  const fine = SondeJournal.read('Restoring image (13)\nRestore Finished');
  same([fine.stop, /sans erreur/.test(fine.say)], ['end', true]);
  const panic = SondeJournal.read('panic(cpu 1 caller 0xf): "ANS2 Recoverable Panic - assert failed: command timeout"');
  same([panic.kind, panic.symptom, panic.first], ['panic', 'loop', ['storage']]);
  same([SondeJournal.read('bonjour\nrien ici').kind, SondeJournal.read('').kind], ['', '']);
});

// ---------------------------------------------------------- dessin des pièces
test('réaliste : chaque prise prend la forme que disent ses broches', () => {
  const type = (pins, value) => { const b = madeOf(pins.concat([['R1', 2500, 2500, 'A'], ['R1', 2560, 2500, 'B']]), value ? { J1: value } : {}); const l = SondeReal.prepare(b).looks.get(b.partByName.get('J1')); return l.plug ? l.plug.type : l.style; };
  const line = (n, step, y, from = 0) => Array.from({ length: n }, (_, i) => ['J1', 600 + i * step, y, 'S' + (from + i)]);
  same(type([...line(20, 16, 600), ...line(20, 16, 700, 20)]), 'press');
  same(type([...line(24, 20, 600), ['J1', 540, 690, 'GND'], ['J1', 1120, 690, 'GND']]), 'zif');
  same(type([...line(12, 20, 600), ['J1', 560, 640, 'GND'], ['J1', 860, 640, 'GND'], ['J1', 560, 800, 'GND'], ['J1', 860, 800, 'GND']], 'USB_C_Receptacle'), 'port');
});
test('une prise se reconnaît aussi à sa valeur', () => {
  const b = madeOf([1, 2, 3, 4].flatMap((i) => [['DC5', 300 + i * 50, 500, 'S' + i], ['X1', 300 + i * 50, 800, 'S' + i], ['X2', 300 + i * 50, 1100, 'S' + i]]), { DC5: 'PWR-JACK', X1: 'TYPE C', X2: '24 MHz' });
  same(['DC5', 'X1', 'X2'].map((n) => SondeBoard.family(b.partByName.get(n)) === 'j'), [true, true, false]);
});
test('condensateur à quatre broches en croix : posé droit, broches à leur taille', () => {
  const cross = (x, y, l, s) => [{ x: x - l, y }, { x, y: y + s }, { x: x + l, y }, { x, y: y - s }];
  const c = SondeBoard.crossOf(cross(500, 500, 30, 14));
  same([Math.round(c.x), Math.round(c.y), Math.abs(c.ux), Math.abs(c.uy)], [500, 500, 1, 0]);
  same(SondeBoard.crossOf([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }]), null); // quatre coins, pas une croix
  const b = madeOf([['C1', 470, 500, 'A'], ['C1', 500, 514, 'GND'], ['C1', 530, 500, 'A'], ['C1', 500, 486, 'GND'], ['C2', 670, 500, 'A'], ['C2', 730, 500, 'GND']]);
  const o = SondeReal.prepare(b).looks.get(b.partByName.get('C1')).body;
  same(Math.min(Math.abs(o.ux), Math.abs(o.uy)) < 0.01, true, 'penché ' + o.ux + ' ' + o.uy);
});
test('lettres gravées : tout repère et toute valeur s’écrivent, le reste passe par la police', () => {
  same(['U7700', 'C77A0', '0,47 µH', '10 µF 6,3 V', '4,7 kΩ', 'BQ25700A/RSNR'].filter((t) => !SondeStrokes.knows(t)), []);
  same(SondeStrokes.knows('电容'), false);
  same(Object.values(SondeStrokes.GLYPHS || {}).every((g) => /^[0-9a-f]+:[()0-9a-f ]*$/i.test(g)), true);
});

test('correction à la main : la pièce suit, et revient comme avant', () => {
  const b = DEMO();
  const [r, l] = ['R101', 'L2'].map((n) => b.partByName.get(n));
  const shot = (p) => JSON.stringify([p.family, !!p.absent, p.size || null, p.box, p.extent, p.pins.map((q) => q.r)]);
  const before = b.parts.map((p) => { SondeBoard.family(p); return shot(p); });
  SondePlan.correct(b, { R101: { kind: 'l', size: [60, 80] }, L2: { fit: 'non' }, constructor: { kind: 'c' } });
  same([SondeBoard.family(r), r.size, l.absent, SondePlan.proof(r)], ['l', [80, 60], true, 'fix']);
  same(b.parts.filter((p) => p.auto).map((p) => p.name).sort(), ['L2', 'R101']);
  const seen = SondeCheck.run(b).checks.find((c) => c.id === 'fixed' || c.title === 'Corrigées par toi');
  same(seen && seen.n, 2);
  SondePlan.correct(b, { R101: { kind: 'c' } });
  same([SondeBoard.family(r), SondeBoard.family(l), !!l.absent, JSON.stringify(r.box) === JSON.stringify(r.auto.box)], ['c', 'l', false, true]);
  SondePlan.correct(b, {});
  same(b.parts.map(shot).filter((s, i) => s !== before[i]), []);
});
test('correction à la main : elle l’emporte sur le schéma, même lu après', () => {
  const b = DEMO();
  const r = b.partByName.get('R101');
  SondePlan.correct(b, { R101: { kind: 'l' } });
  SondePlan.correct(b, {});
  SondePlan.apply(b, { R101: { page: 1, kind: 'r', off: true, value: '10 kΩ' } });
  SondePlan.correct(b, { R101: { kind: 'l', fit: 'oui' } });
  same([SondeBoard.family(r), !!r.absent], ['l', false]);
  SondePlan.correct(b, {});
  same([SondeBoard.family(r), !!r.absent], ['r', true]);
});
test('correction à la main : un fichier de mesures abîmé ne passe pas', () => {
  const read = (f) => SondePlan.readFix(f);
  same([null, 'l', {}, { kind: 'constructor' }, { size: [1e9, 3] }, { size: ['40', '20'] }, { size: [NaN, 20] }, { size: [40] }, { fit: true }].map(read), Array(9).fill(null));
  same(read({ kind: 'l', size: [20, 40], fit: 'non', autre: 1 }), { kind: 'l', fit: 'non', size: [40, 20] });
});
test('correction à la main : les pièces identiques ont la même famille et la même empreinte', () => {
  const b = DEMO();
  for (const part of b.parts) {
    const like = SondePlan.twins(b, part);
    const d = (p) => Math.hypot(p.pins[0].x - p.pins[p.pins.length - 1].x, p.pins[0].y - p.pins[p.pins.length - 1].y);
    if (like.includes(part) || like.some((p) => p.pins.length !== part.pins.length || SondeBoard.family(p) !== SondeBoard.family(part) || (p.pins.length === 2 && Math.abs(d(p) - d(part)) > 1.6))) throw new Error('mauvais semblable de ' + part.name);
  }
  const c = b.partByName.get('C1001');
  const n = SondePlan.twins(b, c).length;
  if (!n) throw new Error('aucun semblable');
  SondePlan.correct(b, { [SondePlan.twins(b, c)[0].name]: { kind: 'r', size: [200, 100] } });
  same(SondePlan.twins(b, c).length, n, 'une pièce corrigée reste retrouvée');
});
test('mise à jour : l’adresse est celle du dépôt, et la page ne se connecte pas', () => {
  const read = (f) => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8');
  const [win, mac, page, plist] = ['windows/M9T.cs', 'mac/M9T.swift', 'src/index.html', 'mac/Info.plist'].map(read);
  for (const text of [win, mac]) for (const url of ['https://api.github.com/repos/Merlin-OS/M9T/releases/latest', 'https://github.com/Merlin-OS/M9T/releases/download/']) same(text.split(url).length, 2, url);
  same(/connect-src|https?:/.test(/Content-Security-Policy" content="([^"]*)"/.exec(page)[1]), false);
  same(/AssemblyVersion\("(\d+\.\d+\.\d+)\.0"\)/.exec(win)[1], /ShortVersionString<\/key><string>([\d.]+)</.exec(plist)[1], 'même version sur Windows et Mac');
});

// ------------------------------------------------- la machine simulée

const mac = (start) => { const m = SondeMachine.MACHINES.find((x) => x.id.startsWith(start)); if (!m) throw new Error('machine absente : ' + start); return m; };
const probe = (m, see, done, cases) => SondeMachine.examine(mac(m), { see, done: done || {} }, cases);

test('machine simulée : chaque règle ne nomme que des causes qui existent', () => {
  const { ASKS, TRIES, CAUSES, KNOWN, weights } = SondeMachine;
  const rules = [...Object.values(ASKS).flatMap((a) => Object.values(a.one || a.many)), ...Object.values(TRIES).flatMap((t) => Object.values(t.out))];
  for (const [say, text] of rules) {
    same(say.length > 1, true);
    for (const c of Object.keys(weights(text))) if (c !== '*' && !CAUSES[c]) throw new Error(say + ' : ' + c);
  }
  for (const c of Object.values(CAUSES)) {
    if (c.fault && !SondeDoctor.SYMPTOMS[c.fault]) throw new Error('panne inconnue du diagnostic : ' + c.fault);
    for (const t of c.cure || []) if (!TRIES[t]) throw new Error(t);
    same(typeof c.fix, 'string');
  }
  for (const k of KNOWN) same([!!CAUSES[k.cause], k.from.length > 5, SondeMachine.MACHINES.some(k.on)].join(), 'true,true,true', k.say);
  same(new Set(SondeMachine.MACHINES.map((m) => m.id)).size, SondeMachine.MACHINES.length, 'un nom par machine');
});

test('machine simulée : iMac M1, rond avec « ! », du premier essai jusqu’au stockage', () => {
  const see = { screen: 'exclam', life: 'signes' };
  const next = (done) => { const e = probe('iMac 24 pouces M1', see, done); return e.next && e.next.key; };
  same(next({}), 'dfu');
  same(next({ dfu: 'vu' }), 'revive');
  same(next({ dfu: 'vu', revive: 'non' }), 'restore');
  const end = probe('iMac 24 pouces M1', see, { dfu: 'vu', revive: 'non', restore: 'install' });
  same([end.causes[0].key, end.end, SondeMachine.CAUSES.nand.fault].join(), 'nand,clear,storage');
  same(end.causes[0].pro.includes('Restaurer le Mac : ça échoue pendant l’installation du système'), true);
  same(end.causes.find((c) => c.key === 'firmware').con[0], 'Restaurer le Mac : ça échoue pendant l’installation du système');
  same(probe('iMac 24 pouces M1', see, { dfu: 'vu', revive: 'ok' }).solved, 'firmware');
});

test('machine simulée : MacBook Air M4, un modèle dont on n’a pas la carte', () => {
  const m = mac('MacBook Air 13 et 15 pouces M4');
  same(/la plus à droite, quand on regarde le côté gauche/.test(SondeMachine.dfuPort(m)), true);
  same(/MagSafe 3/.test(SondeMachine.chargerOf(m)), true);
  same(SondeMachine.asksOf(m).includes('led'), true);
  const e = probe(m.id, { screen: 'noir', life: 'aucun', led: 'eteint' });
  same(e.next.key, 'charger');
  same(e.tries.some((t) => ['smc', 'nvram', 'usbboot', 'sticks', 'ssd', 'psu'].includes(t.key)), false, 'rien de réservé aux Intel');
  same(e.causes.some((c) => ['smc', 'nvram', 'supply', 'disk', 'gpu'].includes(c.key)), false);
  const last = probe(m.id, { screen: 'noir', life: 'aucun', led: 'eteint', amp: 'bas' }, { charger: 'non', hold: 'non', load: 'non', dfu: 'pas' });
  same(last.causes[0].key, 'rail');
});

test('machine simulée : la prise DFU suit la liste d’Apple', () => {
  const side = (start) => (/gauche, quand|droite, quand|droite, vue|gauche, vue|milieu/.exec(SondeMachine.dfuPort(mac(start))) || [''])[0];
  const want = {
    'MacBook Air 13 et 15 pouces M5': 'droite, quand', 'MacBook Air 13 et 15 pouces M3': 'gauche, quand', 'MacBook Air 13 pouces M1': 'gauche, quand', 'MacBook Air 13 pouces Retina': 'droite, quand',
    'MacBook Pro 14 pouces M4 2024': 'droite, quand', 'MacBook Pro 14 et 16 pouces M4': 'gauche, quand', 'MacBook Pro 14 pouces M3 2023': 'gauche, quand', 'MacBook Pro 16 pouces 2019': 'droite, quand',
    'MacBook Neo': 'gauche, quand', 'iMac 24 pouces M1': 'droite, vue', 'Mac mini M6': 'milieu', 'Mac mini M4': 'gauche, vue', 'Mac mini Intel 2018': 'droite, vue', 'Mac Studio M1': 'droite, vue', 'MacBook Pro 13 et 15 pouces Retina': '',
  };
  for (const [m, s] of Object.entries(want)) same(side(m), s, m);
});

test('machine simulée : si c’est cette panne, l’enquête la retrouve, sur chaque Mac', () => {
  const { MACHINES, ASKS, weights, chances, causesOf, asksOf, optionsOf } = SondeMachine;
  const effect = (text, c) => { const w = weights(text); return c in w ? w[c] : w['*'] || 0; };
  let count = 0;
  for (const m of MACHINES) for (const c of causesOf(m)) {
    if (c === 'host') continue; // n'a de sens qu'une fois le Mac branché à un autre
    const see = {};
    for (const ask of ['screen', 'life', 'led', 'lamp', 'moves', 'bad', 'past']) {
      if (!asksOf(m).includes(ask)) continue;
      const [w, k] = optionsOf(m, ask).map(([key, rule]) => [effect(rule[1], c), key]).sort((a, b) => b[0] - a[0])[0];
      if (ask === 'screen' && w <= 0.4) see.screen = 'session';
      else if (['past', 'bad', 'moves'].includes(ask) ? w >= 1.5 : w > 0) see[ask] = ASKS[ask].many ? [k] : k;
    }
    if (see.screen === 'session') for (const k of ['life', 'led', 'lamp']) delete see[k];
    const done = {};
    let e = null;
    for (let i = 0; i < 20; i++) {
      e = SondeMachine.examine(m, { see, done });
      same(Math.abs(e.causes.reduce((n, x) => n + x.p, 0) - 1) < 1e-9, true, 'la somme fait un');
      if (!e.next) break;
      if (e.next.key in done) throw new Error('essai proposé deux fois : ' + e.next.key);
      if (e.next.key === 'restore' && done.revive !== 'non') throw new Error('effacer avant de réanimer : ' + m.id);
      done[e.next.key] = Object.entries(chances(e.next.key, c)).sort((a, b) => b[1] - a[1])[0][0];
    }
    const rank = e.causes.findIndex((x) => x.key === c);
    if (rank > 2 || e.next) throw new Error(`${m.id}, ${c} : rang ${rank + 1} après ${JSON.stringify([see, done])}`);
    count++;
  }
  same(count > 1500, true);
});

test('machine simulée : une piste écartée le reste, et une réponse retirée la rend', () => {
  const at = (done) => probe('MacBook Air 13 pouces M1', { screen: 'noir', life: 'aucun' }, done).causes.find((c) => c.key === 'charger');
  same(at({}).p > 0.1, true);
  same(at({ charger: 'non' }).p < 0.001, true);
  same(at({ charger: 'non' }).level, 'Écartée');
  same(probe('MacBook Air 13 pouces M1', { screen: 'noir', life: 'aucun' }, { charger: 'non', hold: 'non', load: 'non' }).causes[0].key !== 'charger', true);
});

test('machine simulée : un rapport de plantage collé oriente l’enquête', () => {
  const read = (t) => SondeJournal.read(t);
  const heart = read('{"bug_type":"210","panicString":"panic(cpu 0 caller 0xf): userspace watchdog timeout\\nservice returned not alive with context : Missing sensor(s): TB0T TX9Z\\nDebugger message"}');
  same(heart.tags, ['sensor']);
  same(heart.more, ['Capteur absent : TB0T, le plus souvent la batterie, sur les Mac.', 'Capteur absent : TX9Z. M9T ne connaît pas ce nom.']);
  const seen = ['ANS2 Recoverable Panic', 'DCP PANIC', 'AGXMetal fault', 'wlan0 watchdog', 'apcie link timeout', 'SMC PANIC', 'dram error', 'AppleUSBXHCI', 'SEP Panic', 'mystère'].map((t) => read('panic(cpu 1 caller 0xf): "' + t + '"').tags[0]);
  same(seen, ['storage', 'display', 'gpu', 'wifi', 'pcie', 'power', 'ram', 'usb', 'sep', 'rien']);
  same([read('Waiting for NAND (28)\nERROR: failed'), read('Flashing firmware (18)\nERROR: failed'), read('Found device in DFU mode\nERROR: failed'), read('Restore Finished'), read('bonjour')].map((r) => (r.tags || []).join()), ['r-stock', 'r-micro', 'r-usb', '', '']);
  const all = Object.keys(SondeMachine.ASKS.log.many);
  for (const t of [...seen, 'sensor', 'r-stock', 'r-micro', 'r-usb', 'r-debut']) same(all.includes(t), true, t);
  const top = (id, tag) => SondeMachine.examine(SondeMachine.find(id), { see: { log: [tag] }, done: {} }, []).causes.slice(0, 2).map((c) => c.key);
  const imac = SondeMachine.fromTitle('iMac 24 pouces M1, 2021').id;
  same([top(imac, 'sensor')[0], top(imac, 'storage')[0], top(imac, 'wifi')[0], top(imac, 'ram')[0], top(imac, 'r-stock')[0], top(imac, 'r-usb')[0]], ['sensor', 'nand', 'wifi', 'ram', 'nand', 'host']);
});

test('machine simulée : une carte rangée retrouve sa machine', () => {
  const of = (file) => (SondeMachine.fromTitle(SondeShelf.describe(file).title) || {}).id;
  same(of('820-02009-A.brd'), 'iMac 24 pouces M1 2021');
  same(SondeMachine.fromTitle('MacBook Pro 13 pouces sans Touch Bar, 2016-2017').name, '13 pouces sans Touch Bar');
  same(SondeMachine.fromTitle('MacBook Pro 13 pouces Touch Bar, 2016-2017').name, '13 et 15 pouces Touch Bar');
  same(SondeMachine.fromTitle('MacBook Pro 15 pouces, 2012').name, '13 et 15 pouces');
  same(SondeMachine.fromTitle('MacBook Pro 15 pouces Retina, 2012').name, '13 et 15 pouces Retina');
  same(SondeMachine.fromTitle('MacBook Pro 15 pouces, 2010'), null);
  same(SondeMachine.fromTitle('iPhone 12'), null);
});

test('machine simulée : une réparation gardée aide la suivante, un fichier abîmé non', () => {
  const see = { screen: 'pomme', life: 'signes', moves: 'boucle' };
  const kept = SondeMachine.readCase({ machine: 'MacBook Air 13 pouces M1 2020', cause: 'battery', see, done: { hold: 'non' }, note: 'batterie changée', date: '2026-12-27' });
  const p = (m, cases) => probe(m, see, {}, cases).causes.find((c) => c.key === 'battery');
  same(p('MacBook Air 13 pouces M2', [kept]).p > 2 * p('MacBook Air 13 pouces M2', []).p, true);
  same(p('MacBook Air 13 pouces M2', [kept]).cases.length, 1);
  same(p('MacBook Pro 13 et 15 pouces Retina', [kept]).cases.length, 0, 'autre famille');
  same(probe('MacBook Air 13 pouces M2', { screen: 'dossier', bad: ['son'] }, {}, [kept]).causes.some((c) => c.cases.length), false, 'autres signes');
  same([null, 3, {}, { machine: 'x', cause: 'battery' }, { machine: kept.machine, cause: '__proto__' }].map(SondeMachine.readCase).join(), ',,,,');
  const odd = SondeMachine.readCase({ machine: kept.machine, cause: 'battery', see: { screen: 'constructor', bad: ['son', 'toString', 4], life: ['aucun'] }, done: { hold: 'valueOf', nul: 'ok' }, note: 5 });
  same(JSON.stringify([odd.see, odd.done, odd.note]), '[{"bad":["son"]},{},""]');
});

// ------------------------------------------- le schéma à l'écran

const drawnOf = (code, page = '', more = '') => SondePlan.open(bytesOf(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1/MediaBox[10 20 210 120]/Rotate 90>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R${page}/Resources<</Font<</F1 5 0 R>>/XObject<</X1 6 0 R>>/ColorSpace<</Cs1[/Separation/Noir/DeviceGray 7 0 R]>>>>>>endobj\n4 0 obj<</Length ${code.length}>>stream\n${code}\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Courier-BoldOblique>>endobj\n6 0 obj<</Type/XObject/Subtype/Form/Matrix[1 0 0 1 50 0]/Length 27>>stream\n0 0 m 5 0 l S 9 w 1 0 0 RG \nendstream endobj\n${more}%%EOF`)).sheet(0);

test('schéma à l’écran : cadre, sens, traits, courbes et couleurs', () => {
  const s = drawnOf('q 2 0 0 2 10 0 cm 3 w 1 0 0 RG 0 0 m 10 0 l 10 5 l h S Q 0.5 g 1 2 3 4 re f 0 0 m 1 1 2 2 3 3 c 4 4 5 5 v 6 6 7 7 y S 0 0 m 9 9 l n 1 1 m 2 2 l S');
  same([s.box, s.turn, s.items.length], [[10, 20, 210, 120], 1, 4], 'le cadre et le sens viennent de la page au-dessus');
  same(s.items[0], { d: [0, 10, 0, 1, 30, 0, 1, 30, 10, 3], fill: null, line: '#ff0000', w: 6 });
  same(s.items[1], { d: [0, 1, 2, 1, 4, 2, 1, 4, 6, 1, 1, 6, 3], fill: '#808080', line: null, w: 1 }, 'Q rend la couleur et l’échelle d’avant');
  same(s.items[3].d, [0, 1, 1, 1, 2, 2], 'un tracé abandonné ne revient pas');
  same(s.items[2].d, [0, 0, 0, 2, 1, 1, 2, 2, 3, 3, 2, 3, 3, 4, 4, 5, 5, 2, 6, 6, 7, 7, 7, 7]);
  same(drawnOf('', '/Rotate 0/CropBox[0 0 50 40]').box.concat(drawnOf('', '/Rotate -90').turn), [0, 0, 50, 40, 3]);
});

test('schéma à l’écran : encres, morceaux rappelés, textes visibles et cachés', () => {
  const ink = (code) => drawnOf(code + ' 0 0 1 1 re f').items[0].fill;
  same([ink('0 0 0 1 k'), ink('1 0 0 0 k'), ink('0.2 0.4 1 rg'), ink('/Cs1 cs 1 scn'), ink('/Cs1 cs 0 scn'), ink('/Autre cs 1 sc')], ['#000000', '#00ffff', '#3366ff', '#000000', '#ffffff', '#ffffff']);
  const s = drawnOf('0 1 0 RG 2 w /X1 Do 0 0 m 1 0 l S');
  same(s.items.map((x) => [x.d, x.line, x.w]), [[[0, 50, 0, 1, 55, 0], '#00ff00', 2], [[0, 0, 0, 1, 1, 0], '#00ff00', 2]], 'un morceau rappelé garde l’encre, puis la rend');
  const t = drawnOf('BT 1 0 0 rg /F1 10 Tf 0 1 -1 0 40 50 Tm (U1) Tj 3 Tr (cach) Tj ET').items;
  same([t.length, t[0].t, t[0].face, t[0].fill, t[0].m], [1, 'U1', 'italic bold mono', '#ff0000', [0, 1, -1, 0, 40, 50]]);
});

test('schéma à l’écran : chaque nom de la carte est situé, dans les quatre sens', () => {
  const b = boardOf([['C10', 34], ['R20', 34]]);
  const at = (texts) => SondePlan.named(b, pagesOf(pdfOf(texts, 10))[0]).map((e) => [e.kind, e.name, Math.round(e.x), Math.round(e.y), Math.round(e.w), e.turn]);
  same(at([[100, 700, 'C10']]), [['part', 'C10', 100, 700, 18, 0]]);
  same(at([[100, 700, 'x C10,sig1']]), [['part', 'C10', 112, 700, 18, 0], ['net', 'SIG1', 136, 700, 24, 0]], 'chaque mot a sa place dans la phrase');
  same(at([[100, 300, 'R20', 1], [200, 300, 'R20', 2], [300, 300, 'R20', 3]]).map((e) => e.slice(2)), [[100, 300, 18, 1], [200, 300, 18, 2], [300, 300, 18, 3]]);
  same(at([[1, 1, 'C100 C1 GN']]), [], 'un nom proche n’est pas le bon');
});

// ------------------------------------------- réparations et sauvegarde

const sheetData = () => ({ app: 'sonde', version: 1, file: 'x.brd', parts: { C1: { value: '10 µF', note: 'chauffe' } }, nets: { VBUS: { v: { m: '5,1', r: '5' }, o: { m: '120', r: '' }, note: 'entrée' }, GND: { o: { m: '', r: '0' } } }, fault: { key: 'dead', text: '', done: { a: 'ok' }, log: null }, bench: { 'a|b': '3' } });
const at = (n) => new Date(2026, 11, 27, 10, 0, 0, n);

test('réparations : une nouvelle machine repart sans mesure, et rien n’est perdu', () => {
  const d = sheetData();
  SondeFolder.job(d, at(1)).name = 'Client A';
  SondeFolder.start(d, at(2));
  same(JSON.stringify(d.nets), JSON.stringify({ VBUS: { v: { m: '', r: '5' }, note: 'entrée' }, GND: { o: { m: '', r: '0' } } }), 'références et notes restent');
  same([d.parts.C1.note, d.fault, d.bench, d.job.name, d.jobs.length].join('|'), 'chauffe|||' + '|1');
  d.nets.VBUS.v.m = '4,2';
  d.job.name = 'Client B';
  const a = d.jobs[0].id;
  same(SondeFolder.resume(d, a, at(3)), true);
  same([d.job.name, d.nets.VBUS.v.m, d.nets.VBUS.v.r, d.nets.VBUS.o.m, d.fault.key, d.bench['a|b'], d.jobs.map((j) => j.name + j.nets.VBUS.v)].join('|'), 'Client A|5,1|5|120|dead|3|Client B4,2');
  same(SondeFolder.resume(d, 'absent', at(4)), false);
  same(d.job.name, 'Client A', 'un identifiant inconnu ne change rien');
});

test('réparations : une machine vide n’encombre pas la liste', () => {
  const d = { app: 'sonde', version: 1, parts: {}, nets: { VBUS: { v: { m: '', r: '5' } } } };
  SondeFolder.start(d, at(1));
  SondeFolder.start(d, at(2));
  same((d.jobs || []).length, 0);
  d.job.name = 'Client A';
  SondeFolder.start(d, at(2));
  same(d.jobs.map((j) => j.name).join(), 'Client A', 'un nom suffit pour la garder');
  SondeFolder.drop(d, d.jobs[0].id);
  d.nets.VBUS.v.m = '5';
  SondeFolder.start(d, at(2));
  same([d.jobs.length, new Set([d.job.id, ...d.jobs.map((j) => j.id)]).size].join(), '1,2', 'jamais deux fois le même identifiant');
});

test('réparations : une machine saine donne les références', () => {
  const d = sheetData();
  SondeFolder.start(d, at(1));
  d.nets.VBUS.v.m = '0,3';
  same(SondeFolder.reference(d, d.jobs[0].id), 2);
  same(JSON.stringify([d.nets.VBUS.v, d.nets.VBUS.o]), '[{"m":"0,3","r":"5,1"},{"m":"","r":"120"}]');
  SondeFolder.drop(d, d.jobs[0].id);
  same(d.jobs.length, 0);
});

test('sauvegarde : aller et retour sans perte, et un fichier abîmé ne passe pas', () => {
  const d = sheetData();
  SondeFolder.job(d, at(1)).name = 'Client A';
  SondeFolder.start(d, at(2));
  d.stars = [{ kind: 'part', name: 'C1' }];
  d.spots = [{ x: 1, y: 2, side: 'T', text: 'ici', layout: '[false,false,false]' }];
  d.layout = { flat: false, unit: 'mm' };
  const back = SondeFolder.unpack(JSON.parse(JSON.stringify(SondeFolder.pack({ abcd1234: d }, [], at(5)))));
  const plain = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
  same(plain(back.boards.abcd1234), plain(Object.assign({}, d, { fault: undefined, jobs: [Object.assign({}, d.jobs[0], { fault: { key: 'dead', text: '', done: { a: 'ok' }, first: null, log: null } })] })));
  for (const bad of [null, 1, [], {}, { app: 'm9t' }, { app: 'm9t', kind: 'sauvegarde' }, { app: 'autre', kind: 'sauvegarde', boards: {} }, { app: 'sonde', nets: {} }]) same(SondeFolder.unpack(bad), null);
  const odd = SondeFolder.unpack({ app: 'm9t', kind: 'sauvegarde', boards: { 'a/../b': d, '<b>': d, zzzz: { app: 'sonde', nets: { N: { v: { m: 5, r: {} } }, M: 'x' }, parts: { P: { fix: { kind: 'c' }, value: ['x'] } }, jobs: [null, { id: '<i>' }, { id: 'ok1', name: 3, nets: { A: { v: '1', zz: '2' } }, fault: { key: 'constructor' } }], fault: { key: 'toString' }, spots: [{ x: 'a' }], layout: { flat: 'oui' } } }, cases: ['x', {}] });
  same(Object.keys(odd.boards).join(), 'zzzz');
  same(JSON.stringify([odd.boards.zzzz.nets, odd.boards.zzzz.jobs, odd.boards.zzzz.fault, odd.boards.zzzz.spots, odd.boards.zzzz.layout, odd.cases]), '[{},[{"id":"ok1","name":"","note":"","date":"","nets":{"A":{"v":"1"}},"fault":null,"bench":{}}],null,[],{},[]]');
});

test('sauvegarde : reprendre n’écrase jamais ce qui est sur l’ordinateur', () => {
  const here = sheetData();
  SondeFolder.job(here, at(1)).name = 'Ici';
  const there = sheetData();
  SondeFolder.job(there, at(1)).name = 'Ailleurs';
  there.nets.VBUS.v = { m: '9', r: '8' };
  there.nets.NEUF = { v: { m: '1', r: '1,1' }, note: 'vu là-bas' };
  there.parts.C1 = { value: '22 µF' };
  there.parts.C2 = { value: '1 µF' };
  const out = SondeFolder.merge(here, there, at(9));
  same(JSON.stringify([out.nets.VBUS.v, out.nets.NEUF, out.parts.C1.value, out.parts.C2.value, out.job.name]), JSON.stringify([{ m: '5,1', r: '5' }, { note: 'vu là-bas', v: { m: '', r: '1,1' } }, '10 µF', '1 µF', 'Ici']));
  same(out.jobs.map((j) => j.name + ' ' + j.nets.VBUS.v).join(), 'Ailleurs 9');
  same(out.jobs[0].id !== out.job.id, true, 'deux réparations gardent deux identifiants');
  same(SondeFolder.merge(out, there, at(10)).jobs.length, 1, 'reprendre deux fois n’ajoute rien');
  same(SondeFolder.merge(null, there, at(1)), there);
});

test('fiche : tout ce qui vient de l’utilisateur ou du fichier est neutralisé', () => {
  const page = SondeFolder.sheet({ name: '<img src=x onerror=alert(1)>', note: 'a\n"b"', title: 'iMac', rows: [['<b>', 'Tension', '5 V', '', '']], notes: [['C1', '<script>']], end: ['Rien & tout'], image: 'javascript:alert(1)' });
  same(/<img|<script|onerror=alert\(1\)>|<b>|javascript/.test(page), false);
  same(/a<br>&quot;b&quot;/.test(page) && /Rien &amp; tout/.test(page) && /&lt;b&gt;/.test(page), true);
  same(/<img src="data:image\/jpeg;base64,AAAA"/.test(SondeFolder.sheet({ image: 'data:image/jpeg;base64,AAAA' })), true);
});

print_('\n' + passed + ' réussis, ' + failed + ' ratés');
if (failed) {
  if (isNode) process.exit(1);
  else quit(1);
}
