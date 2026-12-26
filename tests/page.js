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
  // Les cartes d'essai vont dans un rangement à part, jamais dans celui de Sonde.
  html = html.replace("const BASE = 'sonde';", "const BASE = 'sonde-essai';");
  // Fausse fenêtre de Sonde.exe : elle répond aux demandes de la page.
  if (window.hote) html = html.replace('<body', "<script>Object.defineProperty(window, 'chrome', { value: { webview: parent.hote }, configurable: true });</script><body");
  const end = html.lastIndexOf('})();');
  html = html.slice(0, end) + "window.__s={state,atelier,select,apply,draw,hit,toWorld,matrix,openBytes,fit,refresh,goBack,flip,rotate,zoomAt,viewNow,INK,ctx,canvas,onSide,size:()=>[width,height],setReal,relayout,toPin,toNet,toPart};\n" + html.slice(end);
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
// Le multimètre, l'alimentation et le diagnostic, avec de vrais clics, sur la carte d'essai.
window.banc = async (say) => {
  const D = () => W.document;
  const $ = (id) => D().getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f) => { for (let i = 0; i < 80; i++) { try { if (f()) return true; } catch (e) { /* pas encore prête */ } await wait(25); } return false; };
  const ok = (name, cond, more) => say((cond ? 'ok   ' : 'RATÉ ') + name + (cond ? '' : ' : ' + JSON.stringify(more)));
  const btn = (text, root) => [...(root || $('inspector')).querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(text) && x.offsetParent !== null);
  const canvas = $('canvas');
  canvas.setPointerCapture = () => {}; // un doigt inventé ne se capture pas
  const press = (x, y) => { const r = canvas.getBoundingClientRect(); const o = { clientX: r.left + x, clientY: r.top + y, pointerId: 6, button: 0, buttons: 1, bubbles: true, pointerType: 'mouse' }; canvas.dispatchEvent(new W.PointerEvent('pointerdown', o)); canvas.dispatchEvent(new W.PointerEvent('pointerup', { ...o, buttons: 0 })); };
  const key = (k) => D().body.dispatchEvent(new W.KeyboardEvent('keydown', { key: k, bubbles: true }));
  const side = () => $('inspector').innerText;
  const lead = () => { const p = $('inspector').querySelector('.reading .lead'); return p ? p.textContent : ''; };
  const type = (el, v) => { el.value = v; el.dispatchEvent(new W.Event('input', { bubbles: true })); el.dispatchEvent(new W.Event('change', { bubbles: true })); };
  const turn = (label) => $('inspector').querySelector(`.dial [aria-label^="${label}"]`).dispatchEvent(new W.MouseEvent('click', { bubbles: true }));
  const { state, atelier } = A;
  const net = (n) => state.board.netByName.get(n);
  const scr = (p) => W.SondeGeo.toScreen(A.matrix(), p.x + (p.pad ? p.pad.dx : 0), p.y + (p.pad ? p.pad.dy : 0));
  const before = errors.length;

  A.openBytes(new W.TextEncoder().encode(SondeDemo.file()), 'banc.cad');
  await until(() => state.board && state.board.fileName === 'banc.cad');
  await wait(500);
  $('meter').click();
  ok('multimètre : le bouton l’ouvre', atelier.isOpen() && !!$('inspector').querySelector('.tester') && $('meter').getAttribute('aria-pressed') === 'true');
  const cap = state.board.parts.find((p) => p.side === 'T' && p.name[0] === 'C' && p.pins.some((q) => q.net.name === 'PP3V3') && p.pins.some((q) => q.net.name === 'GND'));
  const pin = cap.pins.find((q) => q.net.name === 'PP3V3');
  Object.assign(state.view, { side: 'T', x: pin.x, y: pin.y, scale: 3, rot: 0 });
  A.draw();
  press(...scr(pin));
  ok('multimètre : un clic pose la pointe rouge', atelier.t.red === pin && /PP3V3/.test(side()), atelier.t.red && atelier.t.red.net.name);
  btn('Allumée').click();
  ok('alimentation : allumée, la valeur attendue s’affiche', lead() === 'Tu dois lire environ 3,3 V.' && /V/.test($('inspector').querySelector('.unit').textContent), lead());
  ok('alimentation : la légende donne les couleurs', /2 à 4 V/.test($('legend').innerText), $('legend').innerText);
  turn('Résistance');
  ok('multimètre : pas d’ohms sous tension', /Débranche/.test(lead()), lead());
  btn('Débrancher la carte').click();
  ok('multimètre : débranchée, la résistance s’affiche', atelier.t.power === 'off' && /plus de 5 Ω/.test(lead()), lead());
  type($('inspector').querySelector('.mine input'), '0,2');
  ok('multimètre : ta mesure est jugée et gardée avec la ligne', /Court-circuit/.test($('inspector').querySelector('.verdict').textContent) && state.data.nets.PP3V3.o.m === '0,2', state.data.nets.PP3V3);
  type($('inspector').querySelector('.mine input'), '');
  const [r1, r2] = state.board.partByName.get('R103').pins;
  btn('Déplacer').click();
  Object.assign(state.view, { x: r1.x, y: r1.y, scale: 4 });
  A.draw();
  press(...scr(r1));
  atelier.t.hold = 'red';
  press(...scr(r2));
  ok('multimètre : les deux pointes sur une résistance', /4,7 kΩ/.test(lead()), [lead(), atelier.t.red.net.name]);
  btn('Allumée').click();
  ok('alimentation : allumer remet le multimètre en volts', atelier.t.mode === 'v' && !/Débranche/.test(lead()), [atelier.t.mode, lead()]);
  btn('Débranchée').click();
  key('Escape');
  ok('Échap ferme le multimètre', !atelier.isOpen(), state.panel);
  key('m');
  ok('la touche M le rouvre, pointes en place', atelier.isOpen() && atelier.t.red === r2);
  btn('Fermer').click();

  $('fault').click();
  type($('inspector').querySelector('textarea'), 'Il entre en DFU mais la restauration plante, rond avec un point d’exclamation');
  const best = $('inspector').querySelector('.choices .best');
  ok('diagnostic : la description trouve la panne', best && /restauration/.test(best.textContent), best && best.textContent);
  best.click();
  ok('diagnostic : première mesure, pointes posées', /Cherche un court-circuit sur/.test(side()) && !!atelier.t.red && atelier.t.power === 'off', side().slice(0, 200));
  const first = atelier.examine().next.step;
  type($('inspector').querySelector('.mine input'), '420');
  btn('Noter').click();
  ok('diagnostic : mesure notée, la suivante arrive', state.data.fault.done[first.id] === '420' && atelier.examine().next.step.id !== first.id);
  for (let i = 0; i < 60 && atelier.examine().next; i++) { const s = atelier.examine().next.step; if (s.net.name === 'PP3V3' && s.mode === 'o') btn('Ça bipe').click(); else btn('Passer').click(); }
  ok('diagnostic : court-circuit annoncé avec ses pièces', /Court-circuit sur PP3V3/.test(side()) && /Fabriquée par U3/.test(side()), side().slice(0, 400));
  ok('diagnostic : la tension à ne pas dépasser est écrite', /au plus 3,3 V/.test(side()));
  const steps = $('inspector').querySelectorAll('.replay li');
  steps[3].querySelector('button').click();
  ok('rejouer : une étape montrée sur la carte', atelier.playing() === 3 && !!$('inspector').querySelector('.replay .now'));
  btn('Revenir aux mesures').click();
  ok('rejouer : retour aux mesures', atelier.playing() === null && /Court-circuit sur/.test(side()));

  // Un journal collé : l'étape fautive change, les bons circuits passent devant.
  btn('Changer de panne').click();
  $('inspector').querySelector('details.fold').open = true;
  type($('inspector').querySelector('details.fold textarea'), 'Waiting for NAND (28)\nRestoring image (13)\nVerifying restore (14)\nAPFS digest mismatch\nGot status 14');
  btn('Lire ce texte').click();
  ok('journal : lu, avec l’étape d’arrêt', /Ce que dit le journal/.test(side()) && /relecture ne correspond pas/.test(side()) && /vérifiée/.test($('inspector').querySelector('.replay .stop').textContent), side().slice(0, 300));
  btn('Changer de panne').click();
  $('inspector').querySelector('details.fold').open = true;
  type($('inspector').querySelector('details.fold textarea'), 'rien à voir');
  btn('Lire ce texte').click();
  ok('journal : un texte sans rapport est refusé', /ne reconnaît pas ce journal/.test($('notice').textContent), $('notice').textContent);

  // Tout est gardé avec la carte, et une carte sans rien ne casse pas l'écran.
  state.data.fault.key = 'dead';
  const bare = ['0', 'BRDOUT: 5 900 900', '0 0', '900 0', '900 900', '0 900', '0 0', '', 'NETS: 3', '1 A', '2 B', '3 C', '', 'PARTS: 2', 'R1 280 280 380 320 0 1', 'R2 280 480 380 520 2 1', '', 'PINS: 4', '300 300 1 1', '360 300 2 1', '300 500 1 1', '360 500 3 1', '', 'NAILS: 0', ''].join('\n');
  A.openBytes(new W.TextEncoder().encode(bare), 'vide.brd2');
  ok('carte sans masse : ouverte', await until(() => state.board.fileName === 'vide.brd2') && !state.board.nets.some((n) => n.kind === 'gnd'), state.board.fileName);
  await wait(500);
  for (const id of ['meter', 'fault']) {
    if (!(atelier.isOpen() && $(id).getAttribute('aria-pressed') === 'true')) $(id).click();
    ok(`carte sans masse ni alimentation : ${id} s’ouvre`, atelier.isOpen() && side().length > 20, side().slice(0, 120));
    if (id === 'meter') { btn('Allumée').click(); press(...scr(state.board.parts[0].pins[0])); }
  }
  key('Escape');
  ok('aucune fenêtre ne reste ouverte', !$('dialog').open, $('dialog').textContent.slice(0, 200));
  ok('aucune erreur dans l’atelier', errors.length === before, errors.slice(before));
  ok('aucun « false » ni « undefined » dans l’atelier', !/\b(false|undefined|null|NaN)\b|\[object/.test(D().body.innerText));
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
  // Vue réaliste et schéma
  A.openBytes(new W.TextEncoder().encode(SondeDemo.file()), 'demo.cad');
  await wait(300);
  b = state.board;
  A.select({}, true);
  Object.assign(state.view, { side: 'T', rot: 0 });
  const tone = (x, y) => { const s = canvas.width / A.size()[0]; const [sx, sy] = W.SondeGeo.toScreen(A.matrix(), x, y); return [...A.ctx.getImageData(Math.round(sx * s), Math.round(sy * s), 1, 1).data].slice(0, 3); };
  const u1 = b.partByName.get('U1');
  const [mx, my] = [(u1.extent[0] + u1.extent[2]) / 2, (u1.extent[1] + u1.extent[3]) / 2];
  // Entre deux billes, loin du nom : la puce polie en vue réaliste, le vernis vert en schéma.
  const look = (real) => { A.setReal(real); Object.assign(state.view, { x: mx, y: my, scale: 0.3 }); A.draw(); return tone(mx + 144, my + 144); };
  const photo = look(true);
  const plan = look(false);
  ok('vue réaliste : processeur en métal poli', Math.min(...photo) > 85 && Math.max(...photo) - Math.min(...photo) < 40, photo);
  ok('schéma : couleurs d’avant', plan[1] > plan[0] + 25, plan);
  key('v');
  ok('V change d’aspect', state.real === true && JSON.parse(W.localStorage['sonde:aspect']) === 'real');
  D().getElementById('show').click();
  const radios = [...D().querySelectorAll('#display input[type=radio]')];
  ok('choix de l’aspect dans Affichage', radios.length === 2 && radios[0].checked && !radios[1].checked);
  radios[1].click();
  ok('aspect mémorisé', state.real === false && JSON.parse(W.localStorage['sonde:aspect']) === 'plan');
  A.setReal(true);
  key('Escape');
  D().getElementById('display').hidden = true;

  // Mesures jugées selon le type de ligne
  A.openBytes(new W.TextEncoder().encode(SondeDemo.file()), 'demo.cad');
  await wait(300);
  b = state.board;
  const tape = (name, mode, value) => {
    A.toNet(b.nets.find((n) => n.name === name));
    btn(mode, D().querySelector('.meter')).click();
    const input = D().querySelector('.meter .big input');
    input.value = value;
    input.dispatchEvent(new W.Event('input', { bubbles: true }));
    const advice = D().querySelector('.meter .advice');
    return [D().querySelector('.meter .verdict').textContent, advice.offsetHeight > 0 ? advice.textContent.slice(0, 26) : '', !!state.flagged.get(state.sel.net)];
  };
  const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), got);
  eq('0,6 Ω sur un processeur : pas d’alerte', tape('PP_CORE', 'Résistance', '0,6'), ['Souvent normal ici', 'Une alimentation de proces', false]);
  ok('type de ligne affiché', /Alimentation de processeur/.test(text('inspector')), text('inspector').slice(0, 200));
  eq('0,6 Ω sur le 3,3 V : alerte', tape('PP3V3', 'Résistance', '0,6'), ['Proche de zéro : court-circuit possible', '', true]);
  eq('0 V sur le 1,8 V : alerte et conseil', tape('PP1V8', 'Tension', '0'), ['Pas de tension', 'Ligne éteinte ou en court-', true]);
  eq('sortie de régulateur : jugée comme sa ligne', tape('SW_CORE', 'Résistance', '0,6').slice(0, 1), ['Souvent normal ici']);
  ok('et c’est écrit', /Mesures jugées comme PP_CORE, de l’autre côté de L\d+/.test(text('inspector')), text('inspector').slice(0, 200));
  eq('masse à 0,2 Ω : conforme', tape('GND', 'Résistance', '0,2'), ['Conforme', '', false]);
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

