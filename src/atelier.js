/* L'atelier : multimètre, alimentation et diagnostic, à droite de la carte.
 * Les calculs sont dans bench.js, doctor.js et journal.js. Ici, seulement l'écran. */
const SondeAtelier = (app) => {
  const { state, h, $ } = app;
  const B = SondeBench;
  const D = SondeDoctor;
  const G = SondeGuide;
  // hold : la pointe prise en main avec « Déplacer ». Sans elle, M9T choisit selon l'endroit.
  const t = { mode: 'v', range: 0, power: 'off', red: null, black: null, hold: null, fixed: false };
  let bench = null;
  let play = null; // étape montrée pendant « Rejouer la panne »
  let wide = true; // diagnostic : vue d'ensemble des points à tester, ou de près
  let pick = ''; // une mesure choisie hors de l'ordre
  let timer = 0;

  // ------------------------------------------------------------- la carte

  const made = () => {
    if (!bench || bench.board !== state.board || bench.rails !== state.board.rails) {
      bench = B.study(state.board, app.valueOf);
      bench.rails = state.board.rails;
    }
    return bench;
  };
  // Une valeur corrigée à la main, un schéma ajouté, une autre carte : tout se recalcule.
  function reset(all) {
    bench = null;
    halo = null;
    marks = null;
    if (!all) return;
    t.red = t.black = t.hold = null;
    t.fixed = false;
    t.power = 'off';
    stopPlay();
  }
  const isOpen = () => state.panel === 'meter' || state.panel === 'fault';
  const busy = () => (state.panel === 'meter' ? 'meter' : state.panel === 'fault' ? 'fault' : '');
  const fault = () => state.data.fault || (state.data.fault = { key: '', text: '', done: {}, log: null });
  const groundNet = () => made().ground;

  function open(kind) {
    if (!state.board) return;
    stopPlay();
    if (state.panel === kind) return close();
    mute();
    state.panel = kind;
    if (kind === 'meter' && !t.red && !t.black && state.sel.net && !['gnd', 'nc'].includes(state.sel.net.kind)) t[G.line(t.mode)] = reachable(state.sel.pin) || B.spot(made(), state.sel.net, state.view.side).pin;
    app.refresh();
  }
  function close() {
    stopPlay();
    mute();
    state.panel = '';
    app.refresh();
  }

  // ------------------------------------------------------------- pointes

  // Ce qui est soudé sous une puce : aucune pointe ne le touche.
  const hidden = (pin) => SondeReal.covered(state.board, pin);
  const reachable = (pin) => (pin && !hidden(pin) ? pin : null);
  const isGround = (pin) => G.atGround(made(), pin);

  /* Les deux pointes. Celle qui n'est pas encore posée est proposée au bon endroit (auto) : l'autre
   * bout de la pièce ou la masse la plus proche. Une pointe à la masse attend que tu choisisses la ligne. */
  function tips() {
    const set = (pin) => pin && { pin, auto: false };
    const guess = (pin) => { const p = G.partner(made(), t.mode, pin); return p && { pin: p, auto: true }; };
    return { red: set(t.red) || (t.black && guess(t.black)), black: set(t.black) || (t.red && guess(t.red)) };
  }
  const NONE = { name: '', kind: 'nc', pins: [] };
  // La pointe qu'un clic à cet endroit poserait.
  function tipFor(pin) {
    if (t.hold) return t.hold;
    const own = G.ground(t.mode);
    const placed = t[G.line(t.mode)];
    // Une pointe déjà tenue à la masse y reste : c'est l'autre qui se promène, même vers une autre masse.
    if (isGround(pin)) return 'bod'.includes(t.mode) && t[own] && t[own] !== pin && isGround(t[own]) ? G.line(t.mode) : own;
    return placed && placed !== pin && G.partner(made(), t.mode, placed) === pin ? own : G.line(t.mode);
  }
  function put(pin) {
    if (!pin) return;
    const tip = tipFor(pin);
    const own = G.ground(t.mode);
    if (tip === own) t.fixed = t.hold === own;
    // La pointe de masse revient à la masse quand l'autre change d'endroit, sauf si tu l'as posée exprès.
    else if (t[own] && !t.fixed && !isGround(t[own])) t[own] = null;
    t[tip] = pin;
    t.hold = null;
    heard = null; // reposée au même endroit, elle bipe de nouveau
    app.refresh();
  }
  // Un clic pose une pointe là où il tombe : sur une broche, sur un boîtier ou sur le vernis.
  function pinAt(found, world) {
    if (!found || found.pin || !found.part) return found ? found.pin : null;
    const gap = (p) => Math.hypot(p.x - world[0], p.y - world[1]);
    const near = found.part.pins.slice().sort((a, b) => gap(a) - gap(b))[0];
    return near && (found.part.pins.length <= 3 || gap(near) < Math.max(near.r * 2, 9 / state.view.scale)) ? near : null;
  }
  const missAt = (world, part) => ({ miss: true, x: world[0], y: world[1], r: 4, side: state.view.side, net: NONE, part: part || null, num: '' });
  function click(found, world) {
    // Un numéro cliqué sur la carte : cette mesure passe devant.
    if (discs.list.length) {
      const [x, y] = app.toScreen(discs.m, ...world);
      const d = discs.list.find((q) => Math.abs(q.at[0] - x) < q.half + 2 && Math.abs(q.at[1] - y) < 13);
      if (d) return goTo(d.p);
    }
    const pin = pinAt(found, world);
    const part = found && found.part;
    if (pin) return put(pin);
    // Le diagnostic a déjà posé les pointes : un clic à côté ne les enlève pas.
    if (state.panel === 'fault' || (!part && !app.onBoard(world))) return;
    put(missAt(world, part));
  }

  // Prendre une pointe par son manche et la promener : elle lit et bipe au passage, comme en vrai.
  let held = null; // { tip, at } pendant le geste
  const LEAN = { red: 0.62, black: -0.62 };
  function grab([x, y], m) {
    if (!isOpen() || play !== null) return null;
    const two = tips();
    for (const tip of ['red', 'black']) {
      const pin = two[tip] && two[tip].pin;
      if (!pin || !app.onSide(pin)) continue;
      const [px, py] = app.toScreen(m, pin.x + (pin.pad ? pin.pad.dx : 0), pin.y + (pin.pad ? pin.pad.dy : 0));
      const [c, s] = [Math.cos(LEAN[tip]), Math.sin(LEAN[tip])];
      const [across, along] = [(x - px) * c + (y - py) * s, (y - py) * c - (x - px) * s];
      const k = size();
      if (Math.abs(across) <= 11 * k && along <= -8 * k && along >= -112 * k) return { tip, dx: px - x, dy: py - y };
    }
    return null;
  }
  function slide(tip, found, world) {
    const two = tips();
    const rest = G.other(tip);
    // L'autre pointe ne bouge plus pendant le geste, même si elle était seulement proposée.
    if (!t[rest] && two[rest]) t[rest] = two[rest].pin;
    t.hold = null;
    if (tip === G.ground(t.mode)) t.fixed = true;
    let pin = pinAt(found, world);
    if (pin && hidden(pin)) pin = null; // sous une puce, on glisse sur le boîtier
    const was = t[tip];
    t[tip] = pin || missAt(world, found && found.part);
    held = { tip, at: world };
    if (was === t[tip] || (was && was.miss && t[tip].miss && was.part === t[tip].part)) return app.paint();
    app.refresh();
  }
  function drop() {
    if (!held) return;
    if (t[held.tip].miss && !app.onBoard(held.at)) t[held.tip] = null;
    held = null;
    app.refresh();
  }
  // Changer de réglage garde les pointes en place, mais la diode se mesure rouge à la masse.
  function turnTo(mode) {
    // Tourner la molette sur ces réglages, à l'établi, c'est avoir débranché la carte.
    const cut = mode !== 'v' && t.power !== 'off';
    if (cut) t.power = 'off';
    const fresh = mode === 'b' && t.mode !== 'b';
    setMode(mode);
    app.refresh();
    if (fresh && !ringing()) beep(0.07);
    if (cut) app.notice('Carte débranchée : cette mesure se fait sans courant.');
  }
  function setMode(mode) {
    if (G.ground(mode) !== G.ground(t.mode)) swap();
    if (t[G.ground(mode)] && !t.fixed && !isGround(t[G.ground(mode)])) t[G.ground(mode)] = null;
    Object.assign(t, { mode, range: 0 });
  }
  function swap() { [t.red, t.black] = [t.black, t.red]; }
  // Une pièce choisie dans la liste : la pointe de mesure va dessus, l'autre est proposée.
  function onPart(part) {
    const pin = G.start(made(), part, { mode: t.mode, power: t.power, hidden });
    const cold = isGround(pin);
    Object.assign(t, { hold: null, fixed: false, [G.line(t.mode)]: cold ? null : pin, [G.ground(t.mode)]: cold ? pin : null });
    state.sel = { part, pin: null, net: null }; // entourée ; sa fiche s'ouvre en fermant le multimètre
    app.show(part.box, part.side, 0.4);
    app.refresh();
  }
  const spotOf = (net, side) => {
    const b = made();
    if (!b.spots) b.spots = new Map();
    const id = side + net.name;
    if (!b.spots.has(id)) b.spots.set(id, B.spot(b, net, side));
    return b.spots.get(id);
  };
  // Pose les deux pointes au meilleur endroit d'une ligne et y amène la vue.
  function aim(net, mode = t.mode, power = t.power, move = true, side = state.view.side) {
    const s = spotOf(net, side);
    const cold = isGround(s.pin);
    Object.assign(t, { mode, power, range: 0, hold: null, fixed: false, [G.line(mode)]: cold ? null : s.pin, [G.ground(mode)]: cold ? s.pin : s.mate || null });
    if (move) {
      const box = s.pin.part ? s.pin.part.box : [];
      app.show([[s.pin.x, s.pin.y], ...(s.mate ? [[s.mate.x, s.mate.y]] : []), ...box], s.pin.side, 0.13);
    }
    app.refresh();
  }
  const place = (pin) => (pin && pin.miss ? (pin.part ? `sur le dessus de ${pin.part.name}` : 'sur le vernis') : pin ? (pin.part ? `${pin.part.name}, broche ${pin.num || pin.order}` : 'point de test') : '');

  // --------------------------------------------------------- l'instrument

  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag, props, ...kids) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(props || {})) if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (v !== null && v !== false) el.setAttribute(k, v);
    el.append(...kids.flat().filter(Boolean));
    return el;
  };
  // Chiffres à sept segments. Les segments éteints se devinent, comme sur un vrai écran.
  const SEG = { a: 'M3 1H9', b: 'M10 2V8.4', c: 'M10 10.6V17', d: 'M3 18H9', e: 'M2 10.6V17', f: 'M2 2V8.4', g: 'M3 9.5H9' };
  const LIT = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', O: 'abcdef', L: 'fed', '-': 'g', ' ': '' };
  function digits(text) {
    const chars = [];
    for (const c of text) if (c === ',') { if (chars.length) chars[chars.length - 1][1] = true; } else chars.push([c, false]);
    while (chars.length < 4) chars.unshift([' ', false]);
    const g = chars.map(([c, dot], i) => svg('g', { transform: `translate(${i * 15.5} 0)` },
      Object.entries(SEG).map(([s, d]) => svg('path', { d, class: (LIT[c] || '').includes(s) ? 'lit' : 'dim' })), svg('circle', { cx: 13, cy: 18, r: 1.25, class: dot ? 'lit dot' : 'dim dot' })));
    return svg('svg', { class: 'digits', viewBox: `-1 -1 ${chars.length * 15.5 + 1} 21`, 'aria-hidden': 'true' }, svg('g', { transform: 'skewX(-5) translate(1.6 0)' }, g));
  }

  const SPOTS = [['v', -104], ['o', -52], ['d', 0], ['b', 52], ['c', 104]];
  const ICON = {
    v: () => [svg('path', { d: 'M-7 -6 L-3.4 5 L0.2 -6', class: 'ink' }), svg('path', { d: 'M4 -3H12', class: 'ink' }), svg('path', { d: 'M4 1H5.6M7.2 1H8.8M10.4 1H12', class: 'ink' })],
    o: () => [svg('path', { d: 'M-7 6H-2.6V4.2A6 6 0 1 1 2.6 4.2V6H7', class: 'ink' })],
    d: () => [svg('path', { d: 'M-9 0H9M4 -5V5M-4 -5L4 0L-4 5Z', class: 'ink' })],
    b: () => [svg('path', { d: 'M-5 0h.01M-1.4 -3.4A4.8 4.8 0 0 1 -1.4 3.4M2 -5.6A8 8 0 0 1 2 5.6M5.4 -7.6A11.4 11.4 0 0 1 5.4 7.6', class: 'ink' })],
    c: () => [svg('path', { d: 'M-9 0H-2M2 0H9M-2 -6V6M2 -6V6', class: 'ink' })],
  };
  function dial(set) {
    const at = SPOTS.find((s) => s[0] === t.mode)[1];
    const turn = (deg, r) => [Math.sin((deg * Math.PI) / 180) * r, -Math.cos((deg * Math.PI) / 180) * r];
    return svg('svg', { class: 'dial', viewBox: '-96 -76 192 122', role: 'radiogroup', 'aria-label': 'Sélecteur du multimètre' },
      svg('circle', { r: 43, class: 'well' }), svg('circle', { r: 39, class: 'knob' }),
      svg('g', { class: 'grip', transform: `rotate(${at})` }, svg('rect', { x: -9, y: -38, width: 18, height: 76, rx: 7 }), svg('path', { d: 'M0 -34V-18', class: 'mark' })),
      SPOTS.map(([k, deg]) => {
        const [x, y] = turn(deg, 62);
        const go = () => set(k);
        return svg('g', { class: 'stop', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})`, role: 'radio', tabindex: 0, 'aria-checked': String(k === t.mode), 'aria-label': B.DIAL[k].label, onclick: go, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } } },
          svg('title', {}, B.DIAL[k].label), svg('rect', { x: -17, y: -13, width: 34, height: 26, class: 'hit' }), ICON[k]());
      }));
  }

  const RANGE = { v: ['200 mV', '2 V', '20 V', '200 V'], o: ['200 Ω', '2 kΩ', '20 kΩ', '200 kΩ', '2 MΩ', '20 MΩ'], d: ['2 V'], b: ['200 Ω'], c: ['2 nF', '20 nF', '200 nF', '2 µF', '20 µF', '200 µF', '2 mF'] };
  const rangeText = (mode, r) => RANGE[mode][B.DIAL[mode].ranges.indexOf(r)];
  const PROOF = { plan: 'Écrit dans le schéma', name: 'Lu dans le nom de la ligne', calc: 'Calculé', usual: 'Ordre de grandeur', ref: 'Relevé sur une carte saine' };

  // Ce qui doit se lire, la carte saine passant avant le calcul.
  function wanted() {
    const { red, black } = tips();
    const [r, k] = [red && red.pin, black && black.pin];
    const got = G.reads(made(), { mode: t.mode, power: t.power, red: r, black: k });
    // La ligne mesurée : celle des deux qui n'est pas la masse.
    const at = [r, k].find((p) => G.known(p) && !isGround(p)) || null;
    const net = at ? at.net : null;
    const grounded = !!net && [r, k].some(isGround);
    const flipped = grounded && t.mode === 'v' && isGround(r);
    const base = { net, grounded, flipped, at, got, both: !!(r && k), ref: false, want: got.want };
    const as = t.mode === 'b' ? 'o' : t.mode; // le bip et les ohms lisent la même résistance
    const kept = grounded && !flipped && 'dvo'.includes(as) && ['value', 'unknown'].includes(got.kind) && (t.mode !== 'v' || t.power === 'on') ? app.entryOf(net, as) : null;
    const known = kept && kept.r ? SondeBoard.readValue(kept.r, as) : null;
    if (known === null) return base;
    const why = 'Référence notée pour cette ligne.';
    return { ...base, ref: true, got: { kind: 'value', why, want: got.want }, want: { v: known, lo: known * 0.9, hi: known * 1.1, sure: 'ref', why, beep: t.mode === 'b' && known < B.BEEP } };
  }
  const key = () => { const { red, black } = tips(); return [t.mode, t.power, red && red.pin.net.name, black && black.pin.net.name].join('|'); };
  // Tension et résistance à la masse vont avec les mesures de la ligne ; le reste, avec l'atelier.
  const shared = (g) => g && ('do'.includes(t.mode) || (t.mode === 'v' && t.power === 'on'));
  function saved(w) {
    if (!w.net) return '';
    return (shared(w.grounded && !w.flipped) ? app.entryOf(w.net, t.mode).m : (state.data.bench || {})[key()]) || '';
  }
  function keep(w, text) {
    if (!w.net) return;
    if (shared(w.grounded && !w.flipped)) app.edit('nets', w.net.name, (d) => { d[t.mode] = Object.assign({}, d[t.mode], { m: text }); });
    else {
      const all = state.data.bench || (state.data.bench = {});
      if (text) all[key()] = text; else delete all[key()];
      app.save();
    }
  }
  const unitOf = { v: 'V', o: 'Ω', d: 'V', b: 'Ω', c: 'F' };
  const readMine = (text) => (t.mode === 'c' ? (/^ol$/i.test(text.trim()) ? Infinity : B.amount('c', text)) : SondeBoard.readValue(text, t.mode === 'b' ? 'o' : t.mode));

  function instrument() {
    const w = wanted();
    const { want } = w;
    const range = t.range || B.rangeFor(t.mode, want);
    const dead = w.got.kind === 'nothing';
    const known = !dead && want.v !== null && want.v !== undefined && !want.alert;
    const read = dead ? G.idle(t.mode) : known ? B.screen(t.mode, want.v, range) : '';
    const [value, unit] = read === 'OL' ? ['OL', ''] : read ? read.split(' ') : [want.hi === Infinity && want.sure === 'calc' && !(want.lo > 0) ? 'OL' : '----', ''];
    const change = (props) => () => { Object.assign(t, props); app.refresh(); };
    const ranges = B.DIAL[t.mode].ranges;
    return h('div', { class: 'tester', role: 'group', 'aria-label': 'Multimètre' },
      h('div', { class: 'glass' },
        h('div', { class: 'flags' }, h('span', {}, { v: 'DC', o: '', d: 'DIODE', b: 'BIP', c: 'CAP' }[t.mode]), h('span', {}, t.range ? '' : 'AUTO'), t.mode !== 'b' && want.beep && h('span', {}, 'BIP'), h('span', { class: 'right' }, rangeText(t.mode, range))),
        h('div', { class: 'figure', role: 'status', 'aria-label': dead ? (w.both ? 'Rien à lire ici' : 'Pose les deux pointes') : 'Valeur attendue : ' + B.text(t.mode, want) }, digits(value), h('span', { class: 'unit' }, unit)),
        h('div', { class: 'sub' }, dead ? (w.both ? 'Rien à lire ici' : `Pose ${G.NAME[missing()]}`) : known ? '' : B.text(t.mode, want))),
      dial(turnTo),
      ranges.length > 1 && h('div', { class: 'ranges', role: 'group', 'aria-label': 'Calibre' }, h('button', { type: 'button', 'aria-pressed': String(!t.range), onclick: change({ range: 0 }) }, 'Auto'),
        ranges.map((r) => h('button', { type: 'button', 'aria-pressed': String(t.range === r), onclick: change({ range: r }) }, rangeText(t.mode, r)))),
      t.mode === 'b' && h('div', { class: 'ranges' }, h('button', { type: 'button', 'aria-pressed': String(loud()), title: 'Entendre le bip quand les pointes se touchent', onclick: () => { app.store.set('son', !loud()); heard = null; if (!loud()) hush(); app.refresh(); } }, loud() ? 'Son activé' : 'Son coupé')),
      h('div', { class: 'jacks' }, h('span', { class: 'jack com' }, 'COM'), h('span', { class: 'jack hot' }, 'VΩ')));
  }

  const ring = (tip) => `rond ${tip === 'red' ? 'rouge' : 'noir'}`;
  // Ce que vaut une broche sans rond : souvent rien, parfois une valeur que M9T ignore.
  const ELSE = 'Sans rond : rien à lire, ou une valeur que M9T ne connaît pas.';
  // ----------------------------------------------------------- le bip

  /* Un vrai multimètre sonne tant que ça touche. Pointe en main, M9T fait pareil ; pointe posée, il
   * s'arrête au bout d'un moment. Le son reste ouvert pendant tout le réglage : un casque sans fil
   * endormi avalerait le début du bip. */
  const REST = 0.7;
  let sound = null;
  let tone = null;
  let heard = null;
  const loud = () => app.store.get('son') !== false;
  function awaken() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return null;
    if (!sound) {
      sound = new Audio();
      const wake = sound.createConstantSource();
      const faint = sound.createGain();
      faint.gain.value = 0.0002; // inaudible, mais pas du silence
      wake.connect(faint);
      faint.connect(sound.destination);
      wake.start();
    }
    if (sound.state === 'suspended') sound.resume();
    return sound;
  }
  // seconds : durée du bip. Sans elle, il dure jusqu'à hush().
  function beep(seconds) {
    if (!loud() || !awaken()) return;
    hush();
    const at = sound.currentTime;
    const voice = sound.createOscillator();
    const volume = sound.createGain();
    voice.type = 'square';
    voice.frequency.value = 2300;
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(0.16, at + 0.006);
    voice.connect(volume);
    volume.connect(sound.destination);
    voice.start(at);
    tone = { voice, volume, until: Infinity };
    if (seconds) hush(seconds);
  }
  function hush(after = 0) {
    if (!tone) return;
    const end = sound.currentTime + after;
    if (tone.until <= end) return;
    tone.until = end;
    tone.volume.gain.cancelScheduledValues(Math.max(end, sound.currentTime + 0.007));
    tone.volume.gain.setValueAtTime(0.16, Math.max(end, sound.currentTime + 0.007));
    tone.volume.gain.linearRampToValueAtTime(0, end + 0.02);
    tone.voice.stop(end + 0.03);
  }
  const ringing = () => !!tone && tone.until > sound.currentTime;
  function mute() {
    heard = null;
    hush();
    if (sound && sound.state === 'running') sound.suspend();
  }
  function listen(w) {
    if (t.mode !== 'b') return mute();
    if (loud()) awaken();
    const { red, black } = tips();
    const touch = w.got.kind === 'value' && !hidden(red.pin) && !hidden(black.pin);
    const long = touch && (w.want.beep || w.want.core);
    const same = heard && red && black && heard.red === red.pin && heard.black === black.pin;
    if (!same) {
      if (long) beep(held ? 0 : REST);
      else if (touch && w.want.chirp) beep(w.want.chirp);
      else hush();
    } else if (long && !held && ringing()) hush(REST); // pointe lâchée sur le contact
    heard = long || (touch && w.want.chirp) ? { red: red.pin, black: black.pin } : null;
  }
  // Ce que doit faire le bip sur une carte saine.
  const beepText = (want) => (want.beep ? 'Ça doit biper' : want.core ? 'Ça bipe souvent ici, même sur une carte saine' : want.lo >= B.BEEP ? 'Ça ne doit pas biper' : 'Un bip bref est normal, un bip continu non');

  // La pointe à poser ensuite, quand il en manque une.
  function missing() {
    const { red, black } = tips();
    return red && !black ? 'black' : black && !red ? 'red' : G.line(t.mode);
  }
  function probes() {
    const two = tips();
    const own = G.ground(t.mode);
    const one = (which) => {
      const tip = two[which];
      const pin = tip && tip.pin;
      const held = t.hold === which;
      const say = held ? 'Clique sur la carte' : !pin ? (which === own ? 'Elle va à la masse : un ' : 'Elle va sur la ligne à mesurer : un ') + ring(which)
        : place(pin) + (tip.auto ? (isGround(pin) ? ', masse proposée' : ', autre bout proposé') : '');
      return h('div', { class: 'probe ' + which + (held ? ' held' : '') + (tip && tip.auto ? ' auto' : '') },
        h('i', {}), h('div', {}, h('b', {}, !pin ? 'À poser' : pin.miss ? 'Dans le vide' : pin.net.kind === 'nc' ? 'Non reliée' : isGround(pin) ? 'Masse' : pin.net.name), h('span', {}, say)),
        h('button', { type: 'button', class: 'mini', 'aria-pressed': String(held), onclick: () => { t.hold = held ? null : which; app.refresh(); } }, held ? 'En main' : 'Déplacer'));
    };
    const pin = t[G.line(t.mode)];
    const end = G.mate(pin);
    const now = two[own] && two[own].pin;
    const tip = own === 'red' ? 'Rouge' : 'Noire';
    const act = (text, run) => h('button', { type: 'button', class: 'mini', onclick: () => { run(); app.refresh(); } }, text);
    return h('div', { class: 'probes' }, one('red'), one('black'),
      h('div', { class: 'top-row' },
        end && now !== end && act(`${tip} à l’autre bout de ${pin.part.name}`, () => { t[own] = end; t.fixed = false; }),
        pin && now && !isGround(now) && act(`${tip} à la masse`, () => { t[own] = B.groundNear(made(), pin); t.fixed = false; }),
        two.red && two.black && act('Inverser', () => { Object.assign(t, { red: two.black.pin, black: two.red.pin, fixed: true }); })));
  }

  // Le même réglage, à faire sur le vrai multimètre.
  function recipe(w) {
    const { want } = w;
    const pos = { v: 'V⎓, tension continue', o: 'Ω, résistance', d: 'le symbole diode', b: 'le symbole du bip', c: 'le symbole condensateur' }[t.mode];
    const range = t.range || B.rangeFor(t.mode, want);
    const many = B.DIAL[t.mode].ranges.length > 1;
    return `Règle le tien sur ${pos}${many ? `, calibre ${rangeText(t.mode, range)} s’il n’est pas automatique` : ''}. Cordon noir sur COM, rouge sur VΩ.${t.mode === 'd' && w.grounded ? ' En diode, la rouge va à la masse et la noire sur la ligne : c’est ainsi que se relèvent les valeurs de référence.' : ''}`;
  }

  // Ta mesure, comparée à ce qui était attendu.
  function mine(w, opts = {}) {
    const verdict = h('p', { class: 'verdict', role: 'status' });
    const text = opts.value !== undefined ? opts.value : saved(w);
    const judge = (typed) => {
      const m = typed.trim() ? readMine(typed) : null;
      const v = typed.trim() && m === null ? { state: '', text: 'Valeur illisible' } : w.ref ? SondeBoard.judge({ m: typed, r: app.entryOf(w.net, t.mode).r }, t.mode, w.net.rule) : B.verdict(t.mode, m, w.want, w.net && w.net.rule);
      verdict.textContent = v.text || '';
      verdict.className = 'verdict ' + ({ ok: 'ok', bad: 'bad', warn: 'warn' }[v.state] || '');
    };
    const input = h('input', { value: text === 'skip' ? '' : text, placeholder: 'Ta mesure', autocomplete: 'off', spellcheck: false, 'aria-label': 'Ta mesure', oninput: (e) => { judge(e.target.value); if (!opts.enter) keep(w, e.target.value.trim()); }, onkeydown: (e) => { if (e.key === 'Enter' && opts.enter) opts.enter(e.target.value.trim()); } });
    judge(input.value);
    return [h('div', { class: 'mine' }, input, h('em', {}, unitOf[t.mode]), opts.enter && h('button', { type: 'button', class: 'primary', onclick: () => opts.enter(input.value.trim()) }, 'Noter')), verdict];
  }

  // ------------------------------------------------------- l'alimentation

  function supply() {
    const b = made();
    const at = b.input;
    const live = [...b.levels].filter(([r, L]) => r !== b.ground && b.groups.get(r).some((n) => n.kind === 'pwr') && L.hi !== null);
    const on = live.filter(([r]) => { const L = B.level(b, r, t.power); return L.hi > 0.1 && !L.idle; }).length;
    const where = at ? `${at.plug ? 'Le chargeur entre par ' + at.plug.name : 'Le courant entre par ' + at.net.name}${at.level && at.level.v ? ` : ${B.say.v(at.level.v)}` : ''}.` : 'L’arrivée du courant n’est pas identifiée sur cette carte.';
    const set = (power) => () => { t.power = power; if (power !== 'off' && t.mode !== 'v') setMode('v'); app.refresh(); };
    return h('div', { class: 'supply' + (t.power === 'off' ? '' : ' live') },
      h('div', { class: 'segment', role: 'group', 'aria-label': 'Alimentation de la carte' }, Object.entries(B.POWER).map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(t.power === k), onclick: set(k) }, label))),
      h('p', { class: 'quiet' }, t.power === 'off' ? 'Rien n’est branché. C’est l’état pour mesurer en ohms, en diode ou en capacité.' : `${where} ${app.plural(on, 'alimentation attendue', 'alimentations attendues')} sur ${live.length}, colorées selon leur tension.`),
      at && at.plug && t.power !== 'off' && h('div', { class: 'top-row' }, h('button', { type: 'button', class: 'mini', onclick: () => { app.show(at.plug.box, at.plug.side, 0.35); aim(at.net, 'v', t.power); } }, 'Mesurer à l’entrée')));
  }

  // Une pointe posée sur une soudure cachée par une puce : dire où la même ligne se touche.
  function buried() {
    const tip = ['red', 'black'].find((k) => t[k] && G.known(t[k]) && hidden(t[k]));
    if (!tip) return null;
    const at = t[tip];
    const free = G.instead(made(), at, hidden);
    const go = () => { t[tip] = free; if (!app.onSide(free)) app.show([[free.x, free.y]], free.side, 0.13); app.refresh(); };
    return h('p', { class: 'under' }, `Cette soudure est sous ${at.part.name} : `, free ? ['une pointe ne la touche pas. La même ligne se mesure sur ', app.link(place(free), go), '.'] : 'aucune pointe ne la touche, et la ligne n’a pas d’autre point sur la carte.');
  }

  // Ce que dit le multimètre, ou pourquoi il ne dit rien et où aller.
  function reading(w) {
    const { want, got } = w;
    const line = G.line(t.mode);
    const own = G.ground(t.mode);
    const act = (text, run) => h('button', { type: 'button', class: 'mini', onclick: () => { run(); app.refresh(); } }, text);
    const box = (...kids) => h('div', { class: 'reading ' + got.kind }, kids);
    if (!t.red && !t.black) {
      return box(h('p', { class: 'lead' }, `Pose ${G.NAME[line]} sur un ${ring(line)}.`),
        h('p', { class: 'quiet' }, `C’est la ligne à mesurer. ${own === 'black' ? 'La noire' : 'La rouge'} va à la masse, sur un ${ring(own)}.`), h('p', { class: 'quiet' }, few() || ELSE));
    }
    if (!w.both) {
      const tip = missing();
      const gone = [t.red, t.black].find((p) => p && !G.known(p));
      if (gone) return box(h('p', { class: 'lead' }, 'Il ne se passe rien ici.'), h('p', {}, G.reads(made(), { mode: t.mode, power: t.power, red: gone, black: gone }).why), h('p', { class: 'quiet' }, `Les ronds montrent où ça donne une valeur.`));
      // La pointe de mesure posée à la masse : c'est elle qu'il faut déplacer.
      if (tip !== line) return box(h('p', { class: 'lead' }, 'Rien à lire encore.'), h('p', { class: 'quiet' }, `${line === 'red' ? 'La rouge' : 'La noire'} est à la masse : pose-la sur un ${ring(line)}.`));
      return box(h('p', { class: 'lead' }, `Pose maintenant ${G.NAME[tip]} sur un ${ring(tip)}.`), h('p', { class: 'quiet' }, few() || `Chacun donne une valeur par rapport à la masse${later()}. ${ELSE}`), buried());
    }
    if (got.kind === 'alert') return box(h('p', { class: 'lead' }, 'Débranche d’abord la carte.'), h('p', { class: 'quiet' }, got.why), h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => { t.power = 'off'; app.refresh(); } }, 'Débrancher la carte')));
    if (got.kind === 'nothing') {
      const unplugged = t.mode === 'v' && t.power !== 'on' && G.known(tips().red.pin) && G.known(tips().black.pin) && !!w.net;
      return box(h('p', { class: 'lead' }, 'Il ne se passe rien ici.'), h('p', {}, got.why),
        unplugged ? h('div', { class: 'top-row' }, act('Allumer la carte', () => { t.power = 'on'; }), t.power === 'off' && act('Mesurer en ohms', () => setMode('o'))) : h('p', { class: 'quiet' }, 'Les ronds montrent où ça donne une valeur.'));
    }
    const about = G.about(made(), t.mode, w.at);
    return box(
      h('p', { class: 'lead' }, want.hi === null ? 'Valeur inconnue.' : t.mode === 'b' ? `${beepText(want)} : ${B.text('b', want)}.` : 'Tu dois lire ' + B.text(t.mode, want) + '.'),
      want.sure && h('p', { class: 'proof ' + want.sure }, PROOF[want.sure]),
      want.why !== 'Lue dans le nom de la ligne.' && h('p', { class: 'quiet' }, want.why),
      w.flipped && h('p', {}, 'Le signe moins vient des pointes inversées : la rouge est à la masse.'),
      buried(),
      about && h('p', {}, about),
      h('p', {}, recipe(w)), mine(w),
      shared(w.grounded && !w.flipped) && h('div', { class: 'top-row' }, h('button', { type: 'button', class: 'mini', onclick: () => { const { m } = app.entryOf(w.net, t.mode); if (!m) return app.notice('Tape d’abord ta mesure.'); app.edit('nets', w.net.name, (d) => { d[t.mode] = Object.assign({}, d[t.mode], { r: m }); }); app.refresh(); } }, 'Carte saine : garder comme référence'),
        h('button', { type: 'button', class: 'mini', onclick: () => app.seeNet(w.net) }, 'Voir la ligne')));
  }

  // En volts, carte débranchée, les ronds montrent ce qui se lira une fois la carte allumée.
  const later = () => (t.mode === 'v' && t.power === 'off' ? ', une fois la carte allumée' : '');
  const few = () => (spots().lines.strong.length + spots().lines.weak.length ? '' : 'Aucun rond ici : dans ce réglage, M9T ne connaît aucune valeur sur cette face.');

  function meterView() {
    const w = wanted();
    listen(w);
    return [head('Multimètre'), supply(), instrument(), probes(), reading(w)];
  }
  const head = (title, ...more) => h('div', { class: 'panel-head' }, h('h2', {}, title), more, h('button', { type: 'button', class: 'mini', onclick: close }, 'Fermer'));

  // -------------------------------------------------------- le diagnostic

  // lead : { first, from } quand la panne vient de la machine simulée.
  function choose(k, text, lead) {
    const f = fault();
    // Une mesure déjà faite sur cette machine reste vraie, quelle que soit la panne suivie.
    if (f.key !== k) f.done = Object.fromEntries(Object.entries(f.done).filter((x) => x[1] !== 'skip'));
    Object.assign(f, { key: k, first: null, log: null, from: null }, lead);
    if (text !== undefined) f.text = text;
    state.sel = { part: null, pin: null, net: null };
    wide = true;
    pick = '';
    app.save();
    goNext();
  }
  function examine() {
    const f = fault();
    const e = D.examine(made(), f.key, f.done, f.first, f.from && !f.log ? 'Désigné par la piste retenue.' : undefined);
    for (const box of pick ? e.boxes : []) for (const { step, read } of box.rows) if (step.id === pick && read.state === 'todo') e.next = { box, step };
    return e;
  }

  // La face qui montre le plus de points d'un circuit : tous s'y placent quand c'est possible.
  function faceOf(box) {
    if (state.board.flat) return state.view.side;
    if (!box.face) {
      const sum = (s) => box.rows.filter((r) => r.step.net && 'O'.concat(s).includes(spotOf(r.step.net, s).pin.side)).length * 2 + suspectsOf(box).filter((p) => p.side === s).length;
      box.face = sum('T') >= sum('B') ? 'T' : 'B';
    }
    return box.face;
  }
  const suspectsOf = (box) => [...new Set([...box.circuit.plugs, ...box.circuit.chips])];
  const onFace = (x, side) => state.board.flat || x.side === 'O' || x.side === side;
  /* Les points à tester, numérotés dans l'ordre : une ligne ou un lot de prises. Le même numéro
   * est sur la carte et dans la liste. */
  function points(e) {
    const out = [];
    for (const box of e.boxes) {
      const own = new Map();
      for (const r of box.rows) {
        const id = r.step.net || r.step;
        if (!own.has(id)) {
          own.set(id, { n: out.length + 1, box, net: r.step.net, parts: r.step.parts || [], rows: [] });
          out.push(own.get(id));
        }
        own.get(id).rows.push(r);
      }
    }
    for (const p of out) {
      const reads = p.rows.map((r) => r.read);
      p.now = !!e.next && p.rows.some((r) => r.step.id === e.next.step.id);
      p.state = p.now ? 'now' : reads.some((r) => r.state === 'bad' || r.reads === 'dead') ? 'bad' : reads.some((r) => r.state === 'todo') ? 'todo' : reads.every((r) => r.state === 'skip') ? 'skip' : reads.some((r) => r.state === 'warn') ? 'warn' : 'ok';
    }
    return out;
  }
  const placesOf = (p, side) => (p.net ? [spotOf(p.net, side).pin] : p.parts.map((x) => ({ x: (x.extent[0] + x.extent[2]) / 2, y: (x.extent[1] + x.extent[3]) / 2, side: x.side, part: x })));
  const badge = (p) => h('i', { class: 'num ' + p.state }, String(p.n));

  // Montre une étape : pointes posées, et tout le circuit en vue, ou seulement l'endroit.
  function stepTo(e) {
    const { box, step } = e.next;
    let side = faceOf(box);
    if (step.net && !onFace(spotOf(step.net, side).pin, side)) ({ side } = spotOf(step.net, side).pin);
    if (step.parts && !step.parts.some((p) => onFace(p, side))) ({ side } = step.parts[0]);
    if (wide) {
      const mine = points(e).filter((p) => p.box === box).flatMap((p) => placesOf(p, faceOf(box))).filter((q) => onFace(q, side)).map((q) => [q.x, q.y]);
      app.show([...mine, ...suspectsOf(box).filter((p) => onFace(p, side)).flatMap((p) => p.box)], side, 0.82);
    } else if (step.parts) {
      const here = step.parts.filter((p) => onFace(p, side));
      app.show(here.flatMap((p) => p.box), side, here.length > 1 ? 0.8 : 0.4);
    }
    if (step.net) return aim(step.net, step.mode, step.power, !wide, faceOf(box));
    Object.assign(t, { red: null, black: null, hold: null, fixed: false, power: 'off' });
    return app.refresh();
  }
  const closer = () => h('button', { type: 'button', class: 'mini', onclick: () => { wide = !wide; stepTo(examine()); } }, wide ? 'Voir de près' : 'Vue d’ensemble');
  function goTo(p) {
    stopPlay();
    const row = p.rows.find((r) => r.read.state === 'todo');
    if (row) { pick = row.step.id; return stepTo(examine()); }
    if (p.net) return aim(p.net, p.rows[0].step.mode, p.rows[0].step.power, true, faceOf(p.box));
    return app.show(p.parts.flatMap((x) => x.box), p.parts[0].side, 0.6);
  }

  // Passe à la mesure suivante, ou montre la conclusion.
  function goNext() {
    const e = examine();
    if (e.next) return stepTo(e);
    // Conclusion : la ligne en cause et ses puces, vues ensemble.
    if (e.end.net) {
      const s = spotOf(e.end.net, state.view.side).pin;
      const chips = [...(e.end.chips || []), e.end.chip].filter((p) => p && (state.board.flat || p.side === s.side));
      app.show([[s.x, s.y], ...chips.flatMap((p) => p.box)], s.side, 0.6);
    } else if (e.end.parts) app.show(e.end.parts.filter((p) => onFace(p, e.end.parts[0].side)).flatMap((p) => p.box), e.end.parts[0].side, 0.6);
    app.refresh();
  }
  function answer(step, text) {
    if (!text) return;
    const f = fault();
    f.done[step.id] = text;
    pick = '';
    if (step.net && text !== 'skip' && step.power !== 'plug') app.edit('nets', step.net.name, (d) => { d[step.mode] = Object.assign({}, d[step.mode], { m: text }); });
    app.save();
    goNext();
  }
  // Ce que la carte a dit de cette piste, pour la machine simulée.
  function found(cause) {
    const f = state.board && state.data && state.data.fault;
    if (!f || !f.key || !D.SYMPTOMS[f.key] || !f.from || f.from.cause !== cause) return '';
    const e = examine();
    const rows = e.boxes.flatMap((b) => b.rows);
    const seen = rows.filter((r) => !['todo', 'skip'].includes(r.read.state)).length;
    if (!seen) return '';
    return e.end && !e.end.none ? endView(e).querySelector('h3').textContent : `${app.plural(seen, 'point vérifié', 'points vérifiés')} sur ${rows.length}, rien d’anormal pour l’instant`;
  }

  const can = () => D.possible(made());
  function startView() {
    const can = D.possible(made());
    const f = fault();
    const list = h('div', { class: 'choices' });
    const fill = (text) => {
      const hit = D.understand(text).filter((k) => can.includes(k));
      const order = [...hit, ...can.filter((k) => !hit.includes(k))];
      list.replaceChildren(...order.map((k) => h('button', { type: 'button', class: hit[0] === k ? 'best' : '', onclick: () => choose(k, box.value.trim()) }, D.SYMPTOMS[k].say)));
    };
    const box = h('textarea', { rows: 3, value: f.text || '', placeholder: 'Exemple : il entre en DFU, mais la restauration plante quand le système s’installe', oninput: (e) => { f.text = e.target.value; app.save(); fill(e.target.value); } });
    fill(box.value);
    return [head('Diagnostic'), h('label', { class: 'field' }, 'Décris la panne', box), h('h3', {}, 'Ou choisis-la'), list, logTools()];
  }

  function logTools() {
    const area = h('textarea', { rows: 3, placeholder: 'Colle ici le journal', spellcheck: false });
    const use = (text) => {
      const r = SondeJournal.read(text);
      const f = fault();
      if (!r.kind) return app.notice(r.say);
      const can = D.possible(made());
      const k = r.symptom === 'restore' && !can.includes('restore') ? can[0] : can.includes(r.symptom) ? r.symptom : can[0];
      if (f.key !== k) f.done = {};
      Object.assign(f, { key: k, log: r, first: r.first });
      app.save();
      goNext();
    };
    return h('details', { class: 'fold' }, h('summary', {}, 'Lire un journal'),
      h('p', { class: 'quiet' }, 'Le journal d’une restauration ou d’un plantage. M9T trouve l’étape où la carte s’arrête et mesure les bons circuits en premier.'),
      area,
      h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => use(area.value) }, 'Lire ce texte'), h('button', { type: 'button', onclick: () => app.pick('.txt,.log,.ips,.panic,.json', async (file) => use(await file.text())) }, 'Ouvrir un fichier')),
      h('h4', {}, 'Où le trouver'),
      h('ul', { class: 'plain dots' },
        h('li', {}, 'Restauration depuis un Mac : ouvre l’app Console avant de lancer Apple Configurator, filtre sur « restore », puis copie les messages.'),
        h('li', {}, 'Restauration depuis Linux : ', h('code', {}, 'idevicerestore --latest 2>&1 | tee journal.txt'), '. Cette commande essaie de garder les données ; avec ', h('code', {}, '--erase'), ', elle efface tout.'),
        h('li', {}, 'Plantage d’un Mac qui démarre encore : Console, Rapports de plantage, fichier « panic-full ».')));
  }

  function logView(log) {
    return h('div', { class: 'journal' }, h('h3', {}, 'Ce que dit le journal'), h('p', { class: 'lead' }, log.say), (log.more || []).map((x) => h('p', {}, x)),
      log.quote && h('p', { class: 'quiet code' }, log.quote),
      log.rows.some((r) => r.line) && h('details', {}, h('summary', {}, app.plural(log.rows.length, 'ligne utile', 'lignes utiles')), h('ol', { class: 'lines' }, log.rows.filter((r) => r.line).map((r) => h('li', { class: r.kind === 'bad' ? 'bad' : '', value: r.n }, r.line)))));
  }

  // Rejouer : les étapes de la mise en route, montrées une à une sur la carte.
  const stages = () => { const f = fault(); return D.replay(made(), f.key, f.log && f.log.stop); };
  function stopPlay() {
    clearInterval(timer);
    timer = 0;
    play = null;
  }
  function showStage(i, auto) {
    const list = stages();
    const end = list.findIndex((s) => s.state === 'stop');
    play = Math.max(0, Math.min(i, end < 0 ? list.length - 1 : end));
    if (!auto) { clearInterval(timer); timer = 0; }
    if (play === end) { clearInterval(timer); timer = 0; }
    const parts = list[play].circuits.flatMap((c) => D.circuit(made(), c).chips);
    const pts = parts.flatMap((p) => p.box);
    const here = parts.find((p) => p.side === state.view.side) || parts[0];
    if (pts.length) app.show((state.board.flat ? parts : parts.filter((p) => p.side === here.side || p.side === 'O')).flatMap((p) => p.box), here.side, 0.55);
    app.refresh();
  }
  function run() {
    showStage(0, true);
    clearInterval(timer);
    timer = setInterval(() => showStage(play + 1, true), 1600);
  }
  function replayView() {
    const list = stages();
    return h('div', { class: 'replay' }, h('h3', {}, 'Rejouer la panne'),
      h('ol', {}, list.map((s, i) => h('li', { class: s.state + (play === i ? ' now' : '') }, h('button', { type: 'button', class: 'link', disabled: s.state === 'never', onclick: () => showStage(i) }, s.text), play === i && h('span', { class: 'quiet' }, s.circuits.map((c) => D.CIRCUITS[c].name).join(', ') || 'Aucun circuit reconnu sur cette carte')))),
      h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: timer ? () => { clearInterval(timer); timer = 0; app.refresh(); } : run }, timer ? 'Pause' : 'Rejouer sur la carte'), play !== null && h('button', { type: 'button', onclick: () => { stopPlay(); goNext(); } }, 'Revenir aux mesures')));
  }

  const partLink = (p) => app.link(p.name, () => { app.show(p.box, p.side, 0.35); state.sel = { part: p, pin: null, net: null }; app.refresh(); });
  const parts = (list, max = 6) => list.slice(0, max).flatMap((p, i) => [i ? ', ' : '', partLink(p)]).concat(list.length > max ? ` et ${list.length - max} de plus` : []);

  function endView(e) {
    const { end, symptom } = e;
    const net = end.net && end.net.name;
    const L = end.net && made().levels.get(made().root(end.net));
    if (end.kind === 'plug') {
      return h('div', { class: 'result bad-box' }, h('h3', {}, 'Défaut sur une prise'), h('p', {}, parts(end.parts), '.'),
        h('p', {}, 'Nettoie-la à l’alcool isopropylique, redresse ses broches ou remplace-la, remets la nappe jusqu’au clic, puis essaie la machine.'),
        h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => { fault().done[end.box.rows[0].step.id] = 'ok'; app.save(); goNext(); } }, 'Toujours en panne, continuer')));
    }
    if (end.kind === 'cut') {
      const id = end.box.rows.find((r) => r.step.net === end.net && r.step.mode === 'd').step.id;
      return h('div', { class: 'result bad-box' }, h('h3', {}, 'Ligne peut-être coupée : ' + net),
        h('p', {}, 'OL : vérifie d’abord que la pointe touche bien, puis compare avec les autres lignes de la même prise. Certaines ne servent pas.'),
        h('p', {}, 'Si elle seule est à OL, cherche entre la prise et la puce : ', parts([...new Set(end.net.pins.map((p) => p.part).filter((p) => p && !p.absent))]), '.'),
        h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => { fault().done[id] = 'skip'; app.save(); goNext(); } }, 'Continuer quand même')));
    }
    if (end.kind === 'short') {
      const wire = end.net.kind !== 'pwr';
      return h('div', { class: 'result bad-box' }, h('h3', {}, end.sure ? 'Court-circuit sur ' + net : 'Court-circuit possible sur ' + net),
        !end.sure && h('p', {}, 'La valeur est basse, pas nulle. Refais la mesure après avoir déchargé la ligne, et compare à une carte saine si tu en as une.'),
        h('p', {}, 'Une pièce de cette ligne laisse passer le courant vers la masse.'),
        end.chips.length > 0 && h('p', {}, 'Puces sur la ligne : ', parts(end.chips), '.'),
        end.caps.length > 0 && h('p', {}, `${app.plural(end.caps.length, 'condensateur', 'condensateurs')} : `, parts(end.caps, 5), '.'),
        end.made.length > 0 && h('p', {}, 'Fabriquée par ', parts(end.made), '.'),
        wire && end.box.circuit.plugs.length > 0 && h('p', {}, 'Débranche la nappe et refais la mesure. Si la ligne remonte, la panne est au bout de la nappe ; sinon, elle est sur la carte.'),
        !wire && h('p', {}, `Pour trouver laquelle : carte débranchée, injecte ${L && L.v ? 'au plus ' + B.say.v(L.v) : 'une très basse tension'} sur la ligne, courant limité à 1 A au départ, et cherche ce qui chauffe avec une caméra thermique ou de l’alcool isopropylique.`),
        !wire && h('p', { class: 'quiet' }, 'Ne dépasse jamais la tension de la ligne : les puces saines qui y sont reliées seraient détruites.'),
        symptom.known && end.box.circuit.key === 'storage' && h('p', { class: 'quiet' }, symptom.known));
    }
    if (end.kind === 'dead') {
      const lost = end.trail.map((n) => n.name);
      return h('div', { class: 'result bad-box' }, h('h3', {}, (end.low ? 'Tension fausse sur ' : 'Pas de tension sur ') + net),
        lost.length > 1 && h('p', {}, `Remontée depuis ${lost[0]} : la première ligne absente est ${net}.`),
        end.input && end.chip ? h('p', {}, 'Son entrée ', h('b', {}, end.input.name), ' est bonne, et la ligne n’est pas en court-circuit. Soit ', partLink(end.chip), ' ne reçoit pas l’ordre de la fabriquer, soit elle est en panne ou mal soudée.')
          : end.chip ? h('p', {}, 'Elle vient de ', partLink(end.chip), '. Vérifie son entrée, puis la puce.') : h('p', {}, 'M9T ne trouve pas quelle puce la fabrique sur cette carte. Si c’est l’entrée du courant : essaie un autre chargeur, puis regarde le connecteur.'),
        end.orders && end.orders.length > 0 && h('p', {}, 'Signaux de commande à mesurer : ', end.orders.slice(0, 4).flatMap((n, i) => [i ? ', ' : '', app.link(n.name, () => { state.panel = 'meter'; aim(n, 'v', 'on'); })]), '.'),
        end.fused.length > 0 && h('p', {}, 'Sur le chemin : ', parts(end.fused), '. Vérifie leur continuité, carte débranchée.'),
        symptom.when && h('p', { class: 'quiet' }, `Cette ligne peut être à 0 V en dehors du bon moment : mesure-la ${symptom.when}.`));
    }
    return h('div', { class: 'result' }, h('h3', {}, end.none ? 'Pas de conclusion' : 'Rien d’anormal sur ces mesures'), h('p', {}, end.text), !end.none && symptom.known && h('p', { class: 'quiet' }, symptom.known));
  }

  // Le diagnostic en quelques phrases, pour la fiche.
  function summary() {
    const key = fault().key;
    if (!key || !D.SYMPTOMS[key]) return { symptom: fault().text || '', end: [] };
    const e = examine();
    const lines = e.end ? [...endView(e).querySelectorAll('h3, p')].map((x) => x.textContent) : ['Diagnostic en cours.'];
    return { symptom: D.SYMPTOMS[key].say, end: lines };
  }

  // Une prise ne se mesure pas : elle se regarde.
  function lookView(e) {
    const { step, box } = e.next;
    const all = box.circuit.key === 'plugs';
    const use = (p) => (all ? D.serves(made(), p) : '');
    return h('div', { class: 'step' },
      h('h3', {}, badge(points(e).find((p) => p.now)), box.circuit.name),
      h('p', { class: 'quiet' }, box.why),
      h('p', { class: 'lead' }, all ? 'Rebranche chaque nappe jusqu’au clic.' : step.parts.length > 1 ? 'Regarde ces prises, une par une.' : 'Regarde cette prise de près.'),
      h('ul', { class: 'plugs' }, step.parts.map((p) => h('li', {}, partLink(p), use(p) && h('span', { class: 'quiet' }, ' ' + use(p)), !onFace(p, state.view.side) && h('span', { class: 'quiet' }, ' (autre face)')))),
      h('p', {}, 'Courant coupé. Sur un portable, débranche d’abord la batterie. Cherche une broche tordue, brûlée ou verdie, une nappe pas à fond, un verrou ouvert.'),
      h('div', { class: 'top-row quick' }, h('button', { type: 'button', class: 'primary', onclick: () => answer(step, 'ok') }, 'Rien d’anormal'), h('button', { type: 'button', onclick: () => answer(step, 'bad') }, 'Défaut trouvé'),
        h('button', { type: 'button', class: 'mini', onclick: () => answer(step, 'skip') }, 'Passer'), closer()));
  }

  function stepView(e) {
    if (e.next.step.mode === 'look') return lookView(e);
    const { step, box } = e.next;
    const w = wanted();
    const b = tips().black;
    const at = t.red;
    const seen = G.known(at) && made().root(at.net) === made().root(step.net) && t.mode === step.mode && t.power === step.power;
    const when = step.mode !== 'v' ? 'Carte débranchée. Attends une minute que les condensateurs se vident.'
      : step.power === 'plug' ? 'Chargeur branché, sans allumer.' : e.symptom.when ? `Carte en marche, ${e.symptom.when}.` : 'Carte allumée, ou en train d’essayer de démarrer.';
    return h('div', { class: 'step' },
      h('h3', {}, badge(points(e).find((p) => p.now)), step.up ? `Remonte à l’entrée de ${step.chip.name}` : box.circuit.name),
      h('p', { class: 'quiet' }, step.up ? 'La ligne suivante manque : on vérifie ce qui l’alimente.' : box.why),
      h('p', { class: 'lead' }, step.mode === 'o' ? 'Cherche un court-circuit sur ' : step.mode === 'd' ? 'Mesure en diode ' : 'Mesure la tension de ', app.link(step.net.name, () => { wide = false; stepTo(e); }), '.'),
      h('p', {}, when),
      seen && h('p', {}, h('i', { class: 'tip-red' }), place(at), h('i', { class: 'tip-black' }), b && b.pin ? place(b.pin) : 'masse', at.side !== 'O' && !state.board.flat ? at.side === 'T' ? ' (dessus)' : ' (dessous)' : ''),
      seen ? [h('p', {}, recipe(w)), h('p', {}, h('b', {}, 'Sur une carte saine : '), B.text(t.mode, w.want) + '.', w.want.sure ? ` ${PROOF[w.want.sure]}.` : ''), mine(w, { value: '', enter: (text) => answer(step, text) })]
        : h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => stepTo(e) }, 'Poser les pointes')),
      h('div', { class: 'top-row quick' },
        step.mode === 'o' && h('button', { type: 'button', class: 'mini', onclick: () => answer(step, '0') }, 'Ça bipe : 0 Ω'),
        step.mode === 'v' && h('button', { type: 'button', class: 'mini', onclick: () => answer(step, '0') }, 'Rien : 0 V'),
        h('button', { type: 'button', class: 'mini', onclick: () => answer(step, 'skip') }, 'Passer'),
        h('button', { type: 'button', class: 'mini', onclick: () => { for (const r of box.rows) if (r.read.state === 'todo') fault().done[r.step.id] = 'skip'; pick = ''; app.save(); goNext(); } }, 'Passer ce circuit'), closer()));
  }

  // Une ligne par point : son numéro, sa résistance, puis sa tension.
  function cell({ step, read }) {
    const todo = read.state === 'todo';
    const text = todo ? { o: 'Ω', look: 'à voir' }[step.mode] || 'V' : step.mode === 'look' && read.state !== 'skip' ? (read.state === 'ok' ? 'bon' : 'défaut') : read.state === 'skip' ? 'passée' : read.m === Infinity ? 'OL' : read.m === null ? 'illisible' : B.say[step.mode](read.m);
    return h('button', { type: 'button', class: 'read ' + (todo ? 'todo' : { ok: 'ok', bad: 'bad', warn: 'warn' }[read.state] || ''), title: todo ? (step.net ? 'Mesurer maintenant' : 'Regarder maintenant') : (read.text ? read.text + '. ' : '') + 'Cliquer pour refaire', onclick: () => {
      if (!todo) { delete fault().done[step.id]; app.save(); }
      stopPlay();
      pick = step.id;
      stepTo(examine());
    } }, text);
  }
  function planView(e) {
    const all = points(e);
    return h('div', { class: 'plan' }, h('h3', {}, 'Circuits à vérifier'), e.boxes.map((b) => {
      const n = b.rows.filter((r) => r.read.state !== 'todo').length;
      const bad = b.rows.some((r) => ['short', 'dead', 'plug'].includes(r.read.reads));
      return h('details', { open: e.next ? e.next.box === b : e.end.box === b }, h('summary', {}, h('b', {}, b.circuit.name), h('span', { class: 'count' + (bad ? ' bad' : n && n === b.rows.length ? ' ok' : '') }, bad ? 'en écart' : n === b.rows.length && n ? 'vérifié' : `${n} sur ${b.rows.length}`)),
        b.circuit.chips.length > 0 && h('p', { class: 'quiet' }, 'Pièces : ', parts(b.circuit.chips)),
        h('table', { class: 'checks' }, all.filter((p) => p.box === b).map((p) => h('tr', { class: p.now ? 'now' : '' },
          h('td', {}, badge(p), p.net ? app.link(p.net.name, () => goTo(p)) : app.link(p.parts.length > 3 ? app.plural(p.parts.length, 'prise', 'prises') : p.parts.map((x) => x.name).join(', '), () => goTo(p))),
          p.net ? [(r) => r.step.mode !== 'v', (r) => r.step.mode === 'v'].map((is) => h('td', {}, p.rows.filter(is).map(cell))) : h('td', { colSpan: 2 }, p.rows.map(cell))))));
    }));
  }

  function faultView() {
    const f = fault();
    if (!f.key || !D.SYMPTOMS[f.key]) return startView();
    const e = examine();
    return [head('Diagnostic'), h('p', { class: 'lead' }, f.from ? 'Piste : ' + f.from.say : e.symptom.say), f.from && h('p', { class: 'quiet' }, `Vérifiée comme : ${e.symptom.say.toLowerCase()}.`),
      h('div', { class: 'top-row wrap' }, f.from && h('button', { type: 'button', class: 'mini', onclick: app.toMachine }, 'Revenir à la machine'), h('button', { type: 'button', class: 'mini', onclick: () => { stopPlay(); f.key = ''; app.save(); app.refresh(); } }, 'Changer de panne'), Object.keys(f.done).length > 0 && h('button', { type: 'button', class: 'mini', onclick: () => { f.done = {}; app.save(); goNext(); } }, 'Tout refaire')),
      f.log && logView(f.log),
      play === null ? (e.next ? stepView(e) : endView(e)) : null,
      planView(e), replayView(), !f.log && logTools()].filter(Boolean);
  }

  const view = () => (state.panel === 'meter' ? meterView() : faultView());

  // ------------------------------------------------------- sur la carte

  const COLORS = [[1, '#6fa8ff', 'moins de 1 V'], [2.1, '#55c79a', '1 à 2 V'], [4, '#f3d24f', '2 à 4 V'], [7, '#ff9d3c', '4 à 7 V'], [Infinity, '#ff5f4d', 'plus de 7 V']];
  let halo = null;
  // Les broches sous tension, regroupées par couleur. Refait seulement quand quelque chose change.
  function liveMap() {
    const b = made();
    const id = [t.power, state.view.side, state.board.flat].join();
    if (halo && halo.id === id && halo.bench === b) return halo;
    const paths = COLORS.map(() => [new Path2D(), new Path2D()]);
    const used = new Set();
    for (const [r, L0] of b.levels) {
      if (r === b.ground || L0.hi === null) continue;
      const nets = b.groups.get(r).filter((n) => n.kind === 'pwr');
      if (!nets.length) continue;
      const L = B.level(b, r, t.power);
      const v = L.v !== null ? L.v : (L.lo + L.hi) / 2;
      if (L.hi <= 0.1) continue;
      const i = COLORS.findIndex((c) => v < c[0]);
      used.add(i);
      for (const n of nets) for (const p of n.pins) {
        if (!app.onSide(p)) continue;
        const path = paths[i][L.idle ? 1 : 0];
        path.moveTo(p.x + p.r, p.y);
        path.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      }
    }
    halo = { id, bench: b, paths, used };
    return halo;
  }

  // Les ronds : où chaque pointe donne une valeur. Refaits quand le réglage ou une pointe change.
  let marks = null;
  function spots() {
    const b = made();
    const at = t[G.line(t.mode)];
    const id = [t.mode, t.power, state.view.side].join();
    if (marks && marks.id === id && marks.bench === b && marks.at === at) return marks;
    const from = { mode: t.mode, power: t.power, side: state.view.side, hidden };
    const same = marks && marks.id === id && marks.bench === b;
    const own = t[G.ground(t.mode)];
    marks = { id, bench: b, at, own, lines: same ? marks.lines : G.lines(b, from), grounds: G.grounds(b, { ...from, pin: at }) };
    return marks;
  }
  const guiding = () => state.panel === 'meter' && !!state.board;
  // Un rond se lit sur une carte noire comme sur du cuivre : liseré clair ou sombre autour de la couleur.
  function rings(ctx, px, pins, tip, thin) {
    if (!pins.length) return;
    ctx.beginPath();
    for (const p of pins) {
      const r = Math.max(G.size(p), 3 * px) + (thin ? 1.2 : 2.2) * px;
      ctx.moveTo(p.x + r, p.y);
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    const [edge, ink] = tip === 'red' ? ['rgb(0 0 0 / .6)', '#ff4a3d'] : ['rgb(255 255 255 / .92)', '#0c0d0e'];
    ctx.strokeStyle = edge;
    ctx.lineWidth = (thin ? 2 : 4.4) * px;
    if (!thin) ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.globalAlpha = thin ? 0.55 : 1;
    ctx.lineWidth = (thin ? 1 : 2.2) * px;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function drawSpots(ctx, px, seen) {
    const m = spots();
    const line = G.line(t.mode);
    const own = G.ground(t.mode);
    const near = (list) => list.filter((p) => seen(p) && G.size(p) >= 2.6 * px);
    const placed = t[own];
    // Pointe de masse posée ailleurs qu'à la masse : une seule place utile, l'autre bout.
    const pair = placed && G.known(placed) && !isGround(placed) ? [G.partner(made(), t.mode, placed)].filter(Boolean) : null;
    if (pair) rings(ctx, px, pair.filter(app.onSide), line);
    else {
      rings(ctx, px, near(m.lines.weak), line, true);
      const strong = near(m.lines.strong);
      rings(ctx, px, strong.length ? strong : m.lines.best.filter(seen), line);
    }
    const end = t[line] && G.partner(made(), t.mode, t[line]);
    const back = end && !isGround(end) ? [end] : [...new Set([...(end ? [end] : []), ...m.grounds.near.filter((p) => G.size(p) >= 1.6 * px), ...m.grounds.big])];
    rings(ctx, px, back.filter((p) => seen(p) && app.onSide(p)), own);
  }

  const lit = () => t.power !== 'off' && isOpen() && play === null;
  // Dans le repère de la carte, par-dessus les pièces.
  function drawBoard(ctx, px, seen) {
    if (!isOpen()) return;
    if (lit()) {
      const { paths } = liveMap();
      paths.forEach(([sure, idle], i) => {
        ctx.fillStyle = COLORS[i][1];
        ctx.globalAlpha = 0.88;
        ctx.fill(sure);
        ctx.globalAlpha = 0.3;
        ctx.fill(idle);
      });
      ctx.globalAlpha = 1;
    }
    if (guiding()) return drawSpots(ctx, px, seen);
    if (state.panel !== 'fault' || !fault().key) return;
    const f = fault();
    let circuits = [];
    let color = '#ffd54a';
    if (play !== null) {
      const s = stages()[play];
      ({ circuits } = s);
      if (s.state === 'stop') color = '#ff5545';
    } else {
      const e = examine();
      const b = e.next ? e.next.box : e.end.box;
      if (b) circuits = [b.circuit.key];
      if (b) drawSuspects(ctx, px, b);
      if (e.end && e.end.net) {
        color = '#ff5545';
        glow(ctx, [e.end.net], color, px);
      }
    }
    if (!f.key) return;
    for (const c of play === null ? [] : circuits) {
      const it = D.circuit(made(), c);
      glow(ctx, it.rails, color, px);
      ctx.beginPath();
      for (const p of it.chips) if (app.onSide(p)) { p.box.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.6 * px;
      ctx.stroke();
    }
  }
  // Les pièces de ce circuit, encadrées : la mémoire, ses puces, ses prises.
  function drawSuspects(ctx, px, box) {
    ctx.beginPath();
    for (const p of suspectsOf(box)) if (app.onSide(p)) { p.box.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); }
    ctx.strokeStyle = 'rgb(0 0 0 / .55)';
    ctx.lineWidth = 5 * px;
    ctx.stroke();
    ctx.strokeStyle = '#ffd54a';
    ctx.lineWidth = 2.6 * px;
    ctx.stroke();
  }
  const DISC = { now: ['#f4c20d', '#1b1b1a'], todo: ['#1b1b1a', '#ffffff'], ok: ['#3f8f5f', '#ffffff'], bad: ['#d8392c', '#ffffff'], warn: ['#a9791c', '#ffffff'], skip: ['#6b6b69', '#ffffff'] };
  let discs = { list: [], m: null };
  // Les numéros, à côté des points et jamais dessus, sans se chevaucher.
  function drawPoints(ctx, m) {
    discs = { list: [], m };
    if (state.panel !== 'fault' || play !== null || !D.SYMPTOMS[fault().key]) return;
    const e = examine();
    const box = e.next ? e.next.box : e.end.box;
    if (!box) return;
    const list = points(e).filter((p) => p.box === box).flatMap((p) => placesOf(p, faceOf(box)).filter(app.onSide).map((q) => ({ p, text: p.parts.length > 4 ? q.part.name : String(p.n), at: app.toScreen(m, q.x + (q.pad ? q.pad.dx : 0), q.y + (q.pad ? q.pad.dy : 0)) })));
    const R = 10.5;
    const near = (a, b, d) => Math.hypot(a[0] - b[0], a[1] - b[1]) < d;
    ctx.save();
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    list.sort((a, b) => b.p.now - a.p.now);
    for (const o of list) o.half = Math.max(R, ctx.measureText(o.text).width / 2 + 5);
    for (const one of list) {
      let best = null;
      for (const far of [24, 38, 54, 72]) {
        // En dessous d'abord : les pointes arrivent par le haut.
        for (const deg of [90, 55, 125, 20, 160, -20, 200, -60, 240]) {
          const c = [one.at[0] + Math.cos((deg * Math.PI) / 180) * far, one.at[1] + Math.sin((deg * Math.PI) / 180) * far];
          const bad = discs.list.filter((d) => Math.abs(d.at[0] - c[0]) < d.half + one.half + 3 && Math.abs(d.at[1] - c[1]) < R * 2 + 3).length * 3 + list.filter((o) => near(o.at, c, R + 6)).length;
          if (!best || bad < best.bad) best = { bad, c };
          if (!bad) break;
        }
        if (!best.bad) break;
      }
      const [fill, ink] = DISC[one.p.state];
      ctx.beginPath();
      ctx.moveTo(...one.at);
      ctx.lineTo(...best.c);
      ctx.strokeStyle = 'rgb(0 0 0 / .6)';
      ctx.lineWidth = 3.4;
      ctx.stroke();
      ctx.strokeStyle = one.p.now ? '#f4c20d' : '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(...one.at, 3, 0, Math.PI * 2);
      ctx.fillStyle = one.p.now ? '#f4c20d' : '#ffffff';
      ctx.fill();
      discs.list.push({ at: best.c, p: one.p, half: one.half, text: one.text, fill, ink });
    }
    for (const d of discs.list) {
      ctx.beginPath();
      ctx.roundRect(d.at[0] - d.half, d.at[1] - R, d.half * 2, R * 2, R);
      ctx.fillStyle = d.fill;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = d.ink;
      ctx.fillText(d.text, d.at[0], d.at[1] + 0.5);
    }
    ctx.restore();
  }
  function glow(ctx, nets, color, px) {
    const b = made();
    ctx.beginPath();
    for (const net of nets) for (const n of b.groups.get(b.root(net)) || [net]) for (const p of n.pins) {
      if (!app.onSide(p)) continue;
      const r = Math.max(p.r, 2.2 * px);
      ctx.moveTo(p.x + r, p.y);
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = color;
    ctx.fill();
  }

  // De loin, des pointes plus petites cachent moins la carte.
  const size = () => (state.panel === 'fault' && wide ? 0.62 : 1);
  // Dans le repère de l'écran : les deux pointes et leurs cordons.
  function drawProbes(ctx, m) {
    drawPoints(ctx, m);
    if (!isOpen() || play !== null) return;
    const { red, black } = tips();
    const list = [[black, '#26282a', '#5b5f62', -1], [red, '#c3271d', '#ef6a5c', 1]];
    for (const [tip, dark, lightc, way] of list) {
      const pin = tip && tip.pin;
      if (!pin || !app.onSide(pin)) continue;
      const mine = held && t[held.tip] === pin && way === (held.tip === 'red' ? 1 : -1);
      const [x, y] = mine ? app.toScreen(m, ...held.at) : app.toScreen(m, pin.x + (pin.pad ? pin.pad.dx : 0), pin.y + (pin.pad ? pin.pad.dy : 0));
      ctx.save();
      ctx.globalAlpha = tip.auto && state.panel === 'meter' ? 0.72 : 1; // proposée, pas encore posée
      ctx.translate(x, y);
      ctx.beginPath();
      ctx.arc(0, 0, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = way > 0 ? '#ff4a3d' : '#101112';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.scale(size(), size());
      ctx.rotate(way * LEAN.red);
      ctx.shadowColor = 'rgb(0 0 0 / .5)';
      ctx.shadowBlur = 7;
      ctx.shadowOffsetX = 4;
      ctx.shadowOffsetY = 6;
      const bar = (y0, y1, w, c0, c1, r) => {
        const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
        g.addColorStop(0, c0);
        g.addColorStop(0.35, c1);
        g.addColorStop(1, c0);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(-w / 2, y1, w, y0 - y1, r);
        ctx.fill();
      };
      // Pointe d'acier, garde, manche, cordon.
      ctx.beginPath();
      ctx.moveTo(0, -1);
      ctx.lineTo(-2, -9);
      ctx.lineTo(-2, -24);
      ctx.lineTo(2, -24);
      ctx.lineTo(2, -9);
      ctx.closePath();
      ctx.fillStyle = '#d9dddb';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -102);
      ctx.bezierCurveTo(0, -140, way * 34, -150, way * 40, -205);
      ctx.strokeStyle = dark;
      ctx.lineWidth = 4;
      ctx.stroke();
      bar(-24, -98, 10, dark, lightc, 4);
      bar(-34, -40, 15, dark, lightc, 3);
      bar(-96, -106, 6, dark, lightc, 2);
      ctx.restore();
    }
  }

  // La légende du bas, tant que la carte est sous tension. null : la légende ordinaire.
  function legend() {
    const mark = (tip, text) => h('span', { class: 'key' }, h('i', { class: 'ring ' + tip }), text);
    const line = G.line(t.mode);
    const own = G.ground(t.mode);
    const end = guiding() && t[line] && G.partner(made(), t.mode, t[line]);
    const guide = guiding() ? [mark(line, `${G.NAME[line]} ici : une valeur${later()}`), mark(own, `${G.NAME[own]} ici : ${end && !isGround(end) ? 'l’autre bout' : 'la masse'}`)] : [];
    if (state.panel === 'fault' && play === null && D.SYMPTOMS[fault().key]) guide.push(...told());
    if (!lit()) return guide.length ? guide : null;
    const { used } = liveMap();
    const dot = (c, faint) => h('i', { class: 'volt', style: `background:${c}${faint ? ';opacity:.35' : ''}` });
    return [...guide, h('span', { class: 'key' }, h('b', {}, B.POWER[t.power])), ...COLORS.map((c, i) => used.has(i) && h('span', { class: 'key' }, dot(c[1]), c[2])).filter(Boolean),
      t.power === 'plug' && h('span', { class: 'key' }, dot('#ffffff', true), 'pâle : n’arrive qu’au démarrage')].filter(Boolean);
  }
  // Ce que veulent dire les numéros et les cadres, et ce qui est de l'autre côté.
  function told() {
    const e = examine();
    const box = e.next ? e.next.box : e.end.box;
    if (!box) return [];
    const mine = points(e).filter((p) => p.box === box);
    const far = mine.filter((p) => !placesOf(p, faceOf(box)).some(app.onSide));
    const some = suspectsOf(box);
    const away = some.filter((p) => !app.onSide(p));
    const names = (list) => list.slice(0, 4).map((p) => p.name).join(', ') + (list.length > 4 ? '…' : '');
    return [mine.length > far.length && box.circuit.key !== 'plugs' && h('span', { class: 'key' }, h('i', { class: 'num todo' }, String(mine[0].n)), mine.length > 1 ? 'à tester, dans l’ordre' : 'à tester'),
      some.length > 0 && h('span', { class: 'key' }, h('i', { class: 'frame' }), box.circuit.name + ' : ' + names(some)),
      far.length + away.length > 0 && h('span', { class: 'key' }, 'Autre face : ' + [far.length ? 'point ' + far.map((p) => p.n).join(', ') : '', away.length ? names(away) : ''].filter(Boolean).join(' ; ')),
      far.length + away.length > 0 && h('button', { type: 'button', onclick: () => app.flip() }, 'Retourner')].filter(Boolean);
  }
  // Une ligne de plus dans la bulle : ce que donnerait la pointe, posée ici.
  function tip(pin) {
    if (!isOpen()) return '';
    if (!guiding()) {
      if (t.power === 'off' || pin.net.kind === 'nc') return '';
      const w = B.expect(made(), { mode: 'v', red: pin.net, black: groundNet(), power: t.power });
      return w.hi === null ? 'Tension inconnue' : 'Tension : ' + B.text('v', w);
    }
    const which = tipFor(pin);
    const name = which === 'red' ? 'Rouge' : 'Noire';
    if (hidden(pin) && isGround(pin)) return 'Masse sous la puce : une pointe ne la touche pas';
    if (isGround(pin) && which === G.ground(t.mode)) return `Masse : ${G.NAME[which]} va ici`;
    const rest = t[G.other(which)];
    const far = rest && (which === G.line(t.mode) ? isGround(rest) || t.fixed : true) ? rest : G.partner(made(), t.mode, pin);
    if (!far) return pin.net.kind === 'nc' ? `${name} ici : rien, broche non reliée` : '';
    const got = G.reads(made(), { mode: t.mode, power: t.power, [which]: pin, [G.other(which)]: far });
    return `${name} ici : ` + (got.kind === 'nothing' ? 'rien' + (pin.net.kind === 'nc' ? ', broche non reliée' : t.mode === 'v' && t.power === 'off' ? ', carte débranchée' : '') : got.kind === 'alert' ? 'débranche d’abord la carte' : got.want.hi === null ? 'valeur inconnue' : B.text(t.mode, got.want)) + (hidden(pin) ? ', mais la soudure est sous la puce' : '');
  }

  return { t, tips, spots, onPart, grab, slide, drop, ringing, open, close, view, click, reset, isOpen, busy, legend, tip, drawBoard, drawProbes, put, aim, choose, can, found, points, discs: () => discs.list, wide: () => wide, summary, answer, examine, study: made, stopPlay, run, showStage, playing: () => play };
};
