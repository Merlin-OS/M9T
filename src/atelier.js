/* L'atelier : multimètre, alimentation et diagnostic, à droite de la carte.
 * Les calculs sont dans bench.js, doctor.js et journal.js. Ici, seulement l'écran. */
const SondeAtelier = (app) => {
  const { state, h, $ } = app;
  const B = SondeBench;
  const D = SondeDoctor;
  const t = { mode: 'v', range: 0, power: 'off', red: null, black: null, hold: 'red' };
  let bench = null;
  let play = null; // étape montrée pendant « Rejouer la panne »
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
    if (!all) return;
    t.red = t.black = null;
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
    state.panel = kind;
    if (kind === 'meter' && !t.red && state.sel.net && state.sel.net.kind !== 'gnd') put(state.sel.pin || B.spot(made(), state.sel.net, state.view.side).pin, true);
    app.refresh();
  }
  function close() {
    stopPlay();
    state.panel = '';
    app.refresh();
  }

  // ------------------------------------------------------------- pointes

  // La pointe noire suit la rouge : à la masse la plus proche, tant qu'elle n'est pas posée à la main.
  const black = () => t.black || (t.red ? { pin: B.groundNear(made(), t.red), auto: true } : null);
  const blackNet = () => { const b = black(); return b && b.pin ? (b.auto ? groundNet() : b.pin.net) : groundNet(); };
  function put(pin, quiet) {
    if (!pin) return;
    if (t.hold === 'black') {
      t.black = { pin, auto: false };
      t.hold = 'red';
    } else t.red = pin;
    if (!quiet) app.refresh();
  }
  function click(found, world) {
    if (!found) return;
    let { pin } = found;
    if (!pin && found.part) pin = found.part.pins.slice().sort((a, b) => Math.hypot(a.x - world[0], a.y - world[1]) - Math.hypot(b.x - world[0], b.y - world[1]))[0];
    put(pin);
  }
  // Pose les deux pointes au meilleur endroit d'une ligne et y amène la vue.
  function aim(net, mode = t.mode, power = t.power, move = true) {
    const s = B.spot(made(), net, state.view.side);
    Object.assign(t, { red: s.pin, black: s.mate ? { pin: s.mate, auto: false } : null, mode, power, range: 0, hold: 'red' });
    if (move) {
      const box = s.pin.part ? s.pin.part.box : [];
      app.show([[s.pin.x, s.pin.y], ...(s.mate ? [[s.mate.x, s.mate.y]] : []), ...box], s.pin.side, 0.13);
    }
    app.refresh();
  }
  const place = (pin) => (pin ? (pin.part ? `${pin.part.name}, broche ${pin.num || pin.order}` : 'point de test') : '');
  const mateOf = (pin) => (pin && pin.part && pin.part.pins.length === 2 ? pin.part.pins.find((p) => p !== pin) : null);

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
    const net = t.red && t.red.net;
    const other = blackNet();
    const want = B.expect(made(), { mode: t.mode, red: net, black: other, power: t.power });
    const grounded = other && made().root(other) === made().ground;
    const kept = net && grounded && 'dvo'.includes(t.mode) && !want.alert && (t.mode !== 'v' || t.power === 'on') ? app.entryOf(net, t.mode) : null;
    const r = kept && kept.r ? SondeBoard.readValue(kept.r, t.mode) : null;
    if (r !== null) return { want: { v: r, lo: r * 0.9, hi: r * 1.1, sure: 'ref', why: 'Référence notée pour cette ligne.' }, net, grounded, ref: true };
    return { want, net, grounded, ref: false };
  }
  const key = () => [t.mode, t.power, t.red && t.red.net.name, blackNet() && blackNet().name].join('|');
  // Tension et résistance à la masse vont avec les mesures de la ligne ; le reste, avec l'atelier.
  const shared = (g) => g && ('do'.includes(t.mode) || (t.mode === 'v' && t.power === 'on'));
  function saved(w) {
    if (!w.net) return '';
    return (shared(w.grounded) ? app.entryOf(w.net, t.mode).m : (state.data.bench || {})[key()]) || '';
  }
  function keep(w, text) {
    if (!w.net) return;
    if (shared(w.grounded)) app.edit('nets', w.net.name, (d) => { d[t.mode] = Object.assign({}, d[t.mode], { m: text }); });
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
    const known = want.v !== null && want.v !== undefined && !want.alert;
    const read = known ? B.screen(t.mode, want.v, range) : '';
    const [value, unit] = read === 'OL' ? ['OL', ''] : read ? read.split(' ') : [want.hi === Infinity && want.sure === 'calc' && !(want.lo > 0) ? 'OL' : '----', ''];
    const change = (props) => () => { Object.assign(t, props); app.refresh(); };
    const ranges = B.DIAL[t.mode].ranges;
    return h('div', { class: 'tester', role: 'group', 'aria-label': 'Multimètre' },
      h('div', { class: 'glass' },
        h('div', { class: 'flags' }, h('span', {}, { v: 'DC', o: '', d: 'DIODE', b: 'BIP', c: 'CAP' }[t.mode]), h('span', {}, t.range ? '' : 'AUTO'), want.beep && h('span', {}, 'BIP'), h('span', { class: 'right' }, rangeText(t.mode, range))),
        h('div', { class: 'figure', role: 'status', 'aria-label': 'Valeur attendue : ' + (t.red ? B.text(t.mode, want) : 'pose la pointe rouge') }, digits(value), h('span', { class: 'unit' }, unit)),
        h('div', { class: 'sub' }, !t.red ? 'Clique sur une broche' : known ? '' : B.text(t.mode, want))),
      dial((mode) => { Object.assign(t, { mode, range: 0 }); app.refresh(); }),
      ranges.length > 1 && h('div', { class: 'ranges', role: 'group', 'aria-label': 'Calibre' }, h('button', { type: 'button', 'aria-pressed': String(!t.range), onclick: change({ range: 0 }) }, 'Auto'),
        ranges.map((r) => h('button', { type: 'button', 'aria-pressed': String(t.range === r), onclick: change({ range: r }) }, rangeText(t.mode, r)))),
      h('div', { class: 'jacks' }, h('span', { class: 'jack com' }, 'COM'), h('span', { class: 'jack hot' }, 'VΩ')));
  }

  function probes() {
    const b = black();
    const one = (which, pin, net, auto) => h('div', { class: 'probe ' + which + (t.hold === which ? ' held' : '') },
      h('i', {}), h('div', {}, net ? h('b', {}, net.kind === 'gnd' ? 'Masse' : net.name) : h('b', {}, 'À poser'), h('span', {}, pin ? place(pin) + (auto ? ', la masse la plus proche' : '') : t.hold === which ? 'Clique sur la carte' : '')),
      h('button', { type: 'button', class: 'mini', 'aria-pressed': String(t.hold === which), onclick: () => { t.hold = which; app.refresh(); } }, t.hold === which ? 'En main' : 'Déplacer'));
    const mate = mateOf(t.red);
    return h('div', { class: 'probes' }, one('red', t.red, t.red && t.red.net), one('black', b && b.pin, b && b.pin ? b.pin.net : groundNet(), b && b.auto),
      h('div', { class: 'top-row' },
        mate && (!b || b.pin !== mate) && h('button', { type: 'button', class: 'mini', onclick: () => { t.black = { pin: mate, auto: false }; app.refresh(); } }, `Noire à l’autre bout de ${t.red.part.name}`),
        t.black && h('button', { type: 'button', class: 'mini', onclick: () => { t.black = null; app.refresh(); } }, 'Noire à la masse')));
  }

  // Le même réglage, à faire sur le vrai multimètre.
  function recipe(w) {
    const { want } = w;
    const pos = { v: 'V⎓, tension continue', o: 'Ω, résistance', d: 'le symbole diode', b: 'le symbole du bip', c: 'le symbole condensateur' }[t.mode];
    const range = t.range || B.rangeFor(t.mode, want);
    const many = B.DIAL[t.mode].ranges.length > 1;
    return `Règle le tien sur ${pos}${many ? `, calibre ${rangeText(t.mode, range)} s’il n’est pas automatique` : ''}. Cordon noir sur COM, rouge sur VΩ.`;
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
    const set = (power) => () => { t.power = power; if (power !== 'off' && t.mode !== 'v') { t.mode = 'v'; t.range = 0; } app.refresh(); };
    return h('div', { class: 'supply' + (t.power === 'off' ? '' : ' live') },
      h('div', { class: 'segment', role: 'group', 'aria-label': 'Alimentation de la carte' }, Object.entries(B.POWER).map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(t.power === k), onclick: set(k) }, label))),
      h('p', { class: 'quiet' }, t.power === 'off' ? 'Rien n’est branché. C’est l’état pour mesurer en ohms, en diode ou en capacité.' : `${where} ${app.plural(on, 'alimentation attendue', 'alimentations attendues')} sur ${live.length}, colorées selon leur tension.`),
      at && at.plug && t.power !== 'off' && h('div', { class: 'top-row' }, h('button', { type: 'button', class: 'mini', onclick: () => { app.show(at.plug.box, at.plug.side, 0.35); aim(at.net, 'v', t.power); } }, 'Mesurer à l’entrée')));
  }

  function meterView() {
    const w = wanted();
    const { want } = w;
    return [
      head('Multimètre'),
      supply(), instrument(), probes(),
      t.red && h('div', { class: 'reading' },
        h('p', { class: 'lead' }, want.alert ? 'Débranche d’abord la carte.' : want.hi === null ? 'Valeur inconnue.' : 'Tu dois lire ' + B.text(t.mode, want) + '.'),
        want.sure && h('p', { class: 'proof ' + want.sure }, PROOF[want.sure]),
        want.why !== 'Lue dans le nom de la ligne.' && h('p', { class: 'quiet' }, want.why),
        want.alert ? h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => { t.power = 'off'; app.refresh(); } }, 'Débrancher la carte')) : [h('p', {}, recipe(w)), mine(w)],
        shared(w.grounded) && !want.alert && h('div', { class: 'top-row' }, h('button', { type: 'button', class: 'mini', onclick: () => { const { m } = app.entryOf(w.net, t.mode); if (!m) return app.notice('Tape d’abord ta mesure.'); app.edit('nets', w.net.name, (d) => { d[t.mode] = Object.assign({}, d[t.mode], { r: m }); }); app.refresh(); } }, 'Carte saine : garder comme référence'),
          h('button', { type: 'button', class: 'mini', onclick: () => app.seeNet(w.net) }, 'Voir la ligne'))),
    ].filter(Boolean);
  }
  const head = (title, ...more) => h('div', { class: 'panel-head' }, h('h2', {}, title), more, h('button', { type: 'button', class: 'mini', onclick: close }, 'Fermer'));

  // -------------------------------------------------------- le diagnostic

  function choose(k, text) {
    const f = fault();
    if (f.key !== k) f.done = {};
    Object.assign(f, { key: k, first: null, log: null });
    if (text !== undefined) f.text = text;
    app.save();
    goNext();
  }
  const examine = () => { const f = fault(); return D.examine(made(), f.key, f.done, f.first); };
  // Pose les pointes sur la mesure suivante.
  function goNext() {
    const e = examine();
    if (e.next) return aim(e.next.step.net, e.next.step.mode, e.next.step.power);
    // Conclusion : la ligne en cause et ses puces, vues ensemble.
    if (e.end.net) {
      const s = B.spot(made(), e.end.net, state.view.side).pin;
      const chips = [...(e.end.chips || []), e.end.chip].filter((p) => p && (state.board.flat || p.side === s.side));
      app.show([[s.x, s.y], ...chips.flatMap((p) => p.box)], s.side, 0.6);
    }
    app.refresh();
  }
  function answer(step, text) {
    if (!text) return;
    const f = fault();
    f.done[step.id] = text;
    if (text !== 'skip' && step.power !== 'plug') app.edit('nets', step.net.name, (d) => { d[step.mode] = Object.assign({}, d[step.mode], { m: text }); });
    app.save();
    goNext();
  }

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
      h('p', { class: 'quiet' }, 'Le journal d’une restauration ou d’un plantage. Sonde trouve l’étape où la carte s’arrête et mesure les bons circuits en premier.'),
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
    if (end.kind === 'short') {
      return h('div', { class: 'result bad-box' }, h('h3', {}, end.sure ? 'Court-circuit sur ' + net : 'Court-circuit possible sur ' + net),
        !end.sure && h('p', {}, 'La valeur est basse, pas nulle. Refais la mesure après avoir déchargé la ligne, et compare à une carte saine si tu en as une.'),
        h('p', {}, 'Une pièce de cette ligne laisse passer le courant vers la masse.'),
        end.chips.length > 0 && h('p', {}, 'Puces sur la ligne : ', parts(end.chips), '.'),
        end.caps.length > 0 && h('p', {}, `${app.plural(end.caps.length, 'condensateur', 'condensateurs')} : `, parts(end.caps, 5), '.'),
        end.made.length > 0 && h('p', {}, 'Fabriquée par ', parts(end.made), '.'),
        h('p', {}, `Pour trouver laquelle : carte débranchée, injecte ${L && L.v ? 'au plus ' + B.say.v(L.v) : 'une très basse tension'} sur la ligne, courant limité à 1 A au départ, et cherche ce qui chauffe avec une caméra thermique ou de l’alcool isopropylique.`),
        h('p', { class: 'quiet' }, 'Ne dépasse jamais la tension de la ligne : les puces saines qui y sont reliées seraient détruites.'),
        symptom.known && end.box.circuit.key === 'storage' && h('p', { class: 'quiet' }, symptom.known));
    }
    if (end.kind === 'dead') {
      const lost = end.trail.map((n) => n.name);
      return h('div', { class: 'result bad-box' }, h('h3', {}, (end.low ? 'Tension fausse sur ' : 'Pas de tension sur ') + net),
        lost.length > 1 && h('p', {}, `Remontée depuis ${lost[0]} : la première ligne absente est ${net}.`),
        end.input && end.chip ? h('p', {}, 'Son entrée ', h('b', {}, end.input.name), ' est bonne, et la ligne n’est pas en court-circuit. Soit ', partLink(end.chip), ' ne reçoit pas l’ordre de la fabriquer, soit elle est en panne ou mal soudée.')
          : end.chip ? h('p', {}, 'Elle vient de ', partLink(end.chip), '. Vérifie son entrée, puis la puce.') : h('p', {}, 'Sonde ne trouve pas quelle puce la fabrique sur cette carte. Si c’est l’entrée du courant : essaie un autre chargeur, puis regarde le connecteur.'),
        end.orders && end.orders.length > 0 && h('p', {}, 'Signaux de commande à mesurer : ', end.orders.slice(0, 4).flatMap((n, i) => [i ? ', ' : '', app.link(n.name, () => { state.panel = 'meter'; aim(n, 'v', 'on'); })]), '.'),
        end.fused.length > 0 && h('p', {}, 'Sur le chemin : ', parts(end.fused), '. Vérifie leur continuité, carte débranchée.'),
        symptom.when && h('p', { class: 'quiet' }, `Cette ligne peut être à 0 V en dehors du bon moment : mesure-la ${symptom.when}.`));
    }
    return h('div', { class: 'result' }, h('h3', {}, end.none ? 'Pas de conclusion' : 'Rien d’anormal sur ces mesures'), h('p', {}, end.text), !end.none && symptom.known && h('p', { class: 'quiet' }, symptom.known));
  }

  function stepView(e) {
    const { step, box } = e.next;
    const w = wanted();
    const b = black();
    const at = t.red;
    const seen = at && made().root(at.net) === made().root(step.net) && t.mode === step.mode && t.power === step.power;
    const when = step.mode === 'o' ? 'Carte débranchée. Attends une minute que les condensateurs se vident.'
      : step.power === 'plug' ? 'Chargeur branché, sans allumer.' : e.symptom.when ? `Carte en marche, ${e.symptom.when}.` : 'Carte allumée, ou en train d’essayer de démarrer.';
    return h('div', { class: 'step' },
      h('h3', {}, step.up ? `Remonte à l’entrée de ${step.chip.name}` : box.circuit.name),
      h('p', { class: 'quiet' }, step.up ? 'La ligne suivante manque : on vérifie ce qui l’alimente.' : box.why),
      h('p', { class: 'lead' }, step.mode === 'o' ? 'Cherche un court-circuit sur ' : 'Mesure la tension de ', app.link(step.net.name, () => aim(step.net, step.mode, step.power)), '.'),
      h('p', {}, when),
      seen && h('p', {}, h('i', { class: 'tip-red' }), place(at), h('i', { class: 'tip-black' }), b && b.pin ? place(b.pin) : 'masse', at.side !== 'O' && !state.board.flat ? at.side === 'T' ? ' (dessus)' : ' (dessous)' : ''),
      seen ? [h('p', {}, recipe(w)), h('p', {}, h('b', {}, 'Sur une carte saine : '), B.text(t.mode, w.want) + '.', w.want.sure ? ` ${PROOF[w.want.sure]}.` : ''), mine(w, { value: '', enter: (text) => answer(step, text) })]
        : h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => aim(step.net, step.mode, step.power) }, 'Poser les pointes')),
      h('div', { class: 'top-row quick' },
        step.mode === 'o' && h('button', { type: 'button', class: 'mini', onclick: () => answer(step, '0') }, 'Ça bipe : 0 Ω'),
        step.mode === 'v' && h('button', { type: 'button', class: 'mini', onclick: () => answer(step, '0') }, 'Rien : 0 V'),
        h('button', { type: 'button', class: 'mini', onclick: () => answer(step, 'skip') }, 'Passer'),
        h('button', { type: 'button', class: 'mini', onclick: () => { for (const r of box.rows) if (r.read.state === 'todo') fault().done[r.step.id] = 'skip'; app.save(); goNext(); } }, 'Passer ce circuit')));
  }

  // Une ligne par alimentation : sa résistance, puis sa tension.
  function byRail(rows) {
    const rails = new Map();
    for (const r of rows) { if (!rails.has(r.step.net)) rails.set(r.step.net, []); rails.get(r.step.net).push(r); }
    return [...rails];
  }
  function cell({ step, read }) {
    const todo = read.state === 'todo';
    const text = todo ? (step.mode === 'o' ? 'Ω' : 'V') : read.state === 'skip' ? 'passée' : read.m === Infinity ? 'OL' : read.m === null ? 'illisible' : B.say[step.mode](read.m);
    return h('button', { type: 'button', class: 'read ' + (todo ? 'todo' : { ok: 'ok', bad: 'bad', warn: 'warn' }[read.state] || ''), title: todo ? 'Mesurer maintenant' : (read.text ? read.text + '. ' : '') + 'Cliquer pour refaire', onclick: () => {
      if (!todo) { delete fault().done[step.id]; app.save(); }
      stopPlay();
      aim(step.net, step.mode, step.power);
    } }, text);
  }
  function planView(e) {
    return h('div', { class: 'plan' }, h('h3', {}, 'Circuits à vérifier'), e.boxes.map((b) => {
      const n = b.rows.filter((r) => r.read.state !== 'todo').length;
      const bad = b.rows.some((r) => ['short', 'dead'].includes(r.read.reads));
      return h('details', { open: e.next ? e.next.box === b : e.end.box === b }, h('summary', {}, h('b', {}, b.circuit.name), h('span', { class: 'count' + (bad ? ' bad' : n && n === b.rows.length ? ' ok' : '') }, bad ? 'en écart' : n === b.rows.length && n ? 'vérifié' : `${n} sur ${b.rows.length}`)),
        b.circuit.chips.length > 0 && h('p', { class: 'quiet' }, 'Pièces : ', parts(b.circuit.chips)),
        h('table', { class: 'checks' }, byRail(b.rows).map(([net, reads]) => h('tr', { class: reads.some((r) => e.next && e.next.step.id === r.step.id) ? 'now' : '' },
          h('td', {}, app.link(net.name, () => aim(net, reads[0].step.mode, reads[0].step.power))),
          ['o', 'v'].map((mode) => h('td', {}, reads.filter((r) => r.step.mode === mode).map(cell)))))));
    }));
  }

  function faultView() {
    const f = fault();
    if (!f.key || !D.SYMPTOMS[f.key]) return startView();
    const e = examine();
    return [head('Diagnostic'), h('p', { class: 'lead' }, e.symptom.say),
      h('div', { class: 'top-row' }, h('button', { type: 'button', class: 'mini', onclick: () => { stopPlay(); f.key = ''; app.save(); app.refresh(); } }, 'Changer de panne'), Object.keys(f.done).length > 0 && h('button', { type: 'button', class: 'mini', onclick: () => { f.done = {}; app.save(); goNext(); } }, 'Tout refaire')),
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

  const lit = () => t.power !== 'off' && isOpen() && play === null;
  // Dans le repère de la carte, par-dessus les pièces.
  function drawBoard(ctx, px) {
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
      if (e.end && e.end.net) {
        color = '#ff5545';
        glow(ctx, [e.end.net], color, px);
      }
    }
    if (!f.key) return;
    for (const c of circuits) {
      const it = D.circuit(made(), c);
      if (play !== null) glow(ctx, it.rails, color, px);
      ctx.beginPath();
      for (const p of it.chips) if (app.onSide(p)) { p.box.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.6 * px;
      ctx.stroke();
    }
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

  // Dans le repère de l'écran : les deux pointes et leurs cordons.
  function drawProbes(ctx, m) {
    if (!isOpen() || play !== null) return;
    const b = black();
    const list = [[b && b.pin, '#26282a', '#5b5f62', -1], [t.red, '#c3271d', '#ef6a5c', 1]];
    for (const [pin, dark, lightc, way] of list) {
      if (!pin || !app.onSide(pin)) continue;
      const [x, y] = app.toScreen(m, pin.x + (pin.pad ? pin.pad.dx : 0), pin.y + (pin.pad ? pin.pad.dy : 0));
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      ctx.arc(0, 0, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = way > 0 ? '#ff4a3d' : '#101112';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.rotate(way * 0.62);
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
    if (!lit()) return null;
    const { used } = liveMap();
    const dot = (c, faint) => h('i', { class: 'volt', style: `background:${c}${faint ? ';opacity:.35' : ''}` });
    return [h('span', { class: 'key' }, h('b', {}, B.POWER[t.power])), ...COLORS.map((c, i) => used.has(i) && h('span', { class: 'key' }, dot(c[1]), c[2])).filter(Boolean),
      t.power === 'plug' && h('span', { class: 'key' }, dot('#ffffff', true), 'pâle : n’arrive qu’au démarrage')].filter(Boolean);
  }
  // Une ligne de plus dans la bulle, sous la souris.
  function tip(pin) {
    if (!isOpen() || t.power === 'off') return '';
    const w = B.expect(made(), { mode: 'v', red: pin.net, black: groundNet(), power: t.power });
    return pin.net.kind === 'nc' ? '' : w.hi === null ? 'Tension inconnue' : 'Tension : ' + B.text('v', w);
  }

  return { t, open, close, view, click, reset, isOpen, busy, legend, tip, drawBoard, drawProbes, put, aim, choose, answer, examine, study: made, stopPlay, run, showStage, playing: () => play };
};