// « Mes cartes » : garder, retrouver, ranger, retirer, et lire ce que Sonde.exe a trouvé.
const wipe = () => new Promise((ok) => {
  if (document.getElementById('app')) document.getElementById('app').remove();
  const r = indexedDB.deleteDatabase('sonde-essai');
  r.onsuccess = r.onerror = r.onblocked = ok;
});
const cartes = async (say) => {
  const ok = (n, c, d) => say((c ? 'ok   ' : 'RATÉ ') + n + (c || d === undefined ? '' : ' : ' + JSON.stringify(d)));
  const wait = (n) => new Promise((r) => setTimeout(r, n));
  const until = async (f) => { for (let i = 0; i < 100; i++) { try { if (f()) return true; } catch (e) { /* pas encore prête */ } await wait(50); } return false; };
  const $ = (id) => W.document.getElementById(id);
  const seen = (id) => $(id).getClientRects().length > 0;
  const shown = () => [...W.document.querySelectorAll('.board-card')].map((c) => c.querySelector('strong').textContent + (c.querySelector('img') ? '*' : ''));
  const push = (text) => [...W.document.querySelectorAll('dialog button')].find((b) => b.textContent === text).click();
  const file = async (path) => new Uint8Array(await (await fetch('fixtures/' + path, { cache: 'no-store' })).arrayBuffer());

  await wipe();
  await boot();
  await wait(200);
  ok('sans carte, l’accueil reste affiché', seen('welcome') && !seen('shelf'));
  ok('aucune carte n’est fournie avec Sonde', shown().length === 0 && !W.document.getElementById('demo') && typeof W.SondeDemo === 'undefined', shown());

  A.openBytes(W.Uint8Array.from(await file('plain.brd')), '820-02009-A.brd');
  ok('le modèle est écrit en haut', $('file-name').textContent === 'iMac 24 pouces M1, 2021' && /820-02009-A\.brd/.test($('file-info').textContent), [$('file-name').textContent, $('file-info').textContent]);
  await wait(500);
  $('cards').click();
  await until(() => shown().join().endsWith('*'));
  ok('la carte ouverte est rangée avec sa vignette', shown().join() === 'iMac 24 pouces M1, 2021*' && [...W.document.querySelectorAll('.shelf h2, .shelf h3')].map((x) => x.textContent).join() === 'Apple,iMac', shown());
  const image = W.document.querySelector('.board-card img');
  await image.decode();
  const c = document.createElement('canvas');
  c.width = 64; c.height = 30;
  c.getContext('2d').drawImage(image, 0, 0, 64, 30);
  const px = c.getContext('2d').getImageData(0, 0, 64, 30).data;
  let solid = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i] > 200) solid++;
  ok('la vignette montre la carte sur fond transparent', solid > 200 && solid < 1900, solid);
  const side = A.state.view.side;
  W.dispatchEvent(new W.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  ok('les raccourcis de la carte ne jouent pas ici', A.state.view.side === side);

  W.document.querySelector('.board-card .edit').click();
  const fields = W.document.querySelectorAll('dialog input');
  fields[0].value = 'Le mien';
  fields[1].value = '';
  push('Enregistrer');
  await wait(100);
  await boot();
  ok('nom choisi et rangement gardés au redémarrage', await until(() => shown().join() === 'Le mien*') && W.document.querySelector('.shelf h2').textContent === 'À classer', shown());
  W.document.querySelector('.board-card .look').click();
  ok('la carte s’ouvre depuis la page', await until(() => A.state.board && A.state.board.parts.length > 0) && $('file-name').textContent === 'Le mien', $('file-name').textContent);

  // Ce que Sonde.exe trouve : une carte, sa copie, un fichier sans rapport, un fichier à clé.
  const disk = [['820-01700.brd', await file('board.brd2')], ['copie.brd', await file('board.brd2')], ['notes.cad', new TextEncoder().encode('rien à voir ici')], ['iPhone 7.pcb', await file('phone.pcb')], ['disparu.brd', null]];
  const pack = (u8) => btoa(Array.from(u8, (x) => String.fromCharCode(x)).join(''));
  let asked = [];
  let heard;
  window.hote = {
    addEventListener: (type, fn) => { heard = fn; },
    postMessage: (text) => {
      asked.push(text);
      const n = +text.split(':')[2];
      if (text === 'sonde:chercher') setTimeout(() => heard({ data: { found: disk.map(([name, data], i) => ({ n: i, name, folder: 'C:\\Essai', size: data ? data.length : 9, time: '1' })) } }));
      if (text.startsWith('sonde:lire:')) setTimeout(() => heard({ data: { n, data: disk[n][1] && pack(disk[n][1]) } }));
    },
  };
  localStorage.removeItem('sonde:cles');
  const end = () => /nouvelle/.test($('shelf-note').textContent);
  await boot();
  await until(end);
  ok('les cartes du PC sont trouvées, une seule fois chacune', shown().join() === 'iPhone 7,MacBook Pro 16 pouces, 2019*,Le mien*', shown());
  ok('un fichier à clé est annoncé comme tel', /Clé demandée/.test($('shelf-list').textContent));
  ok('le nombre trouvé est exact', /^2 nouvelles cartes trouvées/.test($('shelf-note').textContent), $('shelf-note').textContent);
  asked = [];
  await boot();
  await until(end);
  ok('un fichier déjà lu n’est pas relu', asked.join() === 'sonde:pret,sonde:chercher,sonde:lire:4' && shown().length === 3, asked);

  [...W.document.querySelectorAll('.board-card')].find((x) => /MacBook/.test(x.textContent)).querySelector('.edit').click();
  push('Retirer de mes cartes');
  await wait(100);
  push('Retirer');
  await wait(100);
  localStorage.removeItem('sonde:vues');
  await boot();
  await until(end);
  ok('une carte retirée ne revient pas toute seule', shown().join() === 'iPhone 7,Le mien*', shown());
  A.openBytes(W.Uint8Array.from(disk[0][1]), disk[0][0]);
  await wait(500);
  $('cards').click();
  ok('la rouvrir la remet dans mes cartes', shown().length === 3 && localStorage['sonde:retirees'] === '[]', [shown(), localStorage['sonde:retirees']]);

  $('shelf-auto').click();
  asked = [];
  await boot();
  await wait(300);
  ok('recherche désactivée : le PC n’est pas parcouru', asked.join() === 'sonde:pret', asked);
  delete window.hote;

  const dt = new W.DataTransfer();
  for (const name of ['v3.bvr', 'gencad.cad']) dt.items.add(new W.File([await file(name)], name));
  dt.items.add(new W.File(['rien'], 'faux.brd'));
  W.dispatchEvent(new W.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  await until(() => /ajoutée/.test($('notice').textContent));
  ok('plusieurs fichiers déposés : tous rangés, le faux est nommé', shown().length === 5 && /^2 cartes ajoutées.*faux\.brd/.test($('notice').textContent), [shown(), $('notice').textContent]);
  $('shelf-search').value = 'macbook 2019';
  $('shelf-search').dispatchEvent(new W.Event('input'));
  ok('la recherche filtre la page', shown().join() === 'MacBook Pro 16 pouces, 2019*', shown());

  // Schéma PDF : associé à la carte, gardé avec elle, refusé s'il est d'un autre modèle.
  const drop = async (...list) => {
    const data = new W.DataTransfer();
    for (const [name, path] of list) data.items.add(new W.File([await file(path)], name));
    $('notice').textContent = '';
    W.dispatchEvent(new W.DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  };
  const box = () => W.document.querySelector('dialog[open]');
  await drop(['820-77777.pdf', 'schema.pdf']);
  ok('un schéma sans sa carte : Sonde demande la carte', await until(() => box() && /Ouvre d’abord la carte/.test(box().textContent)));
  push('Fermer');
  A.openBytes(W.Uint8Array.from(await file('plain.brd')), 'autre.brd');
  await drop(['schema.pdf', 'schema.pdf']);
  ok('le schéma d’un autre modèle est refusé', await until(() => box() && /autre modèle/.test(box().textContent)) && !A.state.board.planned);
  push('Fermer');
  A.openBytes(W.Uint8Array.from(await file('schema.brd')), '820-77777.brd');
  const before = A.state.board.partByName.get('L101').box.join();
  await drop(['820-77777.pdf', 'schema-aes.pdf']);
  ok('le schéma déposé s’associe à la carte ouverte', await until(() => /Schéma associé : 21 composants reconnus sur 22, dont 6 non montés/.test($('notice').textContent)), $('notice').textContent);
  ok('c’est écrit en haut, et la bobine a changé de taille', /schéma associé/.test($('file-info').textContent) && A.state.board.partByName.get('L101').box.join() !== before, $('file-info').textContent);
  A.toPart(A.state.board.partByName.get('C102'));
  const about = $('inspector').textContent;
  ok('la fiche dit le type, la page et « non montée »', /CASED2-SM, POLY-TANT/.test(about) && /Page 1 du schéma/.test(about) && /Non montée/.test(about) && $('inspector').querySelector('input').value === '22 µF 25 V', about);
  await boot();
  $('shelf-search').value = '';
  await until(() => shown().length === 7);
  const mine = () => [...W.document.querySelectorAll('.board-card')].find((x) => /820-77777/.test(x.textContent));
  ok('la fiche de la carte le rappelle', /schéma associé/.test(mine().textContent), mine().textContent);
  mine().querySelector('.look').click();
  ok('après redémarrage, le schéma est toujours là', await until(() => A.state.board && A.state.board.planned && A.state.board.partByName.get('C102').absent));

  // Trouvé par Sonde.exe à côté de la carte : associé tout seul, une seule fois.
  await wipe();
  localStorage.removeItem('sonde:vues');
  localStorage.removeItem('sonde:chercher');
  disk.splice(0, disk.length, ['820-77777 rev A.pdf', await file('schema.pdf')], ['820-77777-A.brd', await file('schema.brd')], ['820-01700.pdf', await file('schema.pdf')], ['820-01700.brd', await file('board.brd2')]);
  asked = [];
  window.hote = {
    addEventListener: (type, fn) => { heard = fn; },
    postMessage: (text) => {
      asked.push(text);
      const n = +text.split(':')[2];
      if (text === 'sonde:chercher') setTimeout(() => heard({ data: { found: disk.map(([name, data], i) => ({ n: i, name, folder: 'C:\\Essai', size: data.length, time: '1' })) } }));
      if (text.startsWith('sonde:lire:')) setTimeout(() => heard({ data: { n, data: pack(disk[n][1]) } }));
    },
  };
  await boot();
  await until(end);
  ok('Sonde.exe : le bon schéma est associé, l’autre est écarté', /1 schéma associé/.test($('shelf-note').textContent) && /schéma associé/.test(mine().textContent) && [...W.document.querySelectorAll('.board-card')].filter((x) => /schéma associé/.test(x.textContent)).length === 1, [$('shelf-note').textContent, shown()]);
  asked = [];
  await boot();
  await until(end);
  ok('un schéma déjà lu n’est pas relu', asked.join() === 'sonde:pret,sonde:chercher', asked);
  delete window.hote;

  // La carte et son schéma déposés ensemble : la carte s'ouvre, déjà complétée.
  await wipe();
  await boot();
  await wait(100);
  await drop(['ma carte.pdf', 'schema-rc4.pdf'], ['ma carte.brd', 'schema.brd']);
  ok('carte et schéma déposés ensemble', await until(() => A.state.board && A.state.board.fileName === 'ma carte.brd' && A.state.board.planned), $('notice').textContent);

  // Une archive .zip, telle qu'on la reçoit. Sans compression ici : le reste est essayé par tests/run.js.
  const le = (n, size) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 255);
  const zip = (files) => {
    const [body, list] = [[], []];
    for (const [name, data] of files) {
      const n = [...new TextEncoder().encode(name)];
      const head = [...le(20, 2), ...le(0, 2), ...le(0, 2), ...le(0, 8), ...le(data.length, 4), ...le(data.length, 4), ...le(n.length, 2)];
      list.push(...le(0x02014b50, 4), ...le(20, 2), ...head, ...le(0, 12), ...le(body.length, 4), ...n);
      body.push(...le(0x04034b50, 4), ...head, ...le(0, 2), ...n);
      for (const v of data) body.push(v);
    }
    return Uint8Array.from([...body, ...list, ...le(0x06054b50, 4), ...le(0, 4), ...le(files.length, 2), ...le(files.length, 2), ...le(list.length, 4), ...le(body.length, 4), 0, 0]);
  };
  const give = (name, bytes) => { const data = new W.DataTransfer(); data.items.add(new W.File([bytes], name)); W.dispatchEvent(new W.DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })); };
  const raw = async (path) => new Uint8Array(await (await fetch('fixtures/' + path)).arrayBuffer());
  const close = () => { const d = box(); if (d) [...d.querySelectorAll('button')].pop().click(); };
  await wipe();
  await boot();
  await wait(100);
  give('dossier.zip', zip([['carte/photo.jpg', new Uint8Array(20)], ['carte/zip.brd', await raw('schema.brd')], ['carte/zip.pdf', await raw('schema.pdf')]]));
  ok('archive .zip : la carte et son schéma', await until(() => A.state.board && A.state.board.fileName === 'zip.brd' && A.state.board.planned), $('notice').textContent);
  give('autre.zip', zip([['lisez-moi.txt', new TextEncoder().encode('bonjour')], ['gros.bin', new Uint8Array(9000).fill(7)], ['carte.dat', await raw('inconnu.txt')]]));
  ok('archive .zip : carte à l’extension inconnue', await until(() => A.state.board.fileName === 'carte.dat' && A.state.board.parts.length === 3), A.state.board.fileName);

  // Format inconnu : l'unité devinée est écrite, et se change.
  const unit = () => W.document.querySelector('#inspector select');
  A.select({}, true);
  ok('format inconnu : l’unité devinée est affichée', await until(() => unit().value === 'pouce'), unit() && unit().value);
  ok('format inconnu : le rapport le dit', W.SondeCheck.run(A.state.board).checks.some((c) => c.code === 'guessed'));
  const wide = () => { const [p, q] = A.state.board.partByName.get('R1').pins; return Math.hypot(q.x - p.x, q.y - p.y); };
  const inch = wide();
  unit().value = 'mm';
  unit().dispatchEvent(new W.Event('change', { bubbles: true }));
  ok('unité changée : la carte suit', await until(() => Math.abs(wide() * 25.4 / inch - 1) < 0.01 && unit().value === 'mm'), [inch, wide()]);

  // Un tableau de broches en .csv est une carte ; un tableau de valeurs complète la carte ouverte.
  const demo = W.SondeBoard.load(new W.TextEncoder().encode(SondeDemo.file()), 'demo.cad', {});
  give('carte.csv', new TextEncoder().encode(['Part;Pin;X;Y;Net', ...demo.parts.flatMap((p) => p.pins.map((q) => [p.name, q.num, q.x, q.y, q.net.name].join(';')))].join('\n')));
  ok('.csv de broches : ouvert comme une carte', await until(() => A.state.board.fileName === 'carte.csv' && A.state.board.parts.length === demo.parts.length), A.state.board.fileName);
  give('valeurs.csv', new TextEncoder().encode('Ref;Value\nU1;essai 7\n'));
  ok('.csv de valeurs : complète la carte ouverte', await until(() => A.state.data.parts.U1.value === 'essai 7') && A.state.board.fileName === 'carte.csv');

  // Un format illisible : Sonde dit pourquoi, et propose un diagnostic sans rien du contenu.
  const noise = Uint8Array.from({ length: 4000 }, (_, i) => (i * i * 31 + (i >> 3)) & 255);
  give('mystere.tvw', noise);
  ok('format illisible : expliqué, avec un diagnostic', await until(() => box() && /tvw/.test(box().textContent) && /Enregistrer le diagnostic/.test(box().textContent)), box() && box().textContent);
  const kept = [];
  const make = W.URL.createObjectURL;
  W.URL.createObjectURL = (blob) => { kept.push(blob); return make.call(W.URL, blob); };
  [...box().querySelectorAll('button')].find((x) => /diagnostic/.test(x.textContent)).click();
  ok('diagnostic enregistré', await until(() => kept.length === 1) && /Taille : 4000/.test(await kept[0].text()));
  W.URL.createObjectURL = make;
  close();
  give('mystere.zip', zip([['mystere.tvw', noise]]));
  ok('archive au format illisible : même explication', await until(() => box() && /mystere.tvw/.test(box().textContent) && /diagnostic/.test(box().textContent)), box() && box().textContent);
  close();
  ok('la carte ouverte reste en place', A.state.board.fileName === 'carte.csv');

  ok('aucune erreur dans « Mes cartes »', errors.length === 0, errors);
  ok('aucun « false » ni « undefined » dans « Mes cartes »', !/\b(false|undefined|null|NaN)\b/.test(W.document.body.innerText));
};

