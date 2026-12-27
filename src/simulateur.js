/* La machine simulée, à l'écran : on choisit un Mac, on lui donne les signes de la panne, et M9T
 * propose l'essai suivant et classe les pistes. Les connaissances sont dans machine.js. */
function SondeSimulator(app) {
  'use strict';

  const M = SondeMachine;
  const { h, $, store } = app;
  const NS = 'http://www.w3.org/2000/svg';
  function s(tag, props, ...children) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
    }
    for (const c of children.flat(5)) if (c) el.append(c);
    return el;
  }

  const root = $('sim');
  const blank = () => ({ machine: null, see: {}, done: {} });
  let it = blank();
  const old = store.get('simulation');
  if (old && M.find(old.machine)) it = Object.assign({ machine: old.machine }, clean(old));
  let kind = it.machine ? M.find(it.machine).kind : 'MacBook Air';
  const unfolded = new Set();
  let asking = null; // un essai déjà fait, dont on demande le résultat
  let closing = false; // le formulaire « C'est réparé »

  // Ce qui est relu passe par le même tri que les cas : rien d'inconnu n'entre.
  function clean(from) {
    const c = M.readCase(Object.assign({}, from, { cause: 'stuck' }));
    return c ? { see: c.see, done: c.done } : { see: {}, done: {} };
  }
  const cases = () => (store.get('cas') || []).map(M.readCase).filter(Boolean);
  const machine = () => M.find(it.machine);

  function save() {
    store.set('simulation', it);
    render();
  }

  // ------------------------------------------------------------ le dessin

  /* Ce que montre l'écran, dans un cadre de 160 sur 100. Les mêmes images servent aux vignettes. */
  const line = { fill: 'none', stroke: '#e9e9e7', 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  const back = (fill) => s('rect', { width: 160, height: 100, fill });
  const apple = (y) => s('g', { fill: '#e9e9e7', transform: `translate(80 ${y})` }, s('path', { d: 'M0-9C-4-12-13-12-14-2C-15 8-7 15-4 15C-2 15-1 14 0 14C1 14 2 15 4 15C7 15 15 8 14-2C13-12 4-12 0-9Z' }), s('path', { d: 'M0-12C0-17 4-20 8-20C8-15 4-12 0-12Z' }));
  const ring = (inside, stroke) => s('g', Object.assign({}, line, { stroke: stroke || line.stroke }), s('circle', { cx: 80, cy: 50, r: 21 }), inside);
  const desk = () => [back('#4d6a86'), s('path', { d: 'M0 66C40 42 90 88 160 52V100H0Z', fill: '#2f4860' }), s('path', { d: 'M0 84C50 62 100 98 160 74V100H0Z', fill: '#22364a' }), s('rect', { width: 160, height: 5, fill: '#dfe3e6', opacity: 0.5 })];
  const PICTURES = {
    noir: () => [back('#0b0b0b')],
    sombre: () => [s('g', {}, desk()), s('rect', { width: 160, height: 100, fill: '#060606', opacity: 0.86 })],
    pomme: () => [back('#0b0b0b'), apple(50)],
    barre: () => [back('#0b0b0b'), apple(42), s('rect', { x: 50, y: 72, width: 60, height: 3, rx: 1.5, fill: '#4a4a49' }), s('rect', { x: 50, y: 72, width: 37, height: 3, rx: 1.5, fill: '#e9e9e7' })],
    dossier: () => [back('#0b0b0b'), s('path', { d: 'M52 34q0-4 4-4h16l6 6h26q4 0 4 4v28q0 4-4 4H56q-4 0-4-4Z', fill: '#b9bcbf' }), s('text', { x: 80, y: 64, 'text-anchor': 'middle', 'font-size': 24, 'font-weight': 600, fill: '#26282a' }, '?')],
    interdit: () => [back('#0b0b0b'), ring(s('path', { d: 'M65.5 35.5L94.5 64.5' }))],
    exclam: () => [back('#0b0b0b'), ring([s('path', { d: 'M80 39V53' }), s('circle', { cx: 80, cy: 61, r: 0.8 })])],
    globe: () => [back('#0b0b0b'), s('g', Object.assign({}, line, { 'stroke-width': 2 }), s('circle', { cx: 80, cy: 46, r: 21 }), s('ellipse', { cx: 80, cy: 46, rx: 9, ry: 21 }), s('path', { d: 'M59 46H101M62 35H98M62 57H98' })), s('path', { d: 'M80 60L94 84H66Z', fill: '#e7c23c', stroke: '#0b0b0b', 'stroke-width': 2 }), s('path', { d: 'M80 68V75M80 79V79.5', stroke: '#1c1c1c', 'stroke-width': 2.4, 'stroke-linecap': 'round' })],
    croix: () => [back('#0b0b0b'), ring(s('path', { d: 'M72 42L88 58M88 42L72 58' }))],
    vide: () => [back('#8f9fae')],
    cadenas: () => [back('#4b4d4f'), s('path', Object.assign({}, line, { d: 'M70 48V40a10 10 0 0 1 20 0V48' })), s('rect', { x: 63, y: 48, width: 34, height: 26, rx: 4, fill: '#e9e9e7' })],
    code: () => [back('#6b7378'), s('g', { fill: '#fff' }, [0, 1, 2, 3, 4, 5].map((i) => s('rect', { x: 34 + i * 16, y: 42, width: 12, height: 16, rx: 2 }))), s('rect', { x: 60, y: 68, width: 40, height: 3, rx: 1.5, fill: '#fff', opacity: 0.6 })],
    souris: () => [back('#d9dadb'), s('rect', { x: 67, y: 26, width: 26, height: 44, rx: 13, fill: '#fff', stroke: '#6a6c6e', 'stroke-width': 2 }), s('path', { d: 'M80 34V42', stroke: '#6a6c6e', 'stroke-width': 2.5, 'stroke-linecap': 'round' })],
    raye: () => [s('g', {}, desk()), s('g', {}, [[22, '#35e07c', 2], [27, '#f3f3f3', 1], [61, '#e03fb8', 3], [66, '#111', 6], [104, '#3fc6e0', 1.5], [131, '#f2e33b', 2], [135, '#111', 3]].map(([x, fill, w]) => s('rect', { x, width: w, height: 100, fill }))), s('rect', { y: 61, width: 160, height: 5, fill: '#111', opacity: 0.8 })],
    session: () => [...desk(), s('circle', { cx: 80, cy: 45, r: 11, fill: '#dfe3e6' }), s('circle', { cx: 80, cy: 42, r: 3.6, fill: '#7b858d' }), s('path', { d: 'M72.5 52a7.5 5.5 0 0 1 15 0Z', fill: '#7b858d' }), s('rect', { x: 60, y: 63, width: 40, height: 7, rx: 3.5, fill: '#fff', opacity: 0.75 })],
  };
  const picture = (key, box) => s('svg', Object.assign({ viewBox: '0 0 160 100', preserveAspectRatio: 'xMidYMid slice' }, box), key ? PICTURES[key]() : back('#3a3b3c'));

  function drawing(m) {
    const see = it.see;
    const on = see.mains !== 'non' && see.mains !== 'batterie';
    const plugs = see.plugs || [];
    const LED = { orange: '#f0902c', vert: '#48c060', clignote: '#f0902c', trois: '#f0902c' };
    const screen = (x, y, width, height) => s('g', { class: see.moves === 'boucle' && see.screen !== 'noir' ? 'loop' : null }, picture(see.screen, { x, y, width, height }));
    const metal = { fill: 'url(#sim-metal)', stroke: '#85878a', 'stroke-width': 1 };
    const cord = (d, end) => s('g', { class: 'cord', tabindex: 0, role: 'button', 'aria-pressed': String(on), 'aria-label': on ? 'Débrancher le courant' : 'Brancher le courant', 'data-k': 'cord', onclick: () => pull(on), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pull(on); } } },
      s('title', {}, on ? 'Débrancher le courant' : 'Brancher le courant'),
      s('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': 22 }),
      s('path', { d, fill: 'none', stroke: '#d9dadb', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-dasharray': on ? null : '2 9' }),
      s('path', { d, fill: 'none', stroke: '#8e9092', 'stroke-width': 1, 'stroke-dasharray': on ? null : '2 9' }), on && end);
    const wire = (d) => s('path', { d, fill: 'none', stroke: '#55575a', 'stroke-width': 3 });
    const extras = (x, y) => [
      plugs.includes('disque') && [s('rect', { x: x - 2, y: y + 5, width: 10, height: 8, fill: '#c9cbcd', stroke: '#707274' }), s('rect', { x: x + 8, y: y + 2, width: 34, height: 14, rx: 3, fill: '#2f5d8c', stroke: '#1d3a58' }), s('circle', { cx: x + 36, cy: y + 9, r: 1.6, fill: '#8fe3a4' })],
      plugs.includes('hub') && [wire(`M${x} ${y - 8}C${x + 20} ${y - 8} ${x + 14} ${y - 26} ${x + 32} ${y - 26}`), s('rect', { x: x + 32, y: y - 33, width: 46, height: 14, rx: 3, fill: '#a9abad', stroke: '#707274' }), [0, 1, 2].map((i) => s('rect', { x: x + 38 + i * 13, y: y - 28, width: 8, height: 3.5, fill: '#2c2d2e' }))],
    ];
    const board = (x, y) => plugs.includes('clavier') && s('g', {}, s('rect', { x, y, width: 118, height: 20, rx: 3, fill: '#e6e7e8', stroke: '#9b9da0' }), [0, 1, 2].map((r) => Array.from({ length: 13 }, (_, i) => s('rect', { x: x + 4 + i * 8.5, y: y + 3 + r * 5.2, width: 7, height: 4, rx: 0.8, fill: '#fafafa', stroke: '#b9bbbd', 'stroke-width': 0.5 }))), s('rect', { x: x + 128, y: y + 2, width: 13, height: 18, rx: 6.5, fill: '#f1f1f1', stroke: '#9b9da0' }));
    const second = (x, y) => plugs.includes('ecran') && s('g', {}, s('rect', { x, y, width: 86, height: 56, rx: 3, fill: '#222325', stroke: '#111' }), picture(it.done.ext === 'image' ? 'session' : 'noir', { x: x + 3, y: y + 3, width: 80, height: 50 }), s('path', { d: `M${x + 38} ${y + 56}h10v12h10v4h-30v-4h10Z`, fill: '#77797b' }));
    const defs = s('defs', {}, s('linearGradient', { id: 'sim-metal', x1: 0, y1: 0, x2: 0, y2: 1 }, s('stop', { offset: 0, 'stop-color': '#dcdddf' }), s('stop', { offset: 1, 'stop-color': '#b4b6b9' })), s('linearGradient', { id: 'sim-deck', x1: 0, y1: 0, x2: 0, y2: 1 }, s('stop', { offset: 0, 'stop-color': '#a9abae' }), s('stop', { offset: 1, 'stop-color': '#d6d7d9' })));
    let body;
    if (m.form === 'portable') {
      const notch = m.power === 'ms3';
      const keys = [];
      for (let r = 0; r < 5; r++) {
        const y = 224 + r * 6.6;
        const spread = 118 + (y - 216) * 0.62;
        for (let i = 0; i < 14; i++) {
          const w = (spread * 2) / 14;
          keys.push(s('rect', { x: 270 - spread + i * w + 0.8, y, width: w - 1.6, height: 5, rx: 0.9, fill: '#1d1e20' }));
        }
      }
      const led = LED[see.led];
      body = [
        s('rect', { x: 118, y: 12, width: 304, height: 204, rx: 10, fill: '#141516', stroke: '#8a8c8f', 'stroke-width': 2 }),
        screen(126, 20, 288, 184),
        notch && s('path', { d: 'M250 20h40v6q0 3-3 3h-34q-3 0-3-3Z', fill: '#141516' }),
        s('path', { d: 'M122 216H418L456 278H84Z', fill: 'url(#sim-deck)', stroke: '#85878a' }),
        s('path', { d: 'M148 221H392L412 259H128Z', fill: '#303234' }), keys,
        s('path', { d: 'M226 262H314L320 275.5H220Z', fill: '#c5c7c9', stroke: '#96989b' }),
        s('path', { d: 'M84 278H456V283Q456 288 448 288H92Q84 288 84 283Z', fill: '#c4c6c8', stroke: '#85878a' }),
        cord('M104 246C70 244 62 262 6 262', s('g', {}, s('rect', { x: 88, y: 240, width: 20, height: 12, rx: 3, fill: '#e8e9ea', stroke: '#8e9092' }), led && s('circle', { class: see.led === 'clignote' || see.led === 'trois' ? 'blink' : null, cx: 94, cy: 246, r: 2.8, fill: led }))),
        extras(438, 246), second(446, 40), board(198, 300),
      ];
    } else if (m.form === 'imac') {
      const slim = m.family === 'apple';
      body = [
        slim ? s('path', { d: 'M236 246H304L310 290H230Z', fill: 'url(#sim-metal)', stroke: '#85878a' }) : s('path', { d: 'M232 246H308Q310 274 326 288H214Q230 274 232 246Z', fill: 'url(#sim-metal)', stroke: '#85878a' }),
        s('rect', { x: 206, y: 288, width: 128, height: 5, rx: 2, fill: '#b4b6b9', stroke: '#85878a' }),
        s('rect', Object.assign({ x: 102, y: 8, width: 336, height: 240, rx: slim ? 7 : 9 }, metal)),
        s('rect', { x: 102.5, y: 8.5, width: 335, height: 206, rx: 7, fill: slim ? '#eceded' : '#141516' }),
        screen(112, 17, 316, 190),
        cord('M330 270C372 262 392 288 534 286', s('circle', { cx: 330, cy: 270, r: 5, fill: '#e8e9ea', stroke: '#8e9092' })),
        extras(440, 224), second(450, 40), board(48, 300),
      ];
    } else {
      const tall = m.kind === 'Mac Pro' ? 104 : m.kind === 'Mac Studio' ? 46 : 26;
      const wide = m.kind === 'Mac Pro' ? 62 : m.year >= 2024 && m.kind === 'Mac mini' ? 72 : 104;
      const lamp = { blanc: '#fff', pulse: '#fff', ambre: '#f0902c' }[see.lamp];
      const y = 288 - tall;
      body = [
        s('path', { d: 'M194 214H238V262H262V270H170V262H194Z', fill: 'url(#sim-metal)', stroke: '#85878a' }),
        s('rect', { x: 66, y: 12, width: 300, height: 204, rx: 6, fill: '#1c1d1f', stroke: '#0f0f10' }),
        screen(74, 20, 284, 186),
        s('path', { d: `M300 216C300 262 352 ${y + 12} 394 ${y + 12}`, fill: 'none', stroke: '#55575a', 'stroke-width': 3 }),
        s('rect', Object.assign({ x: 390, y, width: wide, height: tall, rx: m.kind === 'Mac Pro' ? 4 : 9 }, metal)),
        m.kind === 'Mac Pro' ? Array.from({ length: 24 }, (_, i) => s('circle', { cx: 400 + (i % 4) * 14, cy: y + 12 + Math.floor(i / 4) * 15, r: 5, fill: '#7b7d80' })) : [0, 1].map((i) => s('rect', { x: 402 + i * 12, y: 288 - 15, width: 3, height: 8, rx: 1.5, fill: '#3a3b3c' })),
        m.kind !== 'Mac Pro' && s('circle', { class: see.lamp === 'pulse' ? 'blink' : null, cx: 390 + wide - 11, cy: 277, r: 2.2, fill: lamp || '#6d6f72' }),
        cord(`M${390 + wide} ${280}C${430 + wide} 280 ${420 + wide} 292 536 292`),
        extras(390 + wide, 240), second(452, 30), board(92, 292),
      ];
    }
    return s('svg', { class: 'sim-mac', viewBox: '0 0 540 324', role: 'group', 'aria-label': `${m.kind} ${m.name}, ${see.screen ? 'écran : ' + M.ASKS.screen.one[see.screen][0] : 'écran à choisir'}` }, defs, body);
  }
  const pull = (on) => { it.see.mains = on ? 'non' : 'oui'; save(); };

  // ---------------------------------------------------------- les réponses

  const pressed = (ask, k) => (M.ASKS[ask].one ? it.see[ask] === k : (it.see[ask] || []).includes(k));
  function toggle(ask, k) {
    if (M.ASKS[ask].one) {
      if (it.see[ask] === k) delete it.see[ask]; else it.see[ask] = k;
    } else {
      const list = it.see[ask] || [];
      it.see[ask] = list.includes(k) ? list.filter((x) => x !== k) : [...list, k];
      if (!it.see[ask].length) delete it.see[ask];
    }
    save();
  }
  // Un rapport collé : M9T en tire les signes, que l'on peut encore retirer un par un.
  let log = null;
  function readLog(text) {
    const m = machine();
    const got = SondeJournal.read(text);
    log = { say: got.say, more: got.more || [], quote: got.quote || '' };
    const known = M.optionsOf(m, 'log').map(([k]) => k);
    const tags = (got.tags || []).filter((t) => known.includes(t));
    if (tags.length) it.see.log = tags; else delete it.see.log;
    save();
  }
  function logView(m, ask) {
    const on = it.see.log || [];
    const text = h('textarea', { rows: 3, 'data-k': 'log-text', spellcheck: false, 'aria-label': 'Texte du rapport' });
    return h('details', { class: 'fold', open: on.length > 0 || unfolded.has('log'), ontoggle: (e) => { if (e.target.open) unfolded.add('log'); else unfolded.delete('log'); } },
      h('summary', { 'data-k': 'log' }, M.ASKS[ask].ask),
      log && h('div', { class: 'journal' }, h('p', { class: 'lead' }, log.say), log.more.map((x) => h('p', {}, x)), log.quote && h('p', { class: 'quiet code' }, log.quote)),
      on.length > 0 && h('div', { class: 'sim-chips' }, M.optionsOf(m, ask).filter(([k]) => on.includes(k)).map(([k, rule]) => h('button', { type: 'button', 'aria-pressed': 'true', title: 'Cliquer pour le retirer', 'data-k': 'log:' + k, onclick: () => toggle(ask, k) }, rule[0]))),
      h('p', { class: 'quiet' }, 'Sur le Mac : dans le Finder, Aller, Aller au dossier, /Library/Logs/DiagnosticReports, puis ouvre le dernier fichier .panic et colle son texte. Un journal de restauration marche aussi. Rien n’est envoyé.'),
      text, h('div', { class: 'top-row' }, h('button', { type: 'button', 'data-k': 'log-read', onclick: () => (text.value.trim() ? readLog(text.value) : text.focus()) }, 'Lire ce rapport')));
  }
  function askView(m, ask) {
    if (ask === 'log') return logView(m, ask);
    const options = M.optionsOf(m, ask);
    const tip = M.ASKS[ask].one && it.see[ask] && M.ASKS[ask].one[it.see[ask]][2];
    return h('fieldset', { class: 'sim-ask' }, h('legend', {}, M.ASKS[ask].ask),
      h('div', { class: ask === 'screen' ? 'sim-screens' : 'sim-chips' }, options.map(([k, rule]) => h('button', { type: 'button', 'aria-pressed': String(pressed(ask, k)), 'data-k': ask + ':' + k, title: rule[2] || null, onclick: () => toggle(ask, k) },
        ask === 'screen' && picture(k, { 'aria-hidden': 'true' }), ask === 'screen' ? h('span', {}, rule[0]) : rule[0]))),
      tip && h('p', { class: 'quiet' }, tip));
  }

  function pick(m) {
    if (!m || m.id === it.machine) return;
    // Un autre modèle : les signes communs restent, les essais aussi.
    it.machine = m.id;
    kind = m.kind;
    for (const ask of Object.keys(it.see)) if (!M.asksOf(m).includes(ask)) delete it.see[ask];
    save();
  }
  // Une famille s'ouvre sur le modèle dont la carte est rangée, sinon sur le plus récent.
  const first = (k) => app.macs().map(M.find).find((x) => x && x.kind === k) || M.MACHINES.find((x) => x.kind === k);
  function chooser(m) {
    const list = M.MACHINES.filter((x) => x.kind === kind);
    const ready = app.macs();
    return h('div', { class: 'sim-pick' },
      h('div', { class: 'segment', role: 'group', 'aria-label': 'Famille' }, Object.keys(M.LIST).map((k) => h('button', { type: 'button', 'aria-pressed': String(kind === k), 'data-k': 'kind:' + k, onclick: () => { if (kind === k) return; kind = k; pick(first(k)); } }, k))),
      h('select', { 'aria-label': 'Modèle', 'data-k': 'model', onchange: (e) => pick(M.find(e.target.value)) }, list.map((x) => h('option', { value: x.id, selected: x.id === m.id }, x.name + (x.years ? ', ' + x.years : '') + (ready.includes(x.id) ? ' (carte rangée)' : '')))));
  }
  // Un autre modèle confirmé depuis la carte : les réponses restent, la piste est relue pour ce Mac.
  function turnTo(id, cause) {
    pick(M.find(id));
    const m = machine();
    return M.causesOf(m).includes(cause) ? { machine: m, place: M.placeOf(cause, it), from: { cause, say: M.nameOf(cause, m) } } : null;
  }

  // --------------------------------------------------------- les conclusions

  function answer(key, k) {
    it.done[key] = k;
    asking = null;
    save();
  }
  function tryView(m, key, title) {
    const t = M.TRIES[key];
    const how = t.how && t.how(m);
    const outs = Object.entries(t.out);
    return h('div', { class: 'step' }, h('h3', {}, title), h('p', { class: 'sim-do' }, M.sayOf(key, m)),
      how && h('p', {}, how),
      t.erases && h('p', { class: 'warn' }, 'Toutes les données du Mac seront effacées.'),
      h('p', { class: 'quiet' }, 'Résultat :'),
      h('div', { class: 'choices' + (outs.length > 6 ? ' two' : '') }, outs.map(([k, rule]) => h('button', { type: 'button', 'data-k': 'out:' + key + ':' + k, onclick: () => answer(key, k) }, rule[0]))));
  }

  const why = (label, list) => list.length > 0 && h('p', {}, h('span', { class: 'quiet' }, label + ' '), list.slice(0, 4).join(' ; ') + '.');
  function causeView(m, c, open) {
    const cause = M.CAUSES[c.key];
    const signs = M.signs(m, c.key);
    const box = h('details', { open: open || unfolded.has(c.key), ontoggle: (e) => { if (e.target.open) unfolded.add(c.key); else unfolded.delete(c.key); } },
      h('summary', { 'data-k': 'cause:' + c.key }, h('span', {}, M.nameOf(c.key, m)), h('span', { class: 'count' }, c.level)),
      h('div', { class: 'sim-why' }, why('Pour :', c.pro), why('Contre :', c.con),
        c.cases.map((x) => h('p', { class: 'ok' }, `Déjà réparé par toi${x.date ? ' le ' + new Date(x.date).toLocaleDateString('fr-FR') : ''} : ${M.find(x.machine).kind} ${M.find(x.machine).name}${x.note ? '. ' + x.note : ''}`)),
        c.known.map((x) => h('p', {}, x.say, ' ', h('span', { class: 'quiet' }, x.from + '.'))),
        !c.pro.length && !c.con.length && signs.length > 0 && why('Signes habituels :', signs),
        h('p', {}, h('span', { class: 'quiet' }, 'Que faire : '), cause.fix),
        boardButton(m, c.key)));
    return box;
  }
  const boardButton = (m, key, main) => M.CAUSES[key].fault && h('p', {}, h('button', { type: 'button', 'data-k': 'board:' + key, class: main ? 'primary' : '', onclick: () => app.toBoard(m, M.placeOf(key, it), { cause: key, say: M.nameOf(key, m) }) }, 'Montrer sur la carte'));

  function endView(m, e) {
    const c = e.solved ? e.causes.find((x) => x.key === e.solved) || e.causes[0] : e.causes[0];
    const cause = M.CAUSES[c.key];
    return h('div', { class: 'result' }, h('h3', {}, e.solved ? 'Panne trouvée' : 'Piste retenue'), h('p', { class: 'sim-do' }, M.nameOf(c.key, m)),
      h('p', {}, cause.fix), !e.solved && cause.kind === 'carte' && h('p', { class: 'quiet' }, 'Aucun essai de plus ne le dira de l’extérieur : la suite se mesure sur la carte.'),
      app.found(c.key) && h('p', {}, h('b', {}, 'Sur la carte : '), app.found(c.key) + '.'),
      h('div', { class: 'top-row' }, !e.solved && boardButton(m, c.key, true), !closing && h('button', { type: 'button', class: !e.solved && cause.fault ? '' : 'primary', 'data-k': 'close', onclick: () => { closing = c.key; render(); } }, 'C’est réparé')));
  }

  function closeView(m, e) {
    const cause = h('select', { 'aria-label': 'La panne', 'data-k': 'cas-cause' }, e.causes.map((c) => h('option', { value: c.key, selected: c.key === closing }, M.nameOf(c.key, m))));
    const note = h('textarea', { rows: 2, 'data-k': 'cas-note', placeholder: 'Pièce changée, valeur mesurée, astuce…' });
    return h('div', { class: 'result' }, h('h3', {}, 'Garder cette réparation'), h('p', { class: 'quiet' }, 'M9T s’en servira la prochaine fois que les mêmes signes se présentent. Cela reste sur cet ordinateur.'),
      h('label', { class: 'field' }, 'La panne', cause), h('label', { class: 'field' }, 'Ce que tu as fait', note),
      h('div', { class: 'top-row' }, h('button', { type: 'button', class: 'primary', 'data-k': 'cas-ok', onclick: () => {
        const now = new Date();
        const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const one = M.readCase({ machine: m.id, cause: cause.value, see: it.see, done: it.done, note: note.value.trim(), date: day });
        if (!store.set('cas', [...cases(), one])) return app.notice('Cette réparation n’a pas pu être enregistrée : la mémoire de M9T est pleine.');
        closing = false;
        log = null;
        it = Object.assign(blank(), { machine: m.id });
        save();
        app.notice('Réparation gardée.');
      } }, 'Garder'), h('button', { type: 'button', 'data-k': 'cas-non', onclick: () => { closing = false; render(); } }, 'Annuler')));
  }

  function doneView(m) {
    const done = Object.entries(it.done).filter(([k]) => M.TRIES[k] && (!M.TRIES[k].only || M.TRIES[k].only(m)));
    const left = Object.keys(M.TRIES).filter((k) => !(k in it.done) && (!M.TRIES[k].only || M.TRIES[k].only(m)));
    return h('div', { class: 'sim-done' }, h('h3', {}, 'Déjà essayé'),
      done.map(([k, v]) => h('p', { class: 'sim-line' }, h('span', {}, M.sayOf(k, m), h('span', { class: 'quiet' }, ' ' + M.TRIES[k].out[v][0])), h('button', { type: 'button', class: 'mini', 'data-k': 'undo:' + k, onclick: () => { delete it.done[k]; save(); }, 'aria-label': 'Retirer : ' + M.sayOf(k, m) }, 'Retirer'))),
      h('select', { 'aria-label': 'Ajouter un essai déjà fait', 'data-k': 'tried', onchange: (e) => { asking = e.target.value || null; render(); } }, h('option', { value: '' }, 'Ajouter un essai déjà fait'), left.map((k) => h('option', { value: k, selected: asking === k }, M.sayOf(k, m)))),
      asking && left.includes(asking) && tryView(m, asking, 'Qu’est-ce que ça a donné ?'));
  }

  // Le compte rendu, en texte : pour la fiche de réparation ou le client.
  function report(m, e) {
    const seen = M.asksOf(m).flatMap((ask) => { const v = [].concat(it.see[ask] || []); return v.length ? [`${M.ASKS[ask].ask} : ${v.map((k) => (M.ASKS[ask].one || M.ASKS[ask].many)[k][0]).join(', ')}`] : []; });
    const done = Object.entries(it.done).map(([k, v]) => `${M.sayOf(k, m)} : ${M.TRIES[k].out[v][0]}`);
    const top = e.causes.filter((c) => c.p >= 0.07).map((c) => `${M.nameOf(c.key, m)} (${c.level.toLowerCase()})`);
    const block = (title, list) => (list.length ? [title, ...list.map((x) => '- ' + x), ''] : []);
    return [`${m.kind} ${m.name}${m.years ? ', ' + m.years : ''} (${M.FAMILY[m.family]})`, new Date().toLocaleDateString('fr-FR'), '', ...block('Constaté', seen), ...block('Essayé', done), ...block(e.solved ? 'Panne trouvée' : 'Pistes', e.solved ? [M.nameOf(e.solved, m)] : top)].join('\n').trim() + '\n';
  }

  function casesView() {
    const list = cases();
    return list.length > 0 && h('details', { class: 'fold', open: unfolded.has('cas'), ontoggle: (e) => { if (e.target.open) unfolded.add('cas'); else unfolded.delete('cas'); } }, h('summary', { 'data-k': 'cas' }, h('span', {}, 'Tes réparations'), h('span', { class: 'count' }, String(list.length))),
      list.map((c, i) => [c, i]).reverse().map(([c, i]) => { const m = M.find(c.machine); return h('p', { class: 'sim-line' }, h('span', {}, `${m.kind} ${m.name} : ${M.nameOf(c.cause, m)}`, h('span', { class: 'quiet' }, [c.date && ' ' + new Date(c.date).toLocaleDateString('fr-FR'), c.note && ' ' + c.note])), h('button', { type: 'button', class: 'mini', 'data-k': 'cas-:' + i, onclick: () => { store.set('cas', list.filter((_, j) => j !== i)); render(); }, 'aria-label': 'Oublier cette réparation' }, 'Oublier')); }));
  }

  // ------------------------------------------------------------- la page

  function render() {
    if (root.hidden) return;
    if (!machine()) it.machine = first(kind).id;
    const m = machine();
    const e = M.examine(m, it, cases());
    const held = document.activeElement && root.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    const top = root.scrollTop;
    const shown = e.causes.filter((c, i) => c.p >= 0.015 && i < 7);
    const rest = e.causes.filter((c) => !shown.includes(c));
    const started = Object.keys(it.see).length + Object.keys(it.done).length > 0;
    root.replaceChildren(
      h('div', { class: 'shelf-top' }, h('h1', {}, 'Simuler une panne'),
        started && h('button', { type: 'button', 'data-k': 'copy', onclick: () => app.copy(report(m, e), 'Compte rendu copié.') }, 'Copier le compte rendu'),
        started && h('button', { type: 'button', 'data-k': 'again', onclick: () => { it = Object.assign(blank(), { machine: m.id }); log = null; asking = null; closing = false; unfolded.clear(); save(); } }, 'Recommencer'),
        h('button', { type: 'button', 'data-k': 'leave', onclick: app.leave }, app.state.board ? 'Revenir à la carte' : 'Revenir')),
      chooser(m),
      h('p', { class: 'quiet sim-facts' }, M.factsOf(m)),
      h('div', { class: 'sim-cols' },
        h('div', {}, drawing(m), M.asksOf(m).map((ask) => askView(m, ask))),
        h('div', { class: 'sim-side' },
          e.wet && h('p', { class: 'warn' }, 'Du liquide : ne le rallume pas. Débranche le courant et la batterie, ouvre-le et nettoie la carte avant tout essai.'),
          !e.ready && h('div', { class: 'step' }, h('h3', {}, 'Commence par l’écran'), h('p', {}, 'Choisis ce que montre la machine, puis coche ce que tu sais. M9T classe les pistes et te dit quoi essayer ensuite.')),
          closing ? closeView(m, e) : e.end ? endView(m, e) : e.next && e.ready && tryView(m, e.next.key, 'À essayer maintenant'),
          e.ready && h('div', { class: 'plan' }, h('h3', {}, 'D’où ça peut venir'), shown.map((c) => causeView(m, c)),
            rest.length > 0 && h('details', { open: unfolded.has('*'), ontoggle: (x) => { if (x.target.open) unfolded.add('*'); else unfolded.delete('*'); } }, h('summary', { 'data-k': 'rest' }, h('span', { class: 'quiet' }, 'Écartées'), h('span', { class: 'count' }, String(rest.length))), rest.map((c) => causeView(m, c)))),
          doneView(m),
          e.known.length > 0 && h('div', {}, h('h3', {}, 'Connu sur ce modèle'), e.known.map((k) => h('p', {}, k.say, ' ', h('span', { class: 'quiet' }, k.from + '.')))),
          casesView(),
          e.ready && !closing && !e.end && h('p', {}, h('button', { type: 'button', 'data-k': 'close', onclick: () => { closing = e.causes[0].key; render(); } }, 'C’est réparé')))));
    root.scrollTop = top;
    if (held) { const el = [...root.querySelectorAll('[data-k]')].find((x) => x.dataset.k === held); if (el) el.focus({ preventScroll: true }); }
  }

  // Sans enquête en cours, la machine est celle de la carte ouverte, sinon de la dernière carte ouverte.
  function show(title) {
    const m = (title && M.fromTitle(title)) || M.find(app.macs()[0]);
    if (m && !Object.keys(it.see).length && !Object.keys(it.done).length) { it.machine = m.id; kind = m.kind; }
    root.hidden = false;
    render();
  }
  return { show, render, turnTo, get at() { return it; } };
}
