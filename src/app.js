/* Interface : dessin de la carte, listes, détails et mesures. */
(function () {
  'use strict';

  const { across, readValue, showValue, judge, readBOM, MODES } = SondeBoard;
  const $ = (id) => document.getElementById(id);

  // Les textes venant des fichiers passent toujours par textContent.
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
    return el;
  }
  const plural = (n, one, many) => n.toLocaleString('fr') + ' ' + (n > 1 ? many : one);

  const state = {
    board: null,
    data: null,
    view: { x: 0, y: 0, scale: 0.1, rot: 0, side: 'T' },
    sel: { part: null, pin: null, net: null },
    hover: null,
    back: [],
    tab: 'parts',
    limit: 300,
    mode: 'd',
    ghost: false,
    links: true,
    flagged: new Map(),
    outlinePath: null,
  };

  // ------------------------------------------------------------ stockage

  const store = {
    get(key) {
      try {
        return JSON.parse(localStorage.getItem('sonde:' + key));
      } catch (e) {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem('sonde:' + key, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    },
  };

  let saveTimer = 0;
  let warned = false;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 250);
  }
  function saveNow() {
    clearTimeout(saveTimer);
    if (!state.board || !state.data) return;
    if (!store.set('carte:' + state.board.id, state.data) && !warned) {
      warned = true;
      notice('Ce navigateur n’enregistre pas les mesures. Exporte-les avant de fermer.');
    }
  }
  addEventListener('pagehide', saveNow);

  const netData = (net) => (net && state.data.nets[net.name]) || {};
  const partData = (part) => (part && state.data.parts[part.name]) || {};
  const valueOf = (part) => partData(part).value || part.value;

  // Mesure d'un net, avec la référence du fichier si rien n'a été saisi.
  function entryOf(net, mode) {
    const e = netData(net)[mode] || {};
    return { m: e.m || '', r: e.r || (mode === 'd' ? net.diode : '') };
  }

  function edit(kind, name, change) {
    const box = state.data[kind];
    const entry = box[name] || (box[name] = {});
    change(entry);
    const blank = (v) => !v || (typeof v === 'object' && Object.values(v).every((x) => !x));
    for (const k of Object.keys(entry)) if (blank(entry[k])) delete entry[k];
    if (!Object.keys(entry).length) delete box[name];
    if (kind === 'nets') reflag();
    save();
    paint();
  }

  function verdicts(net) {
    return Object.keys(MODES).map((mode) => Object.assign({ mode }, judge(entryOf(net, mode), mode, net.kind))).filter((v) => v.text && netData(net)[v.mode]);
  }

  function reflag() {
    state.flagged = new Map();
    for (const name of Object.keys(state.data.nets)) {
      const net = findNet(name);
      if (!net) continue;
      const v = verdicts(net);
      const worst = v.find((x) => x.state === 'bad') || v.find((x) => x.state === 'warn');
      if (worst) state.flagged.set(net, worst);
    }
  }

  const findNet = (name) => state.board.nets.find((n) => n.name === name);

  // ------------------------------------------------------------ messages

  let noticeTimer = 0;
  function notice(text, stay) {
    $('notice').textContent = text;
    $('notice').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, stay ? 12000 : 5000);
  }

  function dialog(title, body, buttons) {
    const d = $('dialog');
    d.replaceChildren(h('form', { method: 'dialog' }, h('h2', {}, title), body,
      h('div', { class: 'buttons' }, buttons.map((b) => h('button', {
        type: b.main ? 'submit' : 'button', class: b.main ? 'primary' : '',
        onclick: (e) => {
          e.preventDefault();
          if (!b.run || b.run() !== false) d.close();
        },
      }, b.label)))));
    if (!d.open) d.showModal();
  }

  // ----------------------------------------------------------- ouverture

  async function openFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.json$/i.test(file.name)) return importMeasures(bytes);
    if (/\.(csv|tsv)$/i.test(file.name)) return importValues(bytes);
    openBytes(bytes, file.name);
  }

  function keys() {
    const saved = store.get('cles') || {};
    return { xzz: SondeCrypt.readKey(saved.xzz, 'xzz'), fz: SondeCrypt.readKey(saved.fz, 'fz') };
  }

  function openBytes(bytes, name, starter) {
    let board;
    try {
      board = SondeBoard.load(bytes, name, keys());
    } catch (e) {
      if (e instanceof SondeParsers.KeyError) askKey(e.kind, e.wrong, () => openBytes(bytes, name));
      else if (e instanceof SondeParsers.BoardError) dialog('Impossible d’ouvrir ' + name, h('p', {}, e.message), [{ label: 'Fermer', main: true }]);
      else {
        console.error(e);
        dialog('Impossible d’ouvrir ' + name, h('p', {}, 'Le fichier est abîmé ou son format diffère de ce que Sonde connaît.'), [{ label: 'Fermer', main: true }]);
      }
      return;
    }
    saveNow();
    state.board = board;
    state.data = store.get('carte:' + board.id) || { app: 'sonde', version: 1, file: name, parts: {}, nets: Object.assign({}, starter) };
    state.outlinePath = new Path2D();
    for (const path of board.outline) {
      path.forEach(([x, y], i) => (i ? state.outlinePath.lineTo(x, y) : state.outlinePath.moveTo(x, y)));
      state.outlinePath.closePath();
    }
    state.sel = { part: null, pin: null, net: null };
    state.back = [];
    state.hover = null;
    state.view.side = 'T';
    state.view.rot = 0;
    reflag();
    document.body.classList.remove('empty');
    document.title = name + ' – Sonde';
    $('file-name').textContent = name;
    $('file-info').textContent = `${board.format}, ${plural(board.parts.length, 'composant', 'composants')}, ${plural(board.nets.length, 'net', 'nets')}`
      + (board.diodes ? `, ${plural(board.diodes, 'net avec sa diode de référence', 'nets avec leur diode de référence')}` : '');
    $('sides').hidden = board.flat;
    $('ghost').hidden = board.flat;
    resize();
    fit();
    refresh();
  }

  function askKey(kind, wrong, then) {
    const xzz = kind === 'xzz';
    const saved = (store.get('cles') || {})[kind] || '';
    const input = h(xzz ? 'input' : 'textarea', { value: saved, spellcheck: false, autocomplete: 'off', rows: 4, placeholder: xzz ? '16 caractères hexadécimaux' : '44 mots hexadécimaux' });
    const error = h('p', { class: 'bad', role: 'alert' }, wrong ? 'La clé enregistrée ne correspond pas à ce fichier.' : '');
    dialog(xzz ? 'Clé des fichiers .pcb (XZZ)' : 'Clé des fichiers .fz', h('div', {},
      h('p', {}, xzz ? 'Dans les .pcb XZZ, les composants sont chiffrés. Entre ta clé pour les lire.' : 'Ce type de .fz est chiffré. Entre ta clé pour le lire.'),
      h('p', { class: 'quiet' }, 'Sonde ne fournit pas de clé. La tienne est enregistrée sur cet ordinateur seulement.'),
      h('label', { class: 'field' }, 'Clé', input), error),
    [
      { label: 'Annuler' },
      saved && { label: 'Oublier la clé', run: () => { store.set('cles', Object.assign(store.get('cles') || {}, { [kind]: '' })); } },
      {
        label: then ? 'Ouvrir la carte' : 'Enregistrer la clé', main: true,
        run: () => {
          if (!SondeCrypt.readKey(input.value, kind)) {
            error.textContent = xzz ? 'Il faut 16 caractères, de 0 à 9 et de A à F.' : 'Il faut 44 mots de 8 caractères au plus, de 0 à 9 et de A à F.';
            return false;
          }
          store.set('cles', Object.assign(store.get('cles') || {}, { [kind]: input.value.trim() }));
          if (then) setTimeout(then);
          return true;
        },
      },
    ].filter(Boolean));
    input.focus();
  }

  // ------------------------------------------------------------ géométrie

  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  let width = 0;
  let height = 0;
  let dpr = 1;

  function resize() {
    const box = $('stage').getBoundingClientRect();
    width = box.width;
    height = box.height;
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    paint();
  }

  // Coefficients carte -> écran. Le dessous est retourné autour de l'axe vertical.
  function matrix() {
    const { x, y, scale, rot, side } = state.view;
    const m = side === 'B' ? -1 : 1;
    const c = [1, 0, -1, 0][rot];
    const s = [0, 1, 0, -1][rot];
    const a = c * m * scale;
    const b = s * m * scale;
    const cc = s * scale;
    const d = -c * scale;
    return { a, b, c: cc, d, e: width / 2 - a * x - cc * y, f: height / 2 - b * x - d * y };
  }
  const toScreen = (m, x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  function toWorld(sx, sy) {
    const m = matrix();
    const det = m.a * m.d - m.b * m.c;
    const dx = sx - m.e;
    const dy = sy - m.f;
    return [(m.d * dx - m.c * dy) / det, (m.a * dy - m.b * dx) / det];
  }

  function scaleFor(w, hh, pad) {
    const turned = state.view.rot % 2;
    return Math.min((width - pad * 2) / Math.max(turned ? hh : w, 1), (height - pad * 2) / Math.max(turned ? w : hh, 1));
  }
  function fit() {
    const b = state.board.bounds;
    go({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, scale: scaleFor(b.x1 - b.x0, b.y1 - b.y0, 28) });
  }

  let flight = 0;
  function go(target) {
    cancelAnimationFrame(flight);
    const v = state.view;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) {
      Object.assign(v, target);
      paint();
      return;
    }
    const from = { x: v.x, y: v.y, scale: v.scale };
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / 220);
      const k = 1 - Math.pow(1 - t, 3);
      v.scale = from.scale * Math.pow(target.scale / from.scale, k);
      v.x = from.x + (target.x - from.x) * k;
      v.y = from.y + (target.y - from.y) * k;
      draw();
      if (t < 1) flight = requestAnimationFrame(step);
    };
    flight = requestAnimationFrame(step);
  }

  function zoomAt(sx, sy, factor) {
    cancelAnimationFrame(flight);
    const b = state.board.bounds;
    const full = scaleFor(b.x1 - b.x0, b.y1 - b.y0, 0);
    const [wx, wy] = toWorld(sx, sy);
    state.view.scale = Math.max(full * 0.4, Math.min(20, state.view.scale * factor));
    const [nx, ny] = toWorld(sx, sy);
    state.view.x += wx - nx;
    state.view.y += wy - ny;
    paint();
  }

  // Amène un groupe de points à l'écran, en changeant de face si besoin.
  function show(points, side, room) {
    if (!state.board.flat && side && side !== 'O' && side !== state.view.side) state.view.side = side;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of points) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const b = state.board.bounds;
    const full = scaleFor(b.x1 - b.x0, b.y1 - b.y0, 28);
    go({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale: Math.max(full, Math.min(scaleFor(x1 - x0, y1 - y0, 40) * room, 3)) });
  }

  // --------------------------------------------------------------- dessin

  const INK = {
    T: { mask: '#14443b', body: '#1c5549', edge: '#0b2a24' },
    B: { mask: '#1c3a58', body: '#274b6e', edge: '#102337' },
    silk: '#c8dcd4', pwr: '#f0cd74', sig: '#cf9f45', gnd: '#7fa297', nc: '#55796f', hole: '#0c1c18',
    lead: '#ff4a3d', fault: '#ff9d2e', white: '#ffffff',
  };
  const FONT = '"DIN Alternate", "Bahnschrift", "Avenir Next Condensed", "Segoe UI", sans-serif';
  const TAU = Math.PI * 2;

  let queued = false;
  function paint() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  }

  const onSide = (thing) => state.board.flat || thing.side === 'O' || thing.side === state.view.side;

  function draw() {
    const { board, view, sel } = state;
    if (!board || !width) return;
    const m = matrix();
    const px = 1 / view.scale;
    const ink = INK[view.side];
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(dpr * m.a, dpr * m.b, dpr * m.c, dpr * m.d, dpr * m.e, dpr * m.f);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    ctx.fillStyle = ink.mask;
    ctx.fill(state.outlinePath, 'evenodd');
    ctx.strokeStyle = ink.edge;
    ctx.lineWidth = Math.max(6, 1.5 * px);
    ctx.stroke(state.outlinePath);

    // Seul ce qui est à l'écran est dessiné.
    const corners = [toWorld(0, 0), toWorld(width, height)];
    const vx0 = Math.min(corners[0][0], corners[1][0]) - 60;
    const vx1 = Math.max(corners[0][0], corners[1][0]) + 60;
    const vy0 = Math.min(corners[0][1], corners[1][1]) - 60;
    const vy1 = Math.max(corners[0][1], corners[1][1]) + 60;
    const seen = (p) => p.x > vx0 && p.x < vx1 && p.y > vy0 && p.y < vy1;
    const boxSeen = (b) => {
      let l = true, r = true, d = true, u = true;
      for (const [x, y] of b) {
        l = l && x < vx0;
        r = r && x > vx1;
        d = d && y < vy0;
        u = u && y > vy1;
      }
      return !(l || r || d || u);
    };
    const trace = (box) => {
      ctx.moveTo(box[0][0], box[0][1]);
      for (let i = 1; i < 4; i++) ctx.lineTo(box[i][0], box[i][1]);
      ctx.closePath();
    };
    const dot = (p, r) => {
      if (r * view.scale < 1.6) ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
      else {
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, TAU);
      }
    };

    if (state.ghost && !board.flat) {
      ctx.beginPath();
      for (const p of board.parts) if (!onSide(p) && boxSeen(p.box)) trace(p.box);
      ctx.strokeStyle = INK.silk;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = px;
      ctx.setLineDash([5 * px, 4 * px]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    const parts = board.parts.filter((p) => onSide(p) && boxSeen(p.box));
    ctx.beginPath();
    for (const p of parts) trace(p.box);
    ctx.fillStyle = ink.body;
    ctx.fill();
    ctx.strokeStyle = INK.silk;
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = Math.min(3, 1.1 * px);
    ctx.stroke();
    ctx.globalAlpha = 1;

    const pins = board.pins.filter((p) => onSide(p) && seen(p));
    for (const kind of ['nc', 'gnd', 'sig', 'pwr']) {
      ctx.beginPath();
      for (const p of pins) if (p.net.kind === kind) dot(p, p.r);
      ctx.fillStyle = INK[kind];
      ctx.fill();
    }

    if (state.flagged.size) {
      ctx.beginPath();
      for (const net of state.flagged.keys()) {
        if (net === sel.net) continue;
        for (const p of net.pins) {
          if (!onSide(p) || !seen(p)) continue;
          const r = Math.max(p.r * 1.3, 4 * px);
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, TAU);
        }
      }
      ctx.strokeStyle = INK.fault;
      ctx.lineWidth = Math.max(p1(px), 2 * px);
      ctx.stroke();
    }

    if (sel.net) drawNet(sel.net, sel.pin, { px, ink, seen, dot });
    if (sel.part && onSide(sel.part)) {
      ctx.beginPath();
      trace(sel.part.box);
      ctx.strokeStyle = INK.white;
      ctx.lineWidth = 3 * px;
      ctx.stroke();
    }
    const hov = state.hover;
    if (hov) {
      ctx.beginPath();
      if (hov.pin) {
        const r = Math.max(hov.pin.r * 1.25, 4 * px);
        ctx.arc(hov.pin.x, hov.pin.y, r, 0, TAU);
      } else trace(hov.part.box);
      ctx.strokeStyle = INK.white;
      ctx.lineWidth = 1.5 * px;
      ctx.stroke();
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawLabels(m, parts, pins, ink);
  }
  const p1 = (px) => Math.min(5, 3 * px);

  function drawNet(net, pin, { px, ink, seen, dot }) {
    // Le reste de la carte s'assombrit pour faire ressortir le net.
    ctx.fillStyle = ink.mask;
    ctx.globalAlpha = 0.55;
    ctx.fill(state.outlinePath, 'evenodd');
    ctx.globalAlpha = 1;

    ctx.strokeStyle = INK.lead;
    if (net.traces.length) {
      const t = net.traces;
      ctx.beginPath();
      for (let i = 0; i < t.length; i += 4) {
        ctx.moveTo(t[i], t[i + 1]);
        ctx.lineTo(t[i + 2], t[i + 3]);
      }
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = Math.max(4, 1.5 * px);
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < net.vias.length; i += 2) dot({ x: net.vias[i], y: net.vias[i + 1] }, Math.max(6, 2 * px));
      ctx.fillStyle = INK.lead;
      ctx.fill();
      ctx.globalAlpha = 1;
    } else if (state.links && net.kind !== 'nc' && net.kind !== 'gnd' && net.pins.length <= 400) {
      const hub = pin || net.pins[0];
      ctx.beginPath();
      for (const p of net.pins) {
        if (p === hub) continue;
        ctx.moveTo(hub.x, hub.y);
        ctx.lineTo(p.x, p.y);
      }
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1.2 * px;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const size = (p) => Math.max(p.r * 1.15, 3.2 * px);
    const far = net.pins.filter((p) => !onSide(p) && seen(p));
    ctx.beginPath();
    for (const p of far) {
      ctx.moveTo(p.x + size(p), p.y);
      ctx.arc(p.x, p.y, size(p), 0, TAU);
    }
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.5 * px;
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.beginPath();
    for (const p of net.pins) if (onSide(p) && seen(p)) dot(p, size(p));
    ctx.fillStyle = INK.lead;
    ctx.fill();
    ctx.strokeStyle = INK.white;
    ctx.lineWidth = net.pins.length > 300 ? 0.6 * px : 1.2 * px;
    ctx.stroke();

    if (pin) {
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, size(pin) + 5 * px, 0, TAU);
      ctx.lineWidth = 2.5 * px;
      ctx.stroke();
    }
  }

  function drawLabels(m, parts, pins, ink) {
    const { sel, view } = state;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    // Numéro et net dans les broches, quand il y a la place.
    if (view.scale * 40 > 9) {
      let n = 0;
      for (const p of pins) {
        const r = p.r * view.scale;
        if (r < 8 || ++n > 2500) continue;
        const [x, y] = toScreen(m, p.x, p.y);
        const hot = p.net === sel.net;
        ctx.fillStyle = hot ? '#fff' : p.net.kind === 'nc' ? '#d5e4de' : '#14201d';
        const num = p.num || (p.test ? '' : '#' + p.order);
        const two = r > 15 && p.net.kind !== 'nc';
        const line = (text, dy, max) => {
          if (!text) return;
          const size = Math.min(max, (r * 1.75) / (text.length * 0.56));
          if (size < 5) return;
          ctx.font = `600 ${size}px ${FONT}`;
          ctx.fillText(text, x, y + dy);
        };
        line(num, two ? -r * 0.32 : 0, r * 0.95);
        if (two) line(p.net.name, r * 0.36, r * 0.6);
      }
    }

    for (const part of parts) {
      const c = part.box.map(([x, y]) => toScreen(m, x, y));
      const w = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]);
      const hh = Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]);
      const long = Math.max(w, hh);
      const short = Math.min(w, hh);
      const size = Math.min(short * 0.62, (long * 0.92) / (part.name.length * 0.58), 26);
      if (size < 7) continue;
      const x = (c[0][0] + c[2][0]) / 2;
      const y = (c[0][1] + c[2][1]) / 2;
      const side = w >= hh ? [c[0], c[1]] : [c[1], c[2]];
      let angle = Math.atan2(side[1][1] - side[0][1], side[1][0] - side[0][0]);
      if (short > part.name.length * size * 0.6) angle = 0;
      if (angle > Math.PI / 2 + 0.01) angle -= Math.PI;
      if (angle <= -Math.PI / 2 + 0.01) angle += Math.PI;
      // De près, les broches portent leurs propres textes : le nom s'efface.
      const pinPx = part.pins[0].r * view.scale;
      ctx.globalAlpha = part.pins.length > 2 && pinPx > 8 ? 0.35 : sel.net && part !== sel.part && !part.pins.some((p) => p.net === sel.net) ? 0.4 : 1;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.strokeStyle = ink.edge;
      ctx.fillStyle = '#f4faf7';
      const value = size > 9 && short > size * 2.3 ? valueOf(part) : '';
      const line = (text, dy, s) => {
        ctx.font = `600 ${s}px ${FONT}`;
        ctx.lineWidth = Math.max(2, s * 0.22);
        ctx.strokeText(text, 0, dy);
        ctx.fillText(text, 0, dy);
      };
      const small = Math.min(size * 0.72, (long * 0.92) / (value.length * 0.52));
      const core = part.core ? part.core.r * view.scale : 0;
      if (core > 8) {
        line(part.name, -core - size * 0.75, size);
        if (value) line(value, core + size * 0.75, small);
      } else {
        line(part.name, value ? -size * 0.5 : 0, size);
        if (value) line(value, size * 0.6, small);
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  // -------------------------------------------------------------- pointeur

  function inside(box, x, y) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = box[i];
      const b = box[(i + 1) % 4];
      const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
      if (c && sign && Math.sign(c) !== sign) return false;
      if (c) sign = Math.sign(c);
    }
    return true;
  }
  const area = (b) => Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1]) * Math.hypot(b[2][0] - b[1][0], b[2][1] - b[1][1]);

  function hit(sx, sy, slack) {
    const [x, y] = toWorld(sx, sy);
    const extra = slack / state.view.scale;
    let pin = null;
    let best = Infinity;
    for (const p of state.board.pins) {
      if (!onSide(p)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < p.r * 1.15 + extra && d < best) {
        best = d;
        pin = p;
      }
    }
    if (pin) return { pin, part: pin.part };
    let part = null;
    for (const p of state.board.parts) if (onSide(p) && inside(p.box, x, y) && (!part || area(p.box) < area(part.box))) part = p;
    return part ? { pin: null, part } : null;
  }

  const fingers = new Map();
  let moved = 0;
  let pinch = 0;
  const at = (e) => {
    const b = canvas.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 1) return;
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, at(e));
    if (fingers.size === 1) moved = 0;
    pinch = 0;
    hideTip();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.board) return;
    const now = at(e);
    const old = fingers.get(e.pointerId);
    if (!old) {
      hoverAt(now);
      return;
    }
    fingers.set(e.pointerId, now);
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch);
      pinch = d;
      moved = 99;
      return;
    }
    moved += Math.hypot(now[0] - old[0], now[1] - old[1]);
    if (moved < 4) return;
    cancelAnimationFrame(flight);
    canvas.classList.add('dragging');
    const [ax, ay] = toWorld(...old);
    const [bx, by] = toWorld(...now);
    state.view.x += ax - bx;
    state.view.y += ay - by;
    paint();
  });
  const lift = (e) => {
    const was = fingers.delete(e.pointerId);
    pinch = 0;
    canvas.classList.remove('dragging');
    if (!was || e.type !== 'pointerup' || moved >= 4 || fingers.size) return;
    const found = hit(...at(e), e.pointerType === 'touch' ? 12 : 3);
    if (found) select({ pin: found.pin, part: found.part, net: found.pin ? found.pin.net : null }, true);
    else select({}, true);
  };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('pointerleave', () => {
    hideTip();
    if (state.hover) {
      state.hover = null;
      paint();
    }
  });
  canvas.addEventListener('wheel', (e) => {
    if (!state.board) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 300 : 1;
    const step = Math.max(-120, Math.min(120, e.deltaY * unit));
    zoomAt(...at(e), Math.exp(-step * (e.ctrlKey ? 0.012 : 0.0035)));
    hideTip();
  }, { passive: false });

  function hideTip() {
    $('tip').hidden = true;
  }
  function hoverAt([x, y]) {
    const found = hit(x, y, 2);
    const old = state.hover;
    if ((found && found.pin) !== (old && old.pin) || (found && found.part) !== (old && old.part)) {
      state.hover = found;
      canvas.classList.toggle('target', !!found);
      paint();
    }
    const tip = $('tip');
    tip.hidden = !found;
    if (!found) return;
    const { pin, part } = found;
    const lines = [];
    if (pin) {
      lines.push(h('b', {}, part ? `${part.name}, broche ${pin.num || pin.order}` : 'Point de test'), h('div', {}, pin.net.name));
      const d = pin.diode || pin.net.diode;
      const mine = netData(pin.net).d;
      if (d) lines.push(h('div', {}, 'Diode de référence : ' + d));
      if (mine && mine.m) lines.push(h('div', {}, 'Diode mesurée : ' + showValue(readValue(mine.m, 'd'), 'd')));
    } else lines.push(h('b', {}, part.name), h('div', {}, valueOf(part) || part.desc || plural(part.pins.length, 'broche', 'broches')));
    tip.replaceChildren(...lines);
    const bw = tip.offsetWidth;
    const bh = tip.offsetHeight;
    tip.style.left = Math.min(x + 16, width - bw - 6) + 'px';
    tip.style.top = (y + 18 + bh > height ? y - bh - 10 : y + 18) + 'px';
  }

  // ------------------------------------------------------------- sélection

  function select(next, keepView) {
    const sel = { part: next.part || null, pin: next.pin || null, net: next.net || null };
    const old = state.sel;
    if (sel.part === old.part && sel.pin === old.pin && sel.net === old.net) return;
    if (old.part || old.net) state.back.push(old);
    if (state.back.length > 60) state.back.shift();
    apply(sel, keepView);
  }
  function apply(sel, keepView) {
    state.sel = sel;
    document.body.classList.remove('searching');
    if (!keepView) {
      if (sel.pin) show([[sel.pin.x, sel.pin.y], ...(sel.part ? sel.part.box : [])], sel.pin.side, 0.45);
      else if (sel.part) show(sel.part.box, sel.part.side, 0.4);
      else if (sel.net) {
        const here = sel.net.pins.some(onSide);
        show(sel.net.pins.map((p) => [p.x, p.y]), here ? null : sel.net.pins[0].side, 0.9);
      }
    }
    refresh();
  }
  const toPart = (part) => select({ part });
  const toNet = (net) => select({ net });
  const toPin = (pin) => select({ pin, part: pin.part, net: pin.net });
  function goBack() {
    const last = state.back.pop();
    if (last) apply(last);
  }

  function refresh() {
    for (const b of $('sides').children) b.setAttribute('aria-pressed', String(b.dataset.side === state.view.side));
    $('ghost').setAttribute('aria-pressed', String(state.ghost));
    $('links').setAttribute('aria-pressed', String(state.links));
    renderList();
    renderInspector();
    paint();
  }

  // ---------------------------------------------------------------- listes

  function matching(tab, query) {
    const q = query.trim().toLowerCase();
    if (tab === 'measures') {
      const names = new Set(Object.keys(state.data.nets));
      return state.board.nets.filter((n) => names.has(n.name) && n.name.toLowerCase().includes(q));
    }
    const all = state.board[tab];
    if (!q) return all;
    const rank = (x) => {
      const name = x.name.toLowerCase();
      if (name === q) return 0;
      if (name.startsWith(q)) return 1;
      if (name.includes(q)) return 2;
      return tab === 'parts' && ((valueOf(x) || '') + ' ' + x.desc).toLowerCase().includes(q) ? 3 : 9;
    };
    return all.map((x) => [rank(x), x]).filter((r) => r[0] < 9).sort((a, b) => a[0] - b[0]).map((r) => r[1]);
  }

  function renderList() {
    const query = $('search').value;
    for (const b of $('tabs').children) b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
    const found = matching(state.tab, query);
    const list = $('list');
    const keep = list.scrollTop;
    const rows = found.slice(0, state.limit).map((x) => {
      if (state.tab === 'parts') {
        return h('button', { type: 'button', class: 'item' + (x === state.sel.part ? ' current' : ''), onclick: () => toPart(x) }, h('b', {}, x.name), h('span', {}, valueOf(x) || ''));
      }
      let right = h('span', {}, plural(x.pins.length, 'broche', 'broches'));
      if (state.tab === 'measures') {
        const v = verdicts(x);
        const worst = state.flagged.get(x) || v.find((k) => k.state === 'ok') || v[0];
        right = h('span', { class: worst ? worst.state : '' }, worst ? worst.text : 'À mesurer');
      }
      return h('button', { type: 'button', class: 'item' + (x === state.sel.net ? ' current' : ''), onclick: () => toNet(x) }, h('b', {}, x.name), right);
    });
    if (found.length > state.limit) {
      rows.push(h('p', { class: 'hint' }, h('button', { type: 'button', onclick: () => { state.limit += 1000; renderList(); } }, `Afficher la suite (${(found.length - state.limit).toLocaleString('fr')})`)));
    }
    if (!found.length) {
      const other = state.tab === 'parts' ? 'nets' : 'parts';
      const n = query.trim() && state.tab !== 'measures' ? matching(other, query).length : 0;
      if (state.tab === 'measures' && !query.trim()) rows.push(h('p', { class: 'hint' }, 'Choisis un net sur la carte, puis note ta mesure dans le multimètre à droite. Elle apparaîtra ici.'));
      else rows.push(h('p', { class: 'hint' }, 'Aucun résultat ici.'));
      if (n) rows.push(h('p', { class: 'hint' }, h('button', { type: 'button', onclick: () => { setTab(other); } }, `Voir ${plural(n, other === 'nets' ? 'net' : 'composant', other === 'nets' ? 'nets' : 'composants')}`)));
    }
    list.replaceChildren(...rows);
    list.scrollTop = keep;

    const actions = [];
    if (state.tab === 'parts') actions.push(h('button', { type: 'button', title: 'Tableau CSV avec le repère et la valeur de chaque composant', onclick: () => pick('.csv,.tsv,.txt', (f) => f.arrayBuffer().then((b) => importValues(new Uint8Array(b)))) }, 'Importer des valeurs (CSV)'));
    if (state.tab === 'measures') {
      const any = Object.keys(state.data.nets).length + Object.keys(state.data.parts).length > 0;
      actions.push(
        h('button', { type: 'button', disabled: !any, onclick: exportJSON }, 'Exporter'),
        h('button', { type: 'button', disabled: !any, onclick: exportCSV }, 'Exporter en CSV'),
        h('button', { type: 'button', onclick: () => pick('.json', openFile) }, 'Importer'),
      );
    }
    $('list-actions').replaceChildren(...actions);
  }
  function setTab(tab) {
    state.tab = tab;
    state.limit = 300;
    $('list').scrollTop = 0;
    renderList();
  }

  // --------------------------------------------------------------- détails

  function link(text, run, title) {
    return h('button', { type: 'button', class: 'link', onclick: run, title }, text);
  }

  function table(heads, rows, limit) {
    const body = h('tbody', {}, rows.slice(0, limit));
    const out = [h('table', { class: 'rows' }, h('thead', {}, h('tr', {}, heads.map((t) => h('th', { scope: 'col', class: t.num ? 'num' : '', style: t.width ? 'width:' + t.width : '' }, t.text)))), body)];
    if (rows.length > limit) {
      const more = h('button', { type: 'button', class: 'more', onclick: () => { body.append(...rows.slice(limit)); more.remove(); } }, `Afficher les ${(rows.length - limit).toLocaleString('fr')} autres`);
      out.push(more);
    }
    return out;
  }

  const sideName = (s) => (state.board.flat ? '' : { T: 'dessus', B: 'dessous', O: 'traversant' }[s]);
  const kindName = { pwr: 'Alimentation', gnd: 'Masse', sig: 'Signal', nc: 'Broches sans connexion' };

  function renderInspector() {
    const box = $('inspector');
    const { part, pin, net } = state.sel;
    const top = h('div', { class: 'top-row' },
      h('button', { type: 'button', disabled: !state.back.length, title: 'Sélection précédente (Retour arrière)', onclick: goBack }, 'Retour'),
      net && part && h('button', { type: 'button', onclick: () => toPart(part) }, 'Voir ' + part.name));
    box.replaceChildren();
    box.scrollTop = 0;
    if (net) box.append(top, ...netView(net, pin));
    else if (part) box.append(top, ...partView(part));
    else box.append(...summary());
  }

  function summary() {
    const b = state.board;
    const w = (b.bounds.x1 - b.bounds.x0) * 0.0254;
    const t = (b.bounds.y1 - b.bounds.y0) * 0.0254;
    const mm = (v) => v.toFixed(0) + ' mm';
    return [
      h('h2', {}, 'Vue d’ensemble'),
      h('p', {}, b.flat ? 'Les deux faces sont côte à côte, comme dans le fichier.' : `Carte d’environ ${mm(w)} sur ${mm(t)}.`),
      b.outlineGuessed && h('p', { class: 'quiet' }, 'Le fichier ne donne pas le contour : le cadre est approximatif.'),
      h('p', {}, 'Clique sur une broche pour voir où va sa ligne, ou sur un composant pour voir ses broches.'),
      h('h3', {}, 'Couleurs des broches'),
      h('ul', { class: 'legend' }, [[INK.pwr, 'Alimentation'], [INK.sig, 'Signal'], [INK.gnd, 'Masse'], [INK.nc, 'Non connectée'], [INK.lead, 'Net choisi'], [INK.fault, 'Mesure en écart (cercle)']].map(([c, text]) => h('li', {}, h('i', { style: 'background:' + c }), text))),
      h('h3', {}, 'Raccourcis'),
      h('dl', { class: 'keys' }, [['F', 'chercher'], ['Espace', 'changer de face'], ['R', 'pivoter'], ['0', 'voir toute la carte'], ['Échap', 'tout désélectionner'], ['Retour arrière', 'sélection précédente']].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      h('h3', {}, 'Fichiers chiffrés'),
      h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => askKey('xzz', false) }, 'Clé .pcb'), h('button', { type: 'button', onclick: () => askKey('fz', false) }, 'Clé .fz')),
    ].filter(Boolean);
  }

  function partView(part) {
    const diodes = part.pins.some((p) => p.diode);
    const about = [part.pkg || part.desc, plural(part.pins.length, 'broche', 'broches'), sideName(part.side)].filter(Boolean).join(', ');
    const rows = part.pins.map((p) => {
      const v = state.flagged.get(p.net);
      return h('tr', {}, h('td', {}, link(p.num || '#' + p.order, () => toPin(p))),
        h('td', {}, p.net.kind === 'nc' ? 'Non connectée' : link(p.net.name, () => toPin(p)), v && h('div', { class: v.state }, v.text)),
        diodes && h('td', { class: 'num' }, p.diode));
    });
    return [
      h('h2', {}, part.name),
      h('p', { class: 'quiet' }, about),
      h('label', { class: 'field' }, 'Valeur', h('input', { value: valueOf(part), placeholder: 'Absente du fichier, à compléter', onchange: (e) => { const t = e.target.value.trim(); edit('parts', part.name, (d) => { d.value = t === part.value ? '' : t; }); renderList(); } })),
      h('label', { class: 'field' }, 'Note', h('textarea', { rows: 2, value: partData(part).note || '', oninput: (e) => edit('parts', part.name, (d) => { d.note = e.target.value; }) })),
      h('h3', {}, 'Broches'),
      ...table([{ text: 'Broche', width: '62px' }, { text: 'Net' }, diodes && { text: 'Diode réf.', num: true, width: '70px' }].filter(Boolean), rows, 150),
      part.pins.every((p) => !p.num) && h('p', { class: 'quiet' }, 'Ce format ne donne pas les numéros de broche : # indique l’ordre dans le fichier.'),
    ].filter(Boolean);
  }

  const partRank = (p) => {
    const i = 'U Q L F D R J C'.split(' ').findIndex((k) => p.name.replace(/^(N_|P)/, '').startsWith(k));
    return i < 0 ? 4.5 : i;
  };

  function netView(net, pin) {
    const byPart = new Map();
    for (const p of net.pins) if (p.part) byPart.set(p.part, (byPart.get(p.part) || []).concat(p));
    const tests = net.pins.filter((p) => p.test);
    const parts = [...byPart.keys()].sort((a, b) => partRank(a) - partRank(b) || SondeBoard.collator.compare(a.name, b.name));
    const rows = parts.map((part) => {
      const pins = byPart.get(part);
      const other = net.kind === 'nc' ? null : across(part, net);
      const nums = pins.slice(0, 4).map((p) => p.num || '#' + p.order).join(', ') + (pins.length > 4 ? '…' : '');
      return h('tr', { class: pin && pin.part === part ? 'current' : '' },
        h('td', {}, link(part.name, () => toPin(pins[0])), h('div', { class: 'quiet' }, valueOf(part))),
        h('td', {}, nums),
        h('td', {}, other ? link(other.name, () => toPin(part.pins.find((p) => p.net === other)), 'Suivre la ligne à travers ' + part.name) : ''));
    });
    const out = [];
    if (pin) out.push(h('p', { class: 'quiet' }, pin.part ? `${pin.part.name}, broche ${pin.num || '#' + pin.order}` : 'Point de test' + (pin.num || pin.name ? ' ' + (pin.num || pin.name) : '')));
    out.push(h('h2', {}, net.name),
      h('p', { class: 'quiet' }, [kindName[net.kind], plural(net.pins.length, 'broche', 'broches'), tests.length && plural(tests.length, 'point de test', 'points de test'), net.traces.length && 'pistes affichées'].filter(Boolean).join(', ')));
    if (net.kind !== 'nc') out.push(meter(net), h('label', { class: 'field' }, 'Note', h('textarea', { rows: 2, value: netData(net).note || '', oninput: (e) => { edit('nets', net.name, (d) => { d.note = e.target.value; }); if (state.tab === 'measures') renderList(); } })));
    if (tests.length) {
      out.push(h('h3', {}, 'Où poser la pointe'), h('div', {}, tests.slice(0, 12).flatMap((p, i) => [i ? ', ' : '', link((p.name || p.num || 'Point ' + (i + 1)) + (sideName(p.side) ? ` (${sideName(p.side)})` : ''), () => toPin(p))])));
    }
    out.push(h('h3', {}, 'Composants reliés'), ...table([{ text: 'Composant', width: '34%' }, { text: 'Broches', width: '24%' }, { text: 'Mène à' }], rows, 80));
    return out;
  }

  // Le multimètre : référence et mesure pour le net choisi.
  function meter(net) {
    const box = h('div', { class: 'meter' });
    const fill = () => {
      const mode = state.mode;
      const rule = MODES[mode];
      const saved = netData(net)[mode] || {};
      const verdict = h('p', { class: 'verdict', role: 'status' });
      const update = () => {
        const v = judge(entryOf(net, mode), mode, net.kind);
        verdict.textContent = v.text;
        verdict.dataset.state = v.state;
        if (state.tab === 'measures') renderList();
      };
      const set = (key) => (e) => {
        edit('nets', net.name, (d) => { d[mode] = Object.assign({}, d[mode], { [key]: e.target.value.trim() }); });
        update();
      };
      // Une diode tapée en millivolts (452) s'affiche en volts (0,452).
      const tidy = (key) => (e) => {
        const v = readValue(e.target.value, mode);
        if (mode !== 'd' || v === null || v === Infinity) return;
        e.target.value = showValue(v, 'd').replace(' V', '');
        set(key)(e);
      };
      const fromFile = mode === 'd' ? net.diode : '';
      box.replaceChildren(
        h('div', { class: 'segment', role: 'group', 'aria-label': 'Type de mesure' }, Object.entries(MODES).map(([k, r]) => h('button', { type: 'button', 'aria-pressed': String(k === mode), onclick: () => { state.mode = k; fill(); } }, r.label))),
        h('div', { class: 'lcd' },
          h('label', { class: 'big' }, h('span', {}, 'Mesure'), h('input', { value: saved.m || '', placeholder: '–', autocomplete: 'off', oninput: set('m'), onchange: tidy('m') }), h('em', {}, rule.unit)),
          h('label', { class: 'small' }, h('span', {}, 'Référence'), h('input', { value: saved.r || '', placeholder: fromFile ? fromFile + ' (fichier)' : '–', autocomplete: 'off', title: 'Valeur relevée sur une carte saine', oninput: set('r'), onchange: tidy('r') }), h('em', {}, rule.unit)),
          verdict));
      update();
    };
    fill();
    return box;
  }

  // ------------------------------------------------------ import et export

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  const baseName = () => state.board.fileName.replace(/\.[^.]+$/, '');

  function exportJSON() {
    download(baseName() + ' - mesures.json', JSON.stringify(Object.assign({}, state.data, { file: state.board.fileName }), null, 2), 'application/json');
  }
  function exportCSV() {
    // Un tableur exécute les cellules qui commencent par = + - @ : on les neutralise.
    const cell = (v) => {
      const t = String(v || '');
      const safe = /^[=+@\t]|^-(?![\d.,])/.test(t) ? '\'' + t : t;
      return /[";\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
    };
    const rows = [['Net', 'Mesure', 'Référence', 'Valeur mesurée', 'Verdict', 'Note']];
    for (const net of matching('measures', '')) {
      const d = netData(net);
      let first = true;
      for (const [mode, rule] of Object.entries(MODES)) {
        if (!d[mode]) continue;
        const e = entryOf(net, mode);
        rows.push([net.name, rule.label, showValue(readValue(e.r, mode), mode), showValue(readValue(e.m, mode), mode), judge(e, mode, net.kind).text, first ? d.note : '']);
        first = false;
      }
      if (first) rows.push([net.name, '', '', '', '', d.note]);
    }
    download(baseName() + ' - mesures.csv', '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n'), 'text/csv');
  }

  function importMeasures(bytes) {
    if (!state.board) return notice('Ouvre d’abord la carte, puis importe ses mesures.');
    let data;
    try {
      data = JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) { /* traité juste après */ }
    if (!data || data.app !== 'sonde' || typeof data.nets !== 'object') return notice('Ce fichier ne contient pas de mesures exportées par Sonde.');
    const text = (v) => (typeof v === 'string' ? v.slice(0, 2000) : '');
    const merge = (asReference) => {
      let n = 0;
      for (const [name, src] of Object.entries(data.nets)) {
        if (!src || typeof src !== 'object' || !findNet(name)) continue;
        const d = state.data.nets[name] || (state.data.nets[name] = {});
        for (const mode of Object.keys(MODES)) {
          const e = src[mode];
          if (!e || typeof e !== 'object') continue;
          const old = d[mode] || {};
          d[mode] = asReference ? { m: old.m || '', r: text(e.m) || old.r || '' } : { m: text(e.m) || old.m || '', r: text(e.r) || old.r || '' };
        }
        if (!asReference && text(src.note)) d.note = text(src.note);
        n++;
      }
      if (!asReference) {
        for (const [name, src] of Object.entries(data.parts || {})) {
          if (src && typeof src === 'object' && state.board.partByName.has(name)) state.data.parts[name] = { value: text(src.value), note: text(src.note) };
        }
      }
      reflag();
      save();
      setTab('measures');
      refresh();
      notice(plural(n, 'net importé', 'nets importés') + '.');
    };
    dialog('Importer ces mesures', h('div', {}, h('p', {}, 'Le fichier vient de « ' + (text(data.file) || 'carte sans nom') + ' ».'), h('p', {}, 'Si c’est une carte saine du même modèle, ses mesures peuvent servir de références.')), [
      { label: 'Annuler' },
      { label: 'Importer comme mesures', run: () => merge(false) },
      { label: 'Importer comme références', main: true, run: () => merge(true) },
    ]);
  }

  function importValues(bytes) {
    if (!state.board) return notice('Ouvre d’abord la carte, puis importe ses valeurs.');
    const text = SondeParsers.decodeText(bytes).replace(/^\ufeff/, '');
    let n = 0;
    for (const [name, value] of readBOM(text)) {
      if (!state.board.partByName.has(name)) continue;
      state.data.parts[name] = Object.assign({}, state.data.parts[name], { value });
      n++;
    }
    save();
    refresh();
    notice(n ? plural(n, 'valeur importée', 'valeurs importées') + '.' : 'Aucun repère de ce tableau ne correspond à la carte. Il faut une colonne repère et une colonne valeur.', !n);
  }

  // --------------------------------------------------------------- actions

  function pick(accept, run) {
    const input = $('picker');
    input.accept = accept;
    input.value = '';
    input.onchange = () => { if (input.files[0]) run(input.files[0]); };
    input.click();
  }
  function flip(side) {
    if (!state.board || state.board.flat) return;
    state.view.side = side || (state.view.side === 'T' ? 'B' : 'T');
    state.hover = null;
    refresh();
  }
  function rotate() {
    state.view.rot = (state.view.rot + 1) % 4;
    paint();
  }

  $('open').onclick = $('open2').onclick = () => pick('', openFile);
  $('demo').onclick = () => openBytes(new TextEncoder().encode(SondeDemo.file()), 'Console de démonstration.cad', JSON.parse(JSON.stringify(SondeDemo.measures)));
  $('sides').onclick = (e) => e.target.dataset.side && flip(e.target.dataset.side);
  $('rotate').onclick = rotate;
  $('find').onclick = () => { document.body.classList.add('searching'); $('search').select(); };
  $('find-close').onclick = () => document.body.classList.remove('searching');
  $('fit').onclick = fit;
  $('ghost').onclick = () => { state.ghost = !state.ghost; refresh(); };
  $('links').onclick = () => { state.links = !state.links; refresh(); };
  $('tabs').onclick = (e) => e.target.dataset.tab && setTab(e.target.dataset.tab);
  $('search').oninput = () => {
    state.limit = 300;
    $('list').scrollTop = 0;
    renderList();
  };
  $('search').onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    let tab = state.tab;
    let found = matching(tab, e.target.value);
    if (!found.length && tab !== 'measures') {
      tab = tab === 'parts' ? 'nets' : 'parts';
      found = matching(tab, e.target.value);
      if (found.length) setTab(tab);
    }
    if (found.length) (tab === 'parts' ? toPart : toNet)(found[0]);
  };

  addEventListener('keydown', (e) => {
    if (!state.board || $('dialog').open) return;
    const typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      $('search').select();
      return;
    }
    if (e.key === 'Escape') {
      if (typing) e.target.blur();
      else select({}, true);
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' && e.target.tagName === 'BUTTON') return;
    const pan = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (pan && !$('lists').contains(e.target) && !$('inspector').contains(e.target)) {
      const [x, y] = toWorld(width / 2 + pan[0] * 80, height / 2 + pan[1] * 80);
      go({ x, y, scale: state.view.scale });
    } else if (e.key === 'f' || e.key === 'F' || e.key === '/') $('search').select();
    else if (e.key === ' ') flip();
    else if (e.key === 'r' || e.key === 'R') rotate();
    else if (e.key === '0') fit();
    else if (e.key === '+' || e.key === '=') zoomAt(width / 2, height / 2, 1.35);
    else if (e.key === '-') zoomAt(width / 2, height / 2, 1 / 1.35);
    else if (e.key === 'Backspace') goBack();
    else return;
    e.preventDefault();
  });

  let depth = 0;
  addEventListener('dragenter', (e) => { e.preventDefault(); depth++; document.body.classList.add('dropping'); });
  addEventListener('dragleave', () => { if (--depth <= 0) document.body.classList.remove('dropping'); });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    document.body.classList.remove('dropping');
    if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });
  new ResizeObserver(resize).observe($('stage'));
})();
