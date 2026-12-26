/* Essaie la vraie page dist/Sonde.html dans un navigateur : rejoue un clic sur chaque
 * broche, contrôle que tout ce qui est dessiné repose sur une donnée du fichier, puis
 * appuie sur les boutons. Les cartes sont celles de tests/fixtures, toutes inventées.
 *
 *   python3 -m http.server 8765 --bind 127.0.0.1
 *   puis ouvrir http://127.0.0.1:8765/tests/page.html
 *
 * Les réglages de Sonde déjà enregistrés à cette adresse sont remis en place à la fin.
 */
window.boot = async () => {
  let html = await (await fetch('../dist/Sonde.html', { cache: 'no-store' })).text();
  const end = html.lastIndexOf('})();');
  html = html.slice(0, end) + "window.__s={state,select,apply,draw,hit,toWorld,matrix,openBytes,fit,refresh,goBack,flip,rotate,zoomAt,viewNow,INK,ctx,canvas,onSide,size:()=>[width,height],relayout,toPin,toNet,toPart};\n" + html.slice(end);
  if (document.getElementById('app')) document.getElementById('app').remove();
  const f = document.createElement('iframe');
  f.id = 'app';
  document.body.append(f);
  window.errors = [];
  await new Promise((ok) => { f.onload = ok; f.srcdoc = html; });
  f.contentWindow.addEventListener('error', (e) => errors.push(e.message + ' ' + e.lineno));
  f.contentWindow.addEventListener('unhandledrejection', (e) => errors.push('promesse ' + (e.reason && e.reason.message)));
  window.W = f.contentWindow;
  // Certains navigateurs arrêtent les animations d'une page masquée : on les rythme nous-mêmes.
  W.requestAnimationFrame = (step) => W.setTimeout(() => step(W.performance.now()), 16);
  W.cancelAnimationFrame = (n) => W.clearTimeout(n);
  window.A = W.__s;
  return !!A;
};
window.openPath = async (path) => {
  const b = new Uint8Array(await (await fetch(path, { cache: 'no-store' })).arrayBuffer());
  A.openBytes(W.Uint8Array.from(b), path.split('/').pop());
  return A.state.board;
};
window.audit = (every, ghost) => {
  const { state, ctx, INK } = A;
  const b = state.board;
  const G = W.SondeGeo;
  const log = [];
  let path = [];
  const saved = {};
  const wrap = (n, fn) => { saved[n] = ctx[n]; ctx[n] = function (...a) { fn(...a); return saved[n].apply(ctx, a); }; };
  wrap('beginPath', () => { path = []; });
  wrap('moveTo', (x, y) => path.push([[x, y]]));
  wrap('lineTo', (x, y) => path.length && path[path.length - 1].push([x, y]));
  wrap('arc', (x, y, r) => { if (!path.length) path.push([]); path[path.length - 1].arc = (path[path.length - 1].arc || []).concat([[x, y, r]]); });
  const dash = () => ctx.getLineDash().length > 0;
  wrap('fill', (p) => { if (!(p instanceof W.Path2D)) log.push({ op: 'fill', c: ctx.fillStyle, path }); });
  wrap('stroke', (p) => { if (!(p instanceof W.Path2D)) log.push({ op: 'stroke', c: ctx.strokeStyle, w: ctx.lineWidth, dash: dash(), path }); });
  const res = { clics: 0, points: 0, vides: 0, liens: 0, liensVides: 0, anneaux: 0, anneauxVides: 0, pistes: 0, pistesFausses: 0, touche: 0, rates: [], ex: [], ms: 0 };
  const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const grid = new Map();
  const key = (x, y) => Math.floor(x / 20) + ',' + Math.floor(y / 20);
  for (const p of b.pins) { const k = key(p.x, p.y); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
  const near = (x, y, ok, tol) => { const i = Math.floor(x / 20), j = Math.floor(y / 20); for (let a = -4; a <= 4; a++) for (let c = -4; c <= 4; c++) for (const p of grid.get((i + a) + ',' + (j + c)) || []) if (ok(p) && (Math.hypot(p.x - x, p.y - y) <= tol || G.distance(p, x, y) <= tol)) return p; return null; };
  state.ghost = !!ghost;
  state.links = true;
  const T0 = performance.now();
  for (let i = 0; i < b.pins.length; i += every) {
    const pin = b.pins[i];
    const side = pin.side === 'O' ? (rnd() < 0.5 ? 'T' : 'B') : pin.side;
    state.view.side = b.flat ? 'T' : side;
    state.view.rot = Math.floor(rnd() * 4);
    state.view.x = pin.x + (rnd() - 0.5) * 200;
    state.view.y = pin.y + (rnd() - 0.5) * 200;
    state.view.scale = Math.pow(10, -1.3 + rnd() * 1.9);
    const vis = (p) => b.flat || p.side === 'O' || p.side === state.view.side;
    // Le clic, au centre exact de la broche
    const [sx, sy] = G.toScreen(A.matrix(), pin.x + (pin.pad ? pin.pad.dx : 0), pin.y + (pin.pad ? pin.pad.dy : 0));
    const [w, h] = A.size();
    if (sx > 0 && sy > 0 && sx < w && sy < h && pin.r * state.view.scale > 2.5) {
      const got = A.hit(sx, sy, 3);
      res.touche++;
      if (!got || got.pin !== pin) { const q = got && got.pin; if (!q || Math.hypot(q.x - pin.x, q.y - pin.y) > 1.5 && !(q.net === pin.net && G.distance(q, pin.x, pin.y) <= 0)) res.rates.push([pin.part && pin.part.name, pin.num, pin.net.name, q ? [q.part && q.part.name, q.num, q.net.name] : null]); }
    }
    state.sel = { pin, part: pin.part, net: pin.net };
    log.length = 0;
    A.draw();
    res.clics++;
    const net = pin.net;
    const okNear = (p) => vis(p) && p.net === net;
    const centre = (s) => s.arc ? [s.arc.reduce((t, a) => t + a[0], 0) / s.arc.length, s.arc.reduce((t, a) => t + a[1], 0) / s.arc.length] : [s.reduce((t, a) => t + a[0], 0) / s.length, s.reduce((t, a) => t + a[1], 0) / s.length];
    for (const o of log) {
      if (o.op === 'fill' && o.c === INK.lead) for (const s of o.path) { const [x, y] = centre(s); if (x === 0 && y === 0) continue; res.points++; if (!near(x, y, okNear, 1)) { res.vides++; if (res.ex.length < 5) res.ex.push(['point', net.name, x, y, side]); } }
      if (o.op === 'stroke' && o.c === INK.link && o.dash) for (const s of o.path) for (const [x, y] of s) { res.liens++; if (!near(x, y, ghost ? (p) => p.net === net : okNear, 1)) { res.liensVides++; if (res.ex.length < 5) res.ex.push(['lien', net.name, x, y, side]); } }
      if (o.op === 'stroke' && o.c === INK.lead && !o.dash && net.traces.length) for (const s of o.path) for (const [x, y] of s) {
        res.pistes++;
        // Bout de piste en surface : une pastille visible, un via, ou une autre piste du même net.
        let ok = near(x, y, okNear, 2);
        if (!ok) for (let k = 0; !ok && k < net.vias.length; k += 3) ok = Math.hypot(net.vias[k] - x, net.vias[k + 1] - y) < 14;
        if (!ok) { let c = 0; for (let k = 0; k < net.traces.length; k += 6) for (const q of [0, 2]) if (Math.hypot(net.traces[k + q] - x, net.traces[k + q + 1] - y) < 3) c++; ok = c > 1; }
        if (!ok) { res.pistesFausses++; if (res.ex.length < 5) res.ex.push(['piste', net.name, x, y, side]); }
      }
    }
    // Anneau de la broche choisie : dernier trait blanc de 2,5 px
    const px = 1 / state.view.scale;
    for (const o of log) if (o.op === 'stroke' && o.c === INK.white && Math.abs(o.w / (2.5 * px) - 1) < 1e-3) for (const s of o.path) { const [x, y] = centre(s); res.anneaux++; if (!near(x, y, (p) => p === pin, 1)) { res.anneauxVides++; if (res.ex.length < 5) res.ex.push(['anneau', net.name, x, y, side]); } }
  }
  res.ms = Math.round(performance.now() - T0);
  for (const n in saved) delete ctx[n];
  res.nbRates = res.rates.length; res.rates = res.rates.slice(0, 6);
  return res;
};
window.boutons = async (say) => {
  const out = { push: say };
  const D = () => W.document;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ok = (name, cond, more) => out.push((cond ? 'ok   ' : 'RATÉ ') + name + (cond ? '' : ' : ' + JSON.stringify(more)));
  const btn = (text, root) => [...(root || D()).querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(text) && b.offsetParent !== null);
  const canvas = D().getElementById('canvas');
  const press = (x, y) => { const r = canvas.getBoundingClientRect(); const o = { clientX: r.left + x, clientY: r.top + y, pointerId: 5, button: 0, buttons: 1, bubbles: true, pointerType: 'mouse' }; canvas.setPointerCapture = () => {}; canvas.dispatchEvent(new W.PointerEvent('pointerdown', o)); canvas.dispatchEvent(new W.PointerEvent('pointerup', { ...o, buttons: 0 })); };
  const key = (k) => D().body.dispatchEvent(new W.KeyboardEvent('keydown', { key: k, bubbles: true }));
  const scr = (p) => W.SondeGeo.toScreen(A.matrix(), p.x + (p.pad ? p.pad.dx : 0), p.y + (p.pad ? p.pad.dy : 0));
  const text = (id) => D().getElementById(id).innerText;
  const { state } = A;

  let b = await openPath('fixtures/pack.pcb');
  await wait(400);
  // Une ligne présente sur les deux faces
  const net = b.nets.find((n) => n.kind === 'sig' && n.pins.some((p) => p.side === 'T' && p.part) && n.pins.some((p) => p.side === 'B')) || b.nets.find((n) => n.kind === 'pwr' && n.pins.some((p) => p.side === 'T') && n.pins.some((p) => p.side === 'B'));
  const pin = net.pins.find((p) => p.side === 'T');
  state.view.side = 'T'; Object.assign(state.view, { x: pin.x, y: pin.y, scale: 1.2 });
  A.draw();
  press(...scr(pin));
  ok('clic sur une broche', state.sel.pin === pin, [pin.part.name, pin.num, state.sel.pin && state.sel.pin.part.name]);
  ok('la légende compte les deux faces', /sur cette face/.test(text('legend')) && /sur l’autre face/.test(text('legend')), text('legend'));
  ok('la légende explique la piste', /piste en surface/.test(text('legend')), text('legend'));
  btn('Montrer', D().getElementById('legend')).click();
  ok('« Montrer » affiche l’autre face', state.ghost === true && !!btn('Masquer', D().getElementById('legend')));
  btn('Masquer', D().getElementById('legend')).click();
  btn('Retourner', D().getElementById('legend')).click();
  ok('« Retourner » change de face', state.view.side === 'B', state.view.side);
  await wait(400);

  // Retour : sélection et vue
  A.select({}, true);
  state.view.side = 'T'; Object.assign(state.view, { x: pin.x, y: pin.y, scale: 0.7, rot: 1 }); A.refresh();
  const before = JSON.stringify(A.viewNow());
  const other = b.parts.find((p) => p.side === 'B' && p !== pin.part);
  A.toPart(other);
  await wait(400);
  ok('aller à un composant de l’autre face la retourne', state.view.side === 'B' && state.sel.part === other);
  btn('Retour', D().getElementById('inspector')).click();
  await wait(400);
  ok('« Retour » ramène la vue exacte', JSON.stringify(A.viewNow()) === before, [before, JSON.stringify(A.viewNow())]);
  state.view.rot = 0;

  // Rapport
  A.select({}, true);
  btn('Voir le rapport').click();
  ok('rapport ouvert', /Vérification/.test(text('inspector')) && /Contrôles sans anomalie/.test(text('inspector')), text('inspector').slice(0, 200));
  key('Escape');
  ok('Échap ferme le rapport', state.panel === '');

  // Affichage
  const pinsDrawn = () => { let n = 0; const f = A.ctx.fill; A.ctx.fill = function (...a) { n++; return f.apply(this, a); }; A.draw(); delete A.ctx.fill; return n; };
  pinsDrawn();
  D().getElementById('show').click();
  const boxes = [...D().querySelectorAll('#display input[type=checkbox]')];
  const chips = boxes.find((c) => /Puces/.test(c.parentElement.textContent));
  chips.click();
  const chip = b.parts.find((p) => W.SondeBoard.family(p) === 'u' && p.side === 'T');
  Object.assign(state.view, { x: chip.pins[0].x, y: chip.pins[0].y, side: 'T' });
  ok('puces masquées : plus cliquables', !(() => { const h = A.hit(...scr(chip.pins[0]), 3); return h && h.part === chip; })());
  chips.click();
  ok('puces réaffichées', (() => { const h = A.hit(...scr(chip.pins[0]), 3); return h && h.part === chip; })());
  const range = D().querySelector('#display input[type=range]');
  range.value = 80; range.dispatchEvent(new W.Event('input', { bubbles: true }));
  ok('transparence réglable', state.opacity === 0.8 && state.ghost === true, state.opacity);
  key('Escape');
  ok('Échap ferme le menu', D().getElementById('display').hidden === true);
  state.ghost = false;

  // Favori
  A.toPart(chip);
  btn('Favori').click();
  ok('favori enregistré', state.data.stars.length === 1 && btn('Favori').getAttribute('aria-pressed') === 'true');
  A.select({}, true);
  ok('favori dans la vue d’ensemble', new RegExp('Favoris[\\s\\S]*' + chip.name).test(text('inspector')));

  // Note
  await wait(400);
  btn('Poser une note').click();
  press(120, 90);
  const dlg = D().querySelector('dialog[open]');
  ok('note : la fenêtre s’ouvre', !!dlg);
  dlg.querySelector('input').value = 'Court-circuit <b>ici</b>';
  btn('Poser la note', dlg).click();
  await wait(50);
  ok('note enregistrée, texte intact', state.data.spots.length === 1 && text('inspector').includes('Court-circuit <b>ici</b>'), state.data.spots);
  const spot = state.data.spots[0];
  ok('note à l’endroit du clic', Math.hypot(...W.SondeGeo.toScreen(A.matrix(), spot.x, spot.y).map((v, i) => v - [120, 90][i])) < 0.01);

  // Mode développeur
  key('d');
  ok('mode développeur ouvert', D().getElementById('dev').hidden === false);
  A.select({ pin, part: pin.part, net: pin.net }, true);
  ok('données brutes d’une broche', /Dans le fichier/.test(text('inspector')) && /Erreur aller-retour/.test(text('inspector')), text('inspector').slice(-300));
  key('d');

  // Mini-carte
  Object.assign(state.view, { scale: 1, x: b.bounds.x0 + 200, y: b.bounds.y0 + 200, side: 'T', rot: 0 }); A.draw();
  const map = D().getElementById('map');
  ok('mini-carte visible de près', map.hidden === false);
  map.setPointerCapture = () => {};
  const mr = map.getBoundingClientRect();
  map.dispatchEvent(new W.PointerEvent('pointerdown', { clientX: mr.left + mr.width / 2, clientY: mr.top + mr.height / 2, pointerId: 6, buttons: 1, bubbles: true }));
  ok('mini-carte : clic au milieu = milieu de la carte', Math.hypot(state.view.x - (b.bounds.x0 + b.bounds.x1) / 2, state.view.y - (b.bounds.y0 + b.bounds.y1) / 2) < 2, state.view);
  A.fit();
  for (let k = 0; k < 50 && !map.hidden; k++) await wait(100);
  ok('mini-carte cachée quand tout est visible', map.hidden === true);

  // Tout est retrouvé après réouverture
  b = await openPath('fixtures/pack.pcb');
  await wait(300);
  ok('favoris et notes retrouvés', state.data.stars.length === 1 && state.data.spots.length === 1);
  [...D().querySelectorAll('button')].find((x) => x.textContent === 'Retirer').click();
  ok('note retirée', state.data.spots.length === 0);

  // Broche non connectée
  const free = b.pins.find((p) => p.net.kind === 'nc' && p.side === 'T' && p.part);
  A.toPin(free);
  ok('broche non connectée : seule', /ne relie cette broche à aucune autre/.test(text('inspector')) && /^1 broche/.test(text('legend').replace(/^[^\d]*/, '')), text('legend'));

  // Miroir et échange
  await wait(300);
  A.select({}, true);
  const x0 = b.partByName.get(chip.name).pins[0].x;
  btn('Retourner en miroir').click();
  await wait(300);
  ok('retourner en miroir', state.board.turned === true && Math.abs(state.board.partByName.get(chip.name).pins[0].x - x0) > 1, [state.board.turned]);
  btn('Retourner en miroir').click();
  await wait(300);
  ok('miroir annulé', state.board.turned === false && Math.abs(state.board.partByName.get(chip.name).pins[0].x - x0) < 0.01);

  // Densité d'écran modifiée en cours de route (passage sur un autre écran)
  Object.defineProperty(W, 'devicePixelRatio', { value: 1.25, configurable: true });
  A.draw();
  const [w, h] = A.size();
  ok('changement d’écran suivi', Math.abs(canvas.width - w * 1.25) <= 1 && Math.abs(canvas.height - h * 1.25) <= 1, [canvas.width, w]);
  delete W.devicePixelRatio;
  // Carte PADS : une ligne à deux noms, sur les deux faces, sans tracé dans le fichier
  b = await openPath('fixtures/pads-flat.pcb');
  await wait(300);
  const search = D().getElementById('search');
  search.value = 'reset_l';
  search.dispatchEvent(new W.Event('input', { bubbles: true }));
  [...D().getElementById('tabs').children].find((t) => t.dataset.tab === 'nets').click();
  await wait(300);
  const found = [...D().querySelectorAll('#list .item b')].map((x) => x.textContent);
  ok('recherche : le nom exact d’abord', found.join(' ') === 'USB_RST/RESET_L RESET_L_BUF', found);
  A.toNet(b.nets.find((n) => n.name === 'USB_RST/RESET_L'));
  await wait(300);
  ok('tracé absent du fichier : c’est écrit', /tracé réel absent du fichier/.test(text('legend')) && /sur l’autre face/.test(text('legend')), text('legend'));
  search.value = '';
  search.dispatchEvent(new W.Event('input', { bubbles: true }));
  // Plusieurs .asc déposés ensemble
  const bdv = await (await fetch('fixtures/plain.bdv')).text();
  const cut = bdv.split(/<<(\w+)\.asc>>\r?\n/);
  const files = [['nails.asc', 'Test Fixture Nails\r\n' + cut[6]], ['pins.asc', 'Part Pins List\r\n' + cut[4]], ['format.asc', 'Board Outline Contour\r\n' + cut[2]]];
  const dt = new W.DataTransfer();
  for (const [n, s] of files) dt.items.add(new W.File([s], n));
  W.dispatchEvent(new W.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  await wait(500);
  ok('trois .asc déposés ensemble', state.board.parts.length === 3 && state.board.format === 'BDV', [state.board.fileName, state.board.format]);
  ok('aucune erreur dans la page', errors.length === 0, errors);
  ok('aucun « false » ni « undefined » affiché', !/\b(false|undefined|null|NaN)\b/.test(D().body.innerText));
};

(async () => {
  const say = (s) => { document.getElementById('out').textContent += s + '\n'; };
  const kept = Object.entries(localStorage).filter(([k]) => k.startsWith('sonde:'));
  const clear = () => Object.keys(localStorage).filter((k) => k.startsWith('sonde:')).forEach((k) => localStorage.removeItem(k));
  let bad = 0;
  try {
    clear();
    localStorage['sonde:cles'] = JSON.stringify({ xzz: '0123456789abcdef' }); // clé de test, sans valeur
    await boot();
    const total = { clics: 0, points: 0, liens: 0, anneaux: 0, touche: 0 };
    for (const file of ['plain.brd', 'board.brd2', 'plain.bdv', 'v1.bvr', 'v3.bvr', 'gencad.cad', 'panel.cad', 'plain.fz', 'phone.pcb', 'pack.pcb', 'pads.pcb', 'pads-flat.pcb']) {
      await openPath('fixtures/' + file);
      for (const ghost of [false, true]) {
        const r = audit(1, ghost);
        for (const k in total) total[k] += r[k];
        const wrong = r.vides + r.liensVides + r.anneauxVides + r.nbRates;
        bad += wrong;
        if (wrong) say(`RATÉ ${file} : ${JSON.stringify([r.ex, r.rates])}`);
      }
    }
    say(`${total.clics} clics rejoués, ${total.points} points, ${total.liens} bouts de liaison et ${total.anneaux} anneaux contrôlés : ${bad} dans le vide ou faux`);
    if (errors.length) { bad++; say('RATÉ erreurs dans la page : ' + errors.join(' ; ')); }
    say('');
    await boot(); // page neuve pour les boutons
    await boutons((line) => {
      if (!line.startsWith('ok')) bad++;
      say(line);
    });
  } catch (e) {
    bad++;
    say('ARRÊT ' + e.message + '\n' + e.stack);
  } finally {
    clear();
    for (const [k, v] of kept) localStorage[k] = v;
  }
  say('\n' + (bad ? bad + ' ratés' : 'tout est bon'));
  document.title = bad ? 'RATÉ' : 'RÉUSSI';
})();
