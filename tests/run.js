/* Vérifie que chaque format redonne exactement la même carte.
 *   node tests/run.js      (ou jsc tests/run.js sur Mac, depuis la racine)
 */
const isNode = typeof process !== 'undefined' && process.versions && process.versions.node;
const SOURCES = ['crypt', 'xzz', 'parsers', 'board', 'demo'].map((n) => 'src/' + n + '.js');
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
  'phone.pcb': 'PCB (XZZ)', 'phone-xor.pcb': 'PCB (XZZ)',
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
    if (!['v3.bvr', 'panel.cad'].includes(file)) same(b.pins.filter((p) => p.test).map((p) => [p.x, p.y, p.net.name]), [[1500, 800, 'SIG1']], 'point de test');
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
test('pistes et vias par net', () => {
  same(open('phone.pcb').netByName.get('SIG1').traces, [550, 550, 900, 500]);
  same(open('phone.pcb').netByName.get('SIG1').vias, [700, 520]);
  same(open('gencad.cad').netByName.get('SIG1').traces, [550, 550, 900, 500]);
});
test('clé absente ou fausse', () => {
  const need = (kind, wrong) => (e) => e instanceof SondeParsers.KeyError && e.kind === kind && e.wrong === wrong;
  throws(() => open('phone.pcb', {}), need('xzz', false));
  throws(() => open('phone.pcb', { xzz: SondeCrypt.readKey('1111111111111111', 'xzz') }), need('xzz', true));
  throws(() => open('encrypted.fz', {}), need('fz', false));
  throws(() => open('encrypted.fz', { fz: new Int32Array(44) }), need('fz', true));
  same(SondeCrypt.readKey('123', 'xzz'), null);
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

print_('\n' + passed + ' réussis, ' + failed + ' ratés');
if (failed) {
  if (isNode) process.exit(1);
  else quit(1);
}