// Toutes les fonctions, l'une après l'autre, sur la carte ouverte, quel que soit son format.
// Rend la liste de ce qui n'a pas marché.
window.chaque = async () => {
  const wrong = [];
  const D = W.document;
  const { state } = A;
  const G = W.SondeGeo;
  const b = state.board;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f) => { for (let i = 0; i < 60; i++) { try { if (f()) return true; } catch (e) { /* pas encore prête */ } await wait(25); } return false; };
  const want = (name, cond, more) => { if (!cond) wrong.push(name + (more === undefined ? '' : ' ' + JSON.stringify(more))); };
  const side = () => D.getElementById('inspector').innerText;
  const btn = (text, root) => [...(root || D).querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(text) && x.offsetParent !== null);
  const type = (el, v, kind = 'input') => { el.value = v; el.dispatchEvent(new W.Event(kind, { bubbles: true })); };
  const drop = (name, text) => { const dt = new W.DataTransfer(); dt.items.add(new W.File([text], name)); W.dispatchEvent(new W.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); };
  const search = D.getElementById('search');
  const tab = (k) => [...D.getElementById('tabs').children].find((t) => t.dataset.tab === k).click();
  const list = () => [...D.querySelectorAll('#list .item b')].map((x) => x.textContent);
  const canvas = D.getElementById('canvas');
  const ink = () => { const [w, h] = [canvas.width, canvas.height]; const d = A.ctx.getImageData(0, 0, w, h).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4 * 997) seen.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return seen.size; };

  const parts = b.parts.filter((p) => p.pins.length > 1);
  const part = parts.find((p) => p.pins.some((q) => q.net.kind === 'pwr' && q.net.pins.length > 1)) || parts[0];
  const pin = part.pins.find((q) => q.net.kind === 'pwr' && q.net.pins.length > 1) || part.pins.find((q) => q.net.kind !== 'nc') || part.pins[0];
  const { net } = pin;

  // Chercher un composant, puis une ligne.
  type(search, part.name.toLowerCase());
  tab('parts');
  want('recherche de composant', await until(() => list()[0] === part.name), list().slice(0, 3));
  type(search, net.name.toLowerCase());
  tab('nets');
  want('recherche de ligne', await until(() => list()[0] === net.name), [net.name, list().slice(0, 3)]);
  type(search, '');
  // Aller à une pièce, puis à une broche : la fiche la nomme, le clic au même endroit la redonne.
  A.toPart(part);
  await until(() => side().includes(part.name));
  want('fiche du composant', side().includes(part.name) && side().includes('Broches') && (b.guessed || state.view.side === part.side || part.side === 'O' || b.flat));
  const under = part.side === 'B' && !b.flat ? 'B' : 'T';
  Object.assign(state.view, { side: under, x: pin.x, y: pin.y, scale: 3, rot: 1 });
  A.draw();
  const [sx, sy] = G.toScreen(A.matrix(), pin.x + (pin.pad ? pin.pad.dx : 0), pin.y + (pin.pad ? pin.pad.dy : 0));
  const got = A.hit(sx, sy, 3);
  want('clic sur la broche', got && got.pin && (got.pin === pin || got.pin.net === net), got && got.pin && got.pin.num);
  A.toPin(pin);
  want('ligne suivie', state.sel.net === net && D.getElementById('legend').innerText.length > 5);
  // Les deux aspects, sur les deux faces, dessinent bien quelque chose.
  for (const real of [true, false]) {
    A.setReal(real);
    for (const f of b.flat ? ['T'] : ['T', 'B']) { state.view.side = f; A.fit(); await wait(280); A.draw(); want(`dessin ${real ? 'réaliste' : 'schéma'} ${f}`, ink() > 3, ink()); }
  }
  A.setReal(true);
  // Mesurer : une valeur en court-circuit sur une alimentation est signalée, puis retrouvée.
  A.toNet(net);
  await until(() => D.querySelector('.meter'));
  const meter = D.querySelector('.meter');
  btn('Résistance', meter).click();
  type(D.querySelector('.meter .big input'), '0');
  const verdict = D.querySelector('.meter .verdict').textContent;
  want('mesure jugée', verdict.length > 3 && (net.kind !== 'pwr' || state.flagged.has(net)), verdict);
  A.toPart(part);
  const [value, note] = [D.querySelector('#inspector .field input'), D.querySelector('#inspector textarea')];
  type(value, '4,7 kΩ', 'change');
  type(note, 'note d’essai');
  btn('Favori').click();
  want('valeur, note et favori', state.data.parts[part.name].note === 'note d’essai' && state.data.stars.length === 1, state.data.parts[part.name]);
  // Valeurs importées d'un tableau, mesures importées d'une carte saine.
  const other = parts.find((p) => p !== part) || part;
  drop('valeurs.csv', `Reference,Value\n${other.name},essai 12\n`);
  want('valeurs importées', await until(() => JSON.stringify(state.data.parts[other.name] || '').includes('essai 12')), state.data.parts[other.name]);
  if (D.querySelector('dialog[open]')) D.querySelector('dialog[open]').close();
  // Le rapport, à l'écran et en texte.
  A.select({}, true);
  btn('Voir le rapport').click();
  want('rapport', /Vérification/.test(side()) && W.SondeCheck.text(b, W.SondeCheck.run(b)).length > 300);
  state.panel = '';
  A.refresh();
  // Fermer, rouvrir : tout revient.
  await wait(450);
  const saved = JSON.parse(W.localStorage['sonde:carte:' + b.id] || 'null');
  want('tout est enregistré', saved && saved.parts[part.name].note === 'note d’essai' && saved.stars.length === 1 && Object.keys(saved.nets).length > 0);
  want('aucun mot de travers', !/\b(false|undefined|null|NaN)\b/.test(D.body.innerText), (D.body.innerText.match(/.{0,30}\b(false|undefined|null|NaN)\b.{0,30}/) || [])[0]);
  return wrong;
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
    for (const file of ['plain.brd', 'board.brd2', 'plain.bdv', 'v1.bvr', 'v3.bvr', 'gencad.cad', 'panel.cad', 'plain.fz', 'phone.pcb', 'pack.pcb', 'pads.pcb', 'pads-flat.pcb', 'kicad.kicad_pcb', 'eagle.brd', 'test.d356', 'inconnu.txt']) {
      await openPath('fixtures/' + file);
      for (const [ghost, real] of [[false, true], [true, true], [false, false], [true, false]]) {
        A.setReal(real);
        const r = audit(1, ghost);
        for (const k in total) total[k] += r[k];
        const wrong = r.vides + r.liensVides + r.anneauxVides + r.nbRates;
        bad += wrong;
        if (wrong) say(`RATÉ ${file} (${real ? 'réaliste' : 'schéma'}) : ${JSON.stringify([r.ex, r.rates])}`);
      }
    }
    say(`${total.clics} clics rejoués, ${total.points} points, ${total.liens} bouts de liaison et ${total.anneaux} anneaux contrôlés : ${bad} dans le vide ou faux`);
    if (errors.length) { bad++; say('RATÉ erreurs dans la page : ' + errors.join(' ; ')); }
    // Chaque fonction sur chaque format, et sur des écritures que Sonde n'a jamais vues.
    await boot();
    const demo = W.SondeBoard.load(new W.TextEncoder().encode(SondeDemo.file()), 'demo.cad', {});
    const rows = demo.parts.flatMap((p) => p.pins.map((q) => [p.name, q.num, (q.x * 0.0254).toFixed(4), (q.y * 0.0254).toFixed(4), q.net.kind === 'nc' ? '' : q.net.name, q.side].join(';')));
    const formats = ['plain.brd', 'encoded.brd', 'board.brd2', 'plain.bdv', 'encoded.bdv', 'v1.bvr', 'v3.bvr', 'gencad.cad', 'panel.cad', 'plain.fz', 'phone.pcb', 'phone-xor.pcb', 'pack.pcb', 'pads.pcb', 'pads-flat.pcb', 'kicad.kicad_pcb', 'kicad-ancien.kicad_pcb', 'eagle.brd', 'test.d356', 'inconnu.txt'];
    for (const file of [...formats, 'demo.cad', 'jamais-vu.xyz']) {
      const before = errors.length;
      if (file === 'demo.cad') A.openBytes(new W.TextEncoder().encode(SondeDemo.file()), file);
      else if (file === 'jamais-vu.xyz') A.openBytes(new W.TextEncoder().encode(rows.join('\n')), file);
      else await openPath('fixtures/' + file);
      const wrong = A.state.board && A.state.board.fileName === file ? await chaque() : ['ne s’ouvre pas'];
      if (errors.length > before) wrong.push(errors.slice(before).join(' ; '));
      if (wrong.length) bad++;
      say((wrong.length ? 'RATÉ ' : 'ok   ') + `toutes les fonctions sur ${file} (${A.state.board && A.state.board.format})` + (wrong.length ? ' : ' + wrong.join(' | ') : ''));
    }
    say('');
    await wipe();
    clear();
    localStorage['sonde:cles'] = JSON.stringify({ xzz: '0123456789abcdef' });
    await boot(); // page neuve pour les boutons
    await banc((line) => {
      if (!line.startsWith('ok')) bad++;
      say(line);
    });
    await boutons((line) => {
      if (!line.startsWith('ok')) bad++;
      say(line);
    });
    clear();
    await cartes((line) => {
      if (!line.startsWith('ok')) bad++;
      say(line);
    });
  } catch (e) {
    bad++;
    say('ARRÊT ' + e.message + '\n' + e.stack);
  } finally {
    delete window.hote;
    await wipe();
    clear();
    for (const [k, v] of kept) localStorage[k] = v;
  }
  say('\n' + (bad ? bad + ' ratés' : 'tout est bon'));
  document.title = bad ? 'RATÉ' : 'RÉUSSI';
})();
