/* Le schéma à côté de la carte. Dessine une page du PDF et relie les deux vues : choisir une pièce
 * ou une ligne sur la carte ouvre sa page, cliquer un nom dans le schéma le choisit sur la carte.
 * Le PDF est gardé dans M9T, avec la carte. */
var SondeSheets = function (app) {
  'use strict';

  const { state, h, $, store, notice } = app;
  const FACES = { mono: '"Courier New", Courier, monospace', serif: '"Times New Roman", Times, serif', sans: 'Arial, Helvetica, sans-serif' };
  const canvas = $('sheet');
  const pen = canvas.getContext('2d');
  const dark = matchMedia('(prefers-color-scheme: dark)');

  let on = store.get('schema') === true;
  let doc = null;      // { id, pdf, pages: textes par page, names: Map, busy, error }
  let page = 0;
  let view = { x: 0, y: 0, k: 1 };
  let drawn = null;    // la page prête à dessiner
  let shown = null;    // la sélection déjà suivie
  let found = { text: '', hits: [], at: 0 };
  let ticket = 0;

  // ------------------------------------------------------------- le fichier

  const usable = () => !!(state.board && !document.body.classList.contains('empty'));
  function forget() {
    ticket++;
    doc = null;
    drawn = null;
    shown = null;
    found = { text: '', hits: [], at: 0 };
  }
  // Ouvre le schéma gardé avec la carte, puis relève les noms de toutes ses pages sans bloquer.
  async function load() {
    const { board } = state;
    if (!board || (doc && doc.id === board.id)) return;
    forget();
    const mine = ticket;
    doc = { id: board.id, pdf: null, pages: [], names: new Map(), busy: true, error: '' };
    const here = doc;
    page = 0;
    render();
    try {
      const bytes = await app.planBytes(board.id);
      if (mine !== ticket) return;
      if (!bytes) { here.busy = false; render(); return; }
      here.pdf = SondePlan.open(bytes);
    } catch (e) {
      if (mine !== ticket) return;
      if (!(e instanceof SondeParsers.BoardError)) console.error(e);
      Object.assign(here, { busy: false, error: e instanceof SondeParsers.BoardError ? e.message : 'Ce PDF n’a pas pu être relu.' });
      render();
      return;
    }
    turnTo(0);
    let since = performance.now();
    for (let n = 0; n < here.pdf.pages; n++) {
      let texts = [];
      try { texts = here.pdf.texts(n); } catch (e) { console.error(e); }
      here.pages.push(texts);
      for (const x of SondePlan.named(board, texts)) {
        const key = x.kind + ':' + x.name;
        if (!here.names.has(key)) here.names.set(key, []);
        here.names.get(key).push(Object.assign(x, { page: n }));
      }
      if (performance.now() - since < 24) continue;
      await new Promise((ok) => setTimeout(ok));
      if (mine !== ticket) return;
      since = performance.now();
    }
    here.busy = false;
    shown = null;
    follow();
    render();
    app.refresh();
  }

  // ------------------------------------------------------------- la page

  const T = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
  // Du repère du PDF (origine en bas, page parfois couchée) à la feuille vue droite.
  function upright([x0, y0, x1, y1], turn) {
    if (turn === 1) return [0, 1, 1, 0, -y0, -x0];
    if (turn === 2) return [-1, 0, 0, 1, x1, -y0];
    if (turn === 3) return [0, -1, -1, 0, y1, x1];
    return [1, 0, 0, -1, -x0, y1];
  }

  // En thème sombre la feuille est sombre : chaque couleur garde sa teinte, pas sa clarté.
  const shades = new Map();
  function shade(hex) {
    if (!dark.matches) return hex;
    if (!shades.has(hex)) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const flip = 255 - (Math.max(r, g, b) + Math.min(r, g, b));
      // Le noir pur devient un gris clair, le blanc devient la feuille.
      const at = (v) => Math.round(36 + ((v + flip) / 255) * (222 - 36));
      shades.set(hex, `rgb(${at(r)} ${at(g)} ${at(b)})`);
    }
    return shades.get(hex);
  }

  // Les tracés de même aspect qui se suivent sont réunis : la page se redessine bien plus vite.
  function prepare(n) {
    const sheet = doc.pdf.sheet(n);
    const [x0, y0, x1, y1] = sheet.box;
    const items = [];
    let last = null;
    let run = 0;
    for (const it of sheet.items) {
      if (it.t !== undefined) {
        items.push(it);
        last = null;
        continue;
      }
      const alike = last && last.fill === it.fill && last.line === it.line && last.w === it.w && !it.fill && run < 400;
      if (!alike) {
        last = { path: new Path2D(), fill: it.fill, line: it.line, w: it.w };
        items.push(last);
        run = 0;
      }
      run++;
      const { d } = it;
      for (let i = 0; i < d.length;) {
        const op = d[i++];
        if (op === 0) last.path.moveTo(d[i++], d[i++]);
        else if (op === 1) last.path.lineTo(d[i++], d[i++]);
        else if (op === 2) last.path.bezierCurveTo(d[i++], d[i++], d[i++], d[i++], d[i++], d[i++]);
        else last.path.closePath();
      }
    }
    const flat = sheet.turn % 2 === 1;
    return { n, items, m: upright(sheet.box, sheet.turn), w: flat ? y1 - y0 : x1 - x0, h: flat ? x1 - x0 : y1 - y0 };
  }

  const size = () => { const r = canvas.getBoundingClientRect(); return [r.width || 1, r.height || 1]; };
  function whole() {
    if (!drawn) return;
    const [w, t] = size();
    const k = Math.min((w - 24) / drawn.w, (t - 24) / drawn.h);
    view = { k, x: (w - drawn.w * k) / 2, y: (t - drawn.h * k) / 2 };
    paint();
  }
  function turnTo(n, keep) {
    if (!doc || !doc.pdf) return;
    page = Math.max(0, Math.min(n, doc.pdf.pages - 1));
    try {
      drawn = prepare(page);
    } catch (e) {
      console.error(e);
      drawn = null;
    }
    if (!keep) whole();
    render();
    paint();
  }

  const across = new Map();
  let queued = false;
  function paint() {
    if (queued || !on) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; if (on) draw(); });
  }
  function draw() {
    const [w, t] = size();
    const dpr = window.devicePixelRatio || 1;
    const [W, H] = [Math.max(1, Math.round(w * dpr)), Math.max(1, Math.round(t * dpr))];
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, W, H);
    if (!drawn) return;
    pen.save();
    const { k, x, y } = view;
    pen.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);
    pen.fillStyle = shade('#ffffff');
    pen.beginPath();
    pen.rect(0, 0, drawn.w, drawn.h);
    pen.fill();
    pen.clip(); // ce qui déborde de la feuille ne s'imprimerait pas non plus
    marks('under');
    const base = mul(drawn.m, [dpr * k, 0, 0, dpr * k, dpr * x, dpr * y]);
    pen.lineCap = pen.lineJoin = 'round';
    const thin = 0.75 / k;
    for (const it of drawn.items) {
      if (it.path) {
        pen.setTransform(...base);
        if (it.fill) { pen.fillStyle = shade(it.fill); pen.fill(it.path); }
        if (it.line) { pen.strokeStyle = shade(it.line); pen.lineWidth = Math.max(it.w, thin); pen.stroke(it.path); }
        continue;
      }
      const m = mul(it.m, base);
      const tall = Math.hypot(m[2], m[3]) * it.size;
      if (tall < 1.6) continue; // illisible à cette taille
      const [px, py] = [m[4], m[5]];
      if (px < -W || px > 2 * W || py < -H || py > 2 * H) continue;
      const face = it.face.replace(/mono|serif|sans/, '');
      const font = face + '100px ' + FACES[(/mono|serif/.exec(it.face) || ['sans'])[0]];
      pen.font = font;
      const key = font + it.t;
      if (!across.has(key)) { if (across.size > 20000) across.clear(); across.set(key, pen.measureText(it.t).width || 1); }
      // La police de l'écran n'a pas les largeurs du PDF : le mot est étiré à sa vraie longueur.
      pen.setTransform(...mul([it.w / across.get(key), 0, 0, -it.size / 100, 0, 0], m));
      pen.fillStyle = shade(it.fill);
      pen.fillText(it.t, 0, 0);
    }
    pen.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);
    marks('over');
    pen.restore();
  }

  // Le cadre d'un nom sur la feuille droite : [gauche, haut, droite, bas].
  function frame(e) {
    const a = [e.x, e.y];
    const along = [[1, 0], [0, 1], [-1, 0], [0, -1]][e.turn] || [1, 0];
    const up = [-along[1], along[0]];
    const all = [-e.s * 0.15, e.w + e.s * 0.15].flatMap((s) => [-e.s * 0.28, e.s * 0.95].map((t) => T(drawn.m, a[0] + along[0] * s + up[0] * t, a[1] + along[1] * s + up[1] * t)));
    const xs = all.map((p) => p[0]);
    const ys = all.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  const placesOf = (kind, thing) => (thing && doc && doc.names.get(kind + ':' + thing.name)) || [];
  // La ligne choisie est surlignée partout où elle passe, la pièce est encadrée.
  function marks(when) {
    const css = getComputedStyle(document.documentElement);
    const { part, net } = state.sel;
    if (when === 'under') {
      pen.fillStyle = css.getPropertyValue('--sheet-net');
      for (const e of placesOf('net', net)) if (e.page === page) { const [a, b, c, d] = frame(e); pen.fillRect(a, b, c - a, d - b); }
      pen.fillStyle = css.getPropertyValue('--sheet-find');
      for (const [i, e] of found.hits.entries()) if (e.page === page) { const [a, b, c, d] = frame(e); pen.globalAlpha = i === found.at ? 1 : 0.45; pen.fillRect(a, b, c - a, d - b); }
      pen.globalAlpha = 1;
      return;
    }
    pen.strokeStyle = css.getPropertyValue('--lead');
    pen.lineWidth = 2 / view.k;
    for (const e of placesOf('part', part)) if (e.page === page) { const [a, b, c, d] = frame(e); const g = 3 / view.k; pen.strokeRect(a - g, b - g, c - a + 2 * g, d - b + 2 * g); }
  }

  // ------------------------------------------------------- suivre la carte

  // Le meilleur endroit : celui que le schéma donne pour la pièce, sinon la page déjà ouverte.
  function best(list, thing) {
    const wanted = thing.spec && thing.spec.page ? thing.spec.page - 1 : -1;
    return list.find((e) => e.page === wanted) || list.find((e) => e.page === page) || list[0];
  }
  function follow() {
    const { part, net } = state.sel;
    if (!on || !doc || !doc.pdf || (shown && shown.part === part && shown.net === net)) return;
    const first = !shown || shown.part !== part;
    shown = { part, net };
    const list = (part && first && placesOf('part', part).length ? placesOf('part', part) : null) || (!part || !first ? placesOf('net', net) : []);
    if (list.length) goTo(best(list, part && first ? part : {}), !part && list.some((e) => e.page === page));
    else paint();
  }
  // Montre un endroit. Déjà bien visible, la page ne bouge pas.
  function goTo(e, still) {
    if (e.page !== page || !drawn) turnTo(e.page);
    if (!drawn) return;
    const [w, t] = size();
    const [a, b, c, d] = frame(e);
    const seen = view.x + a * view.k > 30 && view.x + c * view.k < w - 30 && view.y + b * view.k > 30 && view.y + d * view.k < t - 30;
    const tall = Math.max(4, Math.min(c - a, d - b)) * view.k;
    if (!(still && seen) && !(seen && tall >= 9)) {
      const k = Math.min(6, Math.max(view.k, 15 / Math.max(4, Math.min(c - a, d - b))));
      view = { k, x: w / 2 - ((a + c) / 2) * k, y: t / 2 - ((b + d) / 2) * k };
    }
    paint();
    render();
  }

  // Ce que dit le panneau d'une pièce ou d'une ligne : ses pages, à cliquer.
  function links(kind, thing) {
    if (!doc || doc.id !== state.board.id || !doc.pdf) return state.board.planned ? h('p', {}, app.link(kind === 'part' && thing.spec && thing.spec.page ? `Voir page ${thing.spec.page} du schéma` : 'Voir dans le schéma', () => toggle(true))) : null;
    const list = placesOf(kind, thing);
    if (!list.length) return null;
    const pages = [...new Set(list.map((e) => e.page))];
    const first = best(list, thing).page;
    pages.sort((a, b) => (b === first) - (a === first) || a - b);
    const go = (n) => () => { if (!on) toggle(true); goTo(list.find((e) => e.page === n)); };
    return h('p', { class: 'pages' }, pages.length > 1 ? 'Dans le schéma, pages ' : 'Dans le schéma, page ',
      pages.slice(0, 12).flatMap((n, i, all) => [h('span', {}, app.link(String(n + 1), go(n)), i < all.length - 1 ? ',' : pages.length > 12 ? '' : '.'), ' ']), pages.length > 12 ? `et ${pages.length - 12} de plus.` : '');
  }

  // ------------------------------------------------------------ recherche

  function search(text, step) {
    const word = text.trim().toUpperCase();
    if (word !== found.text) {
      const hits = [];
      if (word.length > 1 && doc) {
        doc.pages.forEach((texts, n) => {
          for (const t of texts) {
            const at = t.t.toUpperCase().indexOf(word);
            if (at < 0) continue;
            const from = (t.w * at) / t.t.length;
            const [x, y] = [[t.x + from, t.y], [-t.y, t.x + from], [-t.x - from, -t.y], [t.y, -t.x - from]][t.turn];
            hits.push({ page: n, x, y, s: t.s, w: (t.w * word.length) / t.t.length, turn: t.turn });
          }
        });
      }
      const next = hits.findIndex((e) => e.page >= page);
      found = { text: word, hits, at: Math.max(0, next) };
    } else if (found.hits.length) found.at = (found.at + step + found.hits.length) % found.hits.length;
    if (found.hits.length) goTo(found.hits[found.at]);
    paint();
    render();
  }

  // --------------------------------------------------------- la souris

  function under(px, py) {
    if (!drawn || !doc) return null;
    const [x, y] = [(px - view.x) / view.k, (py - view.y) / view.k];
    const slack = 3 / view.k;
    let hit = null;
    for (const e of nearby()) {
      const [a, b, c, d] = e.at;
      if (x < a - slack || x > c + slack || y < b - slack || y > d + slack) continue;
      const far = Math.hypot(x - (a + c) / 2, y - (b + d) / 2);
      if (!hit || far < hit.far) hit = { e, far };
    }
    return hit && hit.e;
  }
  let near = { page: -1, size: -1, list: [] };
  function nearby() {
    if (near.page !== page || near.doc !== doc || near.size !== doc.names.size) {
      const list = [];
      for (const all of doc.names.values()) for (const e of all) if (e.page === page) list.push(Object.assign({ at: frame(e) }, e));
      near = { page, doc, size: doc.names.size, list };
    }
    return near.list;
  }
  function choose(e) {
    const { board } = state;
    const thing = e.kind === 'part' ? board.partByName.get(e.name) : app.findNet(e.name);
    if (!thing) return;
    shown = { part: e.kind === 'part' ? thing : null, net: e.kind === 'net' ? thing : null };
    app.select(e.kind === 'part' ? { part: thing } : { net: thing });
    paint();
  }
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 1 || !drawn) return;
    drag = { from: local(e), view: Object.assign({}, view), moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = local(e);
    if (!drag) { canvas.classList.toggle('target', !!under(x, y)); return; }
    const [dx, dy] = [x - drag.from[0], y - drag.from[1]];
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    canvas.classList.add('dragging');
    view = { k: drag.view.k, x: drag.view.x + dx, y: drag.view.y + dy };
    paint();
  });
  const drop = (e) => {
    if (!drag) return;
    const still = !drag.moved;
    drag = null;
    canvas.classList.remove('dragging');
    if (still && e.type === 'pointerup') { const hit = under(...local(e)); if (hit) choose(hit); }
  };
  canvas.addEventListener('pointerup', drop);
  canvas.addEventListener('pointercancel', drop);
  canvas.addEventListener('dblclick', (e) => { if (!under(...local(e))) whole(); });
  function zoom(px, py, by) {
    if (!drawn) return;
    const [w, t] = size();
    const least = Math.min((w - 24) / drawn.w, (t - 24) / drawn.h) * 0.6;
    const k = Math.max(least, Math.min(40, view.k * by));
    const f = k / view.k;
    view = { k, x: px - (px - view.x) * f, y: py - (py - view.y) * f };
    paint();
  }
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const step = e.deltaY * (e.deltaMode === 1 ? 33 : 1);
    zoom(...local(e), Math.exp(-Math.max(-300, Math.min(300, step)) * 0.0016));
  }, { passive: false });
  dark.addEventListener('change', paint);

  // La poignée entre les deux vues.
  const grip = $('sheet-grip');
  const share = (v) => { $('main').style.setProperty('--sheet', v + 'fr'); $('main').style.setProperty('--board', 1 - v + 'fr'); };
  share(Math.max(0.2, Math.min(0.8, +store.get('partage') || 0.5)));
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const a = $('stage').getBoundingClientRect();
    const b = $('paper').getBoundingClientRect();
    const move = (m) => {
      const v = Math.max(0.2, Math.min(0.8, (b.right - m.clientX) / (b.right - a.left)));
      share(v);
      store.set('partage', v);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', () => grip.removeEventListener('pointermove', move), { once: true });
  });
  grip.addEventListener('dblclick', () => { share(0.5); store.set('partage', 0.5); });
  new ResizeObserver(() => { if (on && drawn) { if (view.k <= 0 || !Number.isFinite(view.k)) whole(); paint(); } }).observe($('paper'));

  // -------------------------------------------------------- la barre

  const bar = $('sheet-bar');
  const number = h('input', { type: 'text', inputMode: 'numeric', id: 'sheet-page', 'aria-label': 'Page du schéma', onchange: (e) => { const n = parseInt(e.target.value, 10); if (n) turnTo(n - 1); else render(); }, onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); } });
  const total = h('span', { class: 'quiet' });
  const back = h('button', { type: 'button', title: 'Page précédente', 'aria-label': 'Page précédente', onclick: () => turnTo(page - 1, true) }, '‹');
  const next = h('button', { type: 'button', title: 'Page suivante', 'aria-label': 'Page suivante', onclick: () => turnTo(page + 1, true) }, '›');
  const word = h('input', { type: 'search', id: 'sheet-search', placeholder: 'Chercher dans le schéma', 'aria-label': 'Chercher dans le schéma', autocomplete: 'off', spellcheck: false, oninput: (e) => { if (!e.target.value) search('', 0); }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); search(e.target.value, e.shiftKey ? -1 : 1); } } });
  const count = h('span', { class: 'quiet', role: 'status' });
  bar.append(back, number, total, next, word, count, h('button', { type: 'button', onclick: whole }, 'Page entière'), h('button', { type: 'button', onclick: () => toggle(false) }, 'Fermer'));

  function render() {
    const open = on && usable();
    document.body.classList.toggle('with-sheet', open);
    $('paper').hidden = !open;
    $('sheets').setAttribute('aria-pressed', String(on));
    if (!open) return;
    const ready = !!(doc && doc.pdf);
    bar.hidden = !ready;
    if (ready) {
      if (document.activeElement !== number) number.value = String(page + 1);
      total.textContent = 'sur ' + doc.pdf.pages;
      back.disabled = page === 0;
      next.disabled = page === doc.pdf.pages - 1;
      count.textContent = !found.text ? (doc.busy ? 'Lecture des noms…' : '') : found.text.length < 2 ? 'Deux lettres au moins' : found.hits.length ? `${found.at + 1} sur ${found.hits.length}` : 'Rien trouvé';
    }
    const empty = $('sheet-empty');
    empty.hidden = ready;
    if (ready || !doc) return;
    empty.replaceChildren(...(doc.busy ? [h('p', {}, 'Ouverture du schéma…')] : [
      h('p', {}, doc.error || (state.board.planned ? 'Le schéma de cette carte a été lu, mais son PDF n’est pas gardé ici. Choisis-le une fois : M9T le gardera.' : 'Aucun schéma pour cette carte. Choisis son PDF : M9T le lira et le gardera avec elle.')),
      h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => app.pick('.pdf', app.openFile) }, 'Choisir le PDF du schéma'), h('button', { type: 'button', onclick: () => toggle(false) }, 'Fermer')),
    ]));
  }
  function toggle(want) {
    on = want === undefined ? !on : want;
    store.set('schema', on);
    render();
    if (!on) return;
    if (!doc || !state.board || doc.id !== state.board.id) load();
    else { shown = null; if (drawn && !(view.k > 0)) whole(); follow(); paint(); }
  }
  // Appelé à chaque changement de la page : carte ouverte, choix, retour à l'accueil.
  function sync() {
    if (on && usable() && (!doc || doc.id !== state.board.id)) { load(); return; }
    if (document.body.classList.contains('with-sheet') !== (on && usable())) render();
    if (!on || !usable()) return;
    if (!doc.pdf) render(); // la carte vient peut-être de retrouver ce que son schéma lui avait appris
    follow();
    paint();
  }
  // Un nouveau PDF vient d'être associé à la carte ouverte.
  function renew() {
    forget();
    if (on) load();
  }

  return { toggle, sync, renew, links, goTo, turnTo, search, whole, forget, isOpen: () => on, at: () => ({ page, view, doc, found, drawn, shown }), under, frame };
};
