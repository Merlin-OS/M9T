/* Écriture au trait, comme le marquage au laser d'une puce ou la sérigraphie d'un circuit :
 * chaque lettre est tracée d'un seul trait d'épaisseur constante, bouts arrondis.
 * Grille de 12 de haut. Chaque point est « xy » en hexadécimal ; « ( » arrondit les angles. */
const SondeStrokes = (() => {
  const GLYPHS = {
    0: '7:(30707C0C0030', 1: '3:02303C', 2: '7:(030070750C 0C7C', 3: '7:(0200707636 (36767C0C0A', 4: '7:5C500878', 5: '7:700005 (05757C0C0A',
    6: '7:(7270000C7C7505', 7: '7:00702C', 8: '7:(307076060030 (36767C0C0636', 9: '7:(0A0C7C70000777',
    A: '8:0C408C 1878', B: '7:0C00 (00707606 (06767C0C', C: '7:(7370000C7C79', D: '8:0C00 (00808C0C', E: '6:60000C6C 0656', F: '6:60000C 0656',
    G: '8:(8380000C8C87 8757', H: '8:000C 808C 0686', I: '0:000C', J: '5:(505C0C09', K: '7:000C 7007 347C', L: '6:000C6C', M: '8:0C0048808C', N: '8:0C008C80',
    O: '8:(40808C0C0040', P: '7:0C00 (00707707', Q: '8:(40808C0C0040 588D', R: '7:0C00 (00707707 377C', S: '7:(73700006767C0C09', T: '8:0080 404C',
    U: '8:(000C8C80', V: '8:004C80', W: 'A:002C538CA0', X: '8:008C 800C', Y: '8:004680 464C', Z: '7:00700C7C',
    '-': '4:0747', _: '7:0D7D', '.': '0:0B0C', ',': '1:1B0E', '/': '6:600C', '+': '6:0767 343A', '(': '3:(30000C3C', ')': '3:(00303C0C', ':': '0:0304 0A0B', '=': '6:0565 0969', '#': '8:202C 606C 0484 0888',
    k: '5:000C 5409 275C', m: '8:040C (0604444C (4644848C', n: '5:040C (0604545C', p: '5:040F (04545C0C', h: '5:000C (0604545C', z: '5:04540C5C', µ: '6:040F (040C6C64', Ω: '8:0C3C (3C090080895C 5C8C',
  };
  const GAP = 3.4;
  const known = new Map();
  const glyph = (c) => GLYPHS[c] || GLYPHS[c.toUpperCase()];
  // Une écriture que ce tracé ne connaît pas est laissée à la police normale.
  const knows = (text) => [...text].every((c) => c === ' ' || c === '\u202f' || c === '\u00a0' || glyph(c));

  function shape(text) {
    let made = known.get(text);
    if (made) return made;
    const path = new Path2D();
    let at = 0;
    for (const c of text) {
      const g = glyph(c);
      if (!g) { at += 5; continue; }
      const [wide, lines] = g.split(':');
      for (const raw of lines.split(' ')) {
        const round = raw[0] === '(';
        const s = round ? raw.slice(1) : raw;
        const pts = [];
        for (let i = 0; i < s.length; i += 2) pts.push([at + parseInt(s[i], 16), parseInt(s[i + 1], 16) - 6]);
        const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
        path.moveTo(...pts[0]);
        for (let i = 1; i < pts.length; i++) {
          const last = i === pts.length - 1;
          if (!round || last) { path.lineTo(...pts[i]); continue; }
          const before = far(pts[i - 1], pts[i]) * (i === 1 ? 1 : 0.5);
          const after = far(pts[i], pts[i + 1]) * (i === pts.length - 2 ? 1 : 0.5);
          path.arcTo(...pts[i], ...pts[i + 1], Math.min(3.4, before, after));
        }
      }
      at += parseInt(wide, 16) + GAP;
    }
    if (known.size > 6000) known.clear();
    made = { path, wide: Math.max(1, at - GAP) };
    known.set(text, made);
    return made;
  }

  // `size` vaut la taille d'une police ordinaire : la capitale en fait 70 %.
  const zoom = (size) => (size * 0.7) / 12;
  const width = (text, size) => shape(text).wide * zoom(size);
  function write(ctx, text, x, y, size, color, edge) {
    const { path, wide } = shape(text);
    const k = zoom(size);
    ctx.save();
    ctx.translate(x - (wide * k) / 2, y);
    ctx.scale(k, k);
    ctx.lineCap = ctx.lineJoin = 'round';
    const line = Math.max(0.95, size * 0.078) / k;
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = line + 3 / k;
      ctx.stroke(path);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = line;
    ctx.stroke(path);
    ctx.restore();
  }
  return { knows, width, write, shape, GLYPHS };
})();
