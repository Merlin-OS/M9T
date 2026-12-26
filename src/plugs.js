/* Les connecteurs, dessinés pour se reconnaître : contacts à leur vraie place, verrou, tenons.
 * Le type se déduit de la disposition des broches ; matières et couleurs sont habituelles.
 *
 *   press   deux rangées serrées face à face : nappe à pression (F : creux, M : relief)
 *   zif     une rangée serrée et deux tenons : nappe plate et son verrou
 *   shield  une longue rangée et des masses tout autour : nappe blindée, écran
 *   wire    une rangée large et deux tenons : prise à fils (haut-parleur, pile, batterie)
 *   coax    petite prise ronde d'antenne
 *   header  broches traversantes en grille : barrette
 *   port    prise du bord de carte (USB-C, HDMI), reconnue à ses lignes
 */
const SondePlugs = (() => {
  const mid = (list) => list.slice().sort((a, b) => a - b)[(list.length - 1) >> 1];

  // k : l'aspect de la pièce, avec son corps définitif. Rend null si rien ne se reconnaît.
  function of(part, k, spot) {
    const { cx, cy, ux, uy, w, h } = k.body;
    const all = part.pins.map((p) => {
      const [x, y] = spot(p);
      const [dx, dy] = [x - cx, y - cy];
      return { a: dx * ux + dy * uy, b: -dx * uy + dy * ux, r: p.r, gnd: p.net.kind === 'gnd', through: p.side === 'O' };
    });
    const cross = SondeBoard.crossOf(part.pins);
    if (cross && all.filter((p) => p.gnd).length >= 2) return { type: 'coax', turn: 0, way: 1, w, h, pins: [], mat: 'ivory' };
    if (all.length < 3) return null;
    // Les contacts ont la taille la plus fréquente ; tenons et masses sont plus gros.
    const usual = mid(all.map((p) => p.r));
    let pins = all.filter((p) => p.r < usual * 1.5);
    const tabs = all.filter((p) => p.r >= usual * 1.5);
    if (pins.length < 2) return null;
    if (all.every((p) => p.through)) return all.length <= 80 && Math.min(w, h) < 700 && grid(all) ? { type: 'header', turn: 0, way: 1, w, h, pins: all, mat: 'plastic', step: grid(all) } : null;
    const reach = (key) => Math.max(...pins.map((p) => p[key])) - Math.min(...pins.map((p) => p[key]));
    const turn = reach('b') > reach('a') ? 1 : 0;
    const seen = (p) => (turn ? { ...p, a: p.b, b: -p.a } : p);
    pins = pins.map(seen);
    const [W, H] = turn ? [h, w] : [w, h];
    const bus = part.pins.filter((p) => /(^|[^A-Z])(CC[12]|SBU[12]?|HDMI|TMDS|VBUS)([^A-Z]|$)/i.test(p.net.name)).length;
    if ((bus >= 3 || /USB|TYPE.?C|HDMI/i.test(part.value || '')) && all.length <= 40 && Math.min(W, H) > 90) return { type: 'port', turn, way: mid(pins.map((p) => p.b)) > 0 ? -1 : 1, w: W, h: H, pins, step: 0, mat: 'metal' };
    const levels = [];
    for (const p of pins) {
      const at = levels.find((l) => Math.abs(l.b - p.b) < Math.max(4, H * 0.12));
      if (at) at.pins.push(p); else levels.push({ b: p.b, pins: [p] });
    }
    levels.sort((x, y) => y.pins.length - x.pins.length);
    const line = levels[0].pins.map((p) => p.a).sort((x, y) => x - y);
    const step = line.length > 1 ? mid(line.slice(1).map((v, i) => v - line[i])) : 0;
    const base = { turn, way: 1, w: W, h: H, step, tabs: tabs.map(seen) };
    const box = (part.spec && part.spec.box) || '';
    if (levels.length >= 2 && levels[1].pins.length > levels[0].pins.length * 0.7 && levels[0].pins.length >= 4 && step < 45 && H < 420) {
      return { ...base, type: 'press', male: /^M-/.test(box), mat: 'plastic', pins: [...levels[0].pins, ...levels[1].pins] };
    }
    if (levels[0].pins.length < pins.length * 0.7) return null;
    // Une seule rangée : les fils ou la nappe entrent par l'autre côté.
    const one = { ...base, pins: levels[0].pins, way: levels[0].b > 0 ? -1 : 1 };
    if (levels[0].pins.length >= 20 && tabs.filter((p) => p.gnd).length >= 6) return { ...one, type: 'shield', mat: 'metal' };
    if (step > 0 && step <= 34) return { ...one, type: 'zif', mat: 'ivory' };
    if (step > 34 && H > 60) return { ...one, type: 'wire', mat: 'ivory' };
    return null;
  }
  // Pas régulier d'une barrette, sinon 0.
  function grid(pins) {
    let near = [];
    for (const p of pins) near.push(Math.min(...pins.filter((q) => q !== p).map((q) => Math.hypot(p.a - q.a, p.b - q.b))));
    const step = mid(near);
    return step >= 40 && step <= 210 && near.filter((d) => Math.abs(d - step) < step * 0.1).length > pins.length * 0.7 ? step : 0;
  }

  // Où écrire le nom, dans le repère du connecteur, et de quelle encre.
  function tag(g) {
    const flat = (y, h, w = 0.86) => ({ x: 0, y: y * g.h * g.way, w: g.w * w, h: g.h * h });
    if (g.type === 'press') return { ...flat(0, 0.3, 0.7), ink: 'light' };
    if (g.type === 'zif') return { ...flat(0.27, 0.32), ink: 'light' };
    if (g.type === 'shield') return { ...flat(0.06, 0.4), ink: 'dark' };
    if (g.type === 'wire') return { ...flat(-0.3, 0.26), ink: 'dark' };
    if (g.type === 'port') return { ...flat(-0.18, 0.4, 0.7), ink: 'dark' };
    return null;
  }

  const GOLD = [[0, '#fbe9b8'], [0.5, '#d2a94f'], [1, '#8a6627']];
  const TIN = [[0, '#f3f5f4'], [0.5, '#b7bcba'], [1, '#777d7b']];

  /* Dans le repère du composant. light : d'où vient la lumière sur ses deux axes.
   * near : taille d'un mil à l'écran ; les contacts se fondent en une bande quand ils sont trop fins. */
  function draw(ctx, g, light, near) {
    ctx.save();
    if (g.turn) ctx.rotate(Math.PI / 2);
    ctx.scale(1, g.way);
    const up = (g.turn ? -light[0] : light[1]) * g.way >= 0 ? 1 : -1;
    const { w, h } = g;
    const tone = (stops, y0, y1) => {
      const s = ctx.createLinearGradient(0, up > 0 ? y1 : y0, 0, up > 0 ? y0 : y1);
      for (const [at, c] of stops) s.addColorStop(at, c);
      return s;
    };
    const slab = (x, y, ww, hh, stops, round = 0) => {
      ctx.beginPath();
      ctx.roundRect(x - ww / 2, y - hh / 2, ww, hh, Math.min(round, ww / 2, hh / 2));
      ctx.fillStyle = typeof stops === 'string' ? stops : tone(stops, y - hh / 2, y + hh / 2);
      ctx.fill();
    };
    const rim = (color, width) => { ctx.strokeStyle = color; ctx.lineWidth = Math.max(0.7 / near, width); ctx.stroke(); };
    // Une rangée de contacts, chacun à sa place exacte.
    const row = (pins, y, hh, stops, wide = 0.52) => {
      if (!pins.length) return;
      const each = g.step * near > 2.2;
      ctx.beginPath();
      if (each) for (const p of pins) ctx.rect(p.a - (g.step * wide) / 2, y - hh / 2, g.step * wide, hh);
      else {
        const [x0, x1] = [Math.min(...pins.map((p) => p.a)), Math.max(...pins.map((p) => p.a))];
        ctx.rect(x0, y - hh / 2, x1 - x0, hh);
        ctx.globalAlpha = 0.6;
      }
      ctx.fillStyle = tone(stops, y - hh / 2, y + hh / 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    // Les tenons soudés, aux deux bouts.
    const ears = (y, ww, hh, stops) => { for (const s of [-1, 1]) { slab(s * (w / 2 - ww / 2), y, ww, hh, stops, 2); rim('rgb(20 22 22 / .55)', 1); } };

    if (g.type === 'press') {
      const upper = g.pins.filter((p) => p.b < 0);
      const lower = g.pins.filter((p) => p.b >= 0);
      const end = Math.min(w * 0.09, h * 0.3);
      slab(0, 0, w, h, [[0, '#34373a'], [0.5, '#212325'], [1, '#131415']], 4);
      // Pattes soudées, au ras du boîtier.
      row(upper, -h * 0.47, h * 0.07, TIN);
      row(lower, h * 0.47, h * 0.07, TIN);
      if (g.male) {
        slab(0, 0, w - end * 2.4, h * 0.66, [[0, '#3f4346'], [0.5, '#2a2d2f'], [1, '#1a1c1d']], 5);
        row(upper, -h * 0.25, h * 0.17, GOLD);
        row(lower, h * 0.25, h * 0.17, GOLD);
      } else {
        slab(0, 0, w - end * 2.2, h * 0.78, [[0, '#08090a'], [1, '#17191a']], 4);
        rim('rgb(150 156 154 / .4)', 1);
        row(upper, -h * 0.29, h * 0.2, GOLD);
        row(lower, h * 0.29, h * 0.2, GOLD);
      }
      slab(0, 0, w - end * 3.6, h * 0.31, [[0, '#4a4e51'], [0.4, '#2f3234'], [1, '#1c1e1f']], 4);
      rim('rgb(0 0 0 / .55)', 1.2);
      // Renforts dorés aux deux bouts.
      ears(0, end, h * 0.74, GOLD);
    } else if (g.type === 'zif') {
      const ear = Math.min(h * 0.24, w * 0.09);
      slab(0, 0, w, h, [[0, '#efe9d8'], [0.5, '#d9d2bd'], [1, '#b4ac94']], 3);
      ears(h * 0.24, ear, h * 0.46, TIN);
      // Fentes de l'isolant, et les lames qui pincent la nappe.
      row(g.pins, -h * 0.24, h * 0.46, [[0, '#4b463a'], [1, '#322e26']], 0.62);
      row(g.pins, -h * 0.26, h * 0.42, GOLD, 0.36);
      row(g.pins, -h * 0.485, h * 0.05, TIN);
      // Le verrou basculant, du côté où entre la nappe.
      slab(0, h * 0.27, w - ear * 2.1, h * 0.4, [[0, '#4d4f50'], [0.25, '#2f3132'], [0.8, '#1d1e1f'], [1, '#0d0e0e']], 5);
      rim('rgb(0 0 0 / .6)', 1.2);
      slab(0, h * 0.475, w - ear * 2.1, h * 0.05, 'rgb(0 0 0 / .55)');
    } else if (g.type === 'shield') {
      slab(0, 0, w, h, [[0, '#f0f2f1'], [0.35, '#bfc4c2'], [0.6, '#d8dcda'], [1, '#8c9290']], 3);
      row(g.pins, -h * 0.4, h * 0.2, [[0, '#2b2d2e'], [1, '#161718']], 1.05);
      row(g.pins, -h * 0.42, h * 0.15, GOLD, 0.5);
      // Ressorts de masse découpés dans la tôle, et la lèvre où entre la fiche.
      const x0 = g.pins[0].a;
      const x1 = g.pins[g.pins.length - 1].a;
      const n = Math.max(4, Math.round(Math.abs(x1 - x0) / (h * 1.05)));
      for (let i = 0; i < n; i++) {
        const x = x0 + ((i + 0.5) / n) * (x1 - x0);
        slab(x, h * 0.31, h * 0.34, h * 0.13, 'rgb(38 41 41 / .85)', 2);
        slab(x, h * 0.325, h * 0.2, h * 0.09, TIN, 2);
      }
      slab(0, h * 0.475, w * 0.985, h * 0.05, [[0, '#6c7270'], [1, '#3d4241']]);
      ears(h * 0.05, Math.min(h * 0.32, w * 0.05), h * 0.8, TIN);
    } else if (g.type === 'wire') {
      const ear = Math.min(h * 0.2, w * 0.12);
      slab(0, 0, w, h, [[0, '#f3eedf'], [0.5, '#e0d9c5'], [1, '#bcb49c']], 4);
      // Le logement ouvert de la fiche, et ses lames.
      slab(0, h * 0.17, w - ear * 2.4, h * 0.62, [[0, '#6f6857'], [0.3, '#8f8772'], [1, '#aea68f']], 3);
      rim('rgb(70 62 44 / .6)', 1.4);
      row(g.pins, h * 0.07, h * 0.4, TIN, 0.26);
      row(g.pins, -h * 0.46, h * 0.1, TIN, 0.34);
      for (const s of [-1, 1]) slab(s * (w / 2 - ear * 0.62), h * 0.24, ear * 0.7, h * 0.4, TIN, 2);
    } else if (g.type === 'port') {
      // Coque en tôle pliée : couture au milieu, deux ressorts découpés, lèvre au bord de la carte.
      slab(0, 0, w, h, [[0, '#f4f6f5'], [0.3, '#c0c5c3'], [0.55, '#e0e4e2'], [1, '#8b9190']], h * 0.06);
      rim('rgb(40 45 44 / .5)', 1.5);
      slab(0, -h * 0.28, w * 0.012, h * 0.44, 'rgb(40 45 44 / .5)');
      for (const s of [-1, 1]) {
        slab(s * w * 0.27, h * 0.14, w * 0.15, h * 0.34, 'rgb(48 52 51 / .8)', 3);
        slab(s * w * 0.27, h * 0.16, w * 0.1, h * 0.26, TIN, 3);
      }
      slab(0, h * 0.46, w, h * 0.08, [[0, '#7c8280'], [1, '#474c4b']]);
    } else if (g.type === 'coax') {
      const r = Math.min(w, h) * 0.42;
      slab(0, 0, r * 2.3, r * 2.3, [[0, '#e9e3d2'], [1, '#bdb59d']], 5);
      const ring = (R, stops) => { ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fillStyle = tone(stops, -R, R); ctx.fill(); };
      ring(r, GOLD);
      rim('rgb(60 42 12 / .7)', 1);
      ring(r * 0.76, [[0, '#5e4a20'], [1, '#c79f49']]);
      ring(r * 0.62, [[0, '#ded7c3'], [1, '#f2eddd']]);
      ring(r * 0.2, GOLD);
      rim('rgb(60 42 12 / .7)', 1);
    } else if (g.type === 'header') {
      const s = g.step;
      for (const p of g.pins) slab(p.a, p.b, s * 0.97, s * 0.97, [[0, '#3b3e40'], [0.5, '#232526'], [1, '#141516']], s * 0.16);
      for (const p of g.pins) { slab(p.a, p.b, s * 0.27, s * 0.27, GOLD, s * 0.03); rim('rgb(0 0 0 / .5)', 1); }
    }
    ctx.restore();
  }
  return { of, tag, draw };
})();
