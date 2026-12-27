/* Où poser les deux pointes : une pointe posée, où l'autre donne une valeur, et pourquoi
 * ailleurs il ne se passe rien. Aucun écran ici, seulement la règle. */
const SondeGuide = (() => {
  const B = SondeBench;

  // La pointe qui va à la masse. En diode, les réparateurs y mettent la rouge : le courant de
  // l'appareil sort par elle et remonte dans les diodes de protection des puces.
  const ground = (mode) => (mode === 'd' ? 'red' : 'black');
  const line = (mode) => (mode === 'd' ? 'black' : 'red');
  const other = (tip) => (tip === 'red' ? 'black' : 'red');
  const NAME = { red: 'la rouge', black: 'la noire' };

  const known = (pin) => !!pin && !pin.miss && pin.net.kind !== 'nc';
  const atGround = (bench, pin) => known(pin) && bench.root(pin.net) === bench.ground;

  // Les réglages qui se mesurent aux deux bouts d'une même pièce.
  const ENDS = { o: 'rl', b: 'rl', c: 'c', d: 'd' };
  const mate = (pin) => (known(pin) && pin.part && !pin.part.absent && pin.part.pins.length === 2 ? pin.part.pins.find((p) => p !== pin) : null);

  /* L'endroit proposé pour l'autre pointe : l'autre bout de la pièce quand le réglage le demande,
   * sinon la masse la plus proche. Rien si la pointe est déjà à la masse : à toi de choisir la ligne. */
  function partner(bench, mode, pin) {
    if (!known(pin)) return null;
    const end = mate(pin);
    if (end && known(end)) {
      const kind = SondeBoard.family(pin.part);
      if ((ENDS[mode] || '').includes(kind)) return end;
      if (!atGround(bench, pin) && atGround(bench, end)) return end;
    }
    return atGround(bench, pin) ? null : B.groundNear(bench, pin);
  }

  /* Ce qui se passe avec les deux pointes posées.
   * kind : « value » (une valeur à lire), « unknown » (quelque chose, mais M9T ne sait pas quoi),
   * « nothing » (rien à lire ici) ou « alert » (mesure interdite sous tension). */
  function reads(bench, { mode, power, red, black }) {
    const nothing = (why, want) => ({ kind: 'nothing', why, want: want || { v: null, lo: null, hi: null, sure: '', why } });
    for (const p of [red, black]) {
      if (!p) return nothing('');
      if (p.miss) return nothing(p.part ? `La pointe est sur le dessus de ${p.part.name}. Le boîtier ne conduit pas le courant : vise une broche.` : 'La pointe est sur le vernis de la carte. Il isole : vise une broche ou une soudure.');
      if (p.net.kind === 'nc') return nothing('Cette broche n’est reliée à rien.');
    }
    const want = B.expect(bench, { mode, red: red.net, black: black.net, power });
    if (want.alert) return { kind: 'alert', why: want.why, want };
    const [a, b] = [bench.root(red.net), bench.root(black.net)];
    if (red === black) return nothing('Les deux pointes sont au même endroit.', want);
    // En bip, en ohms et en diode, masse sur masse donne zéro : le vrai multimètre sonne.
    if (a === b && a === bench.ground && 'vc'.includes(mode) && !(mate(red) === black)) return nothing('Les deux pointes sont à la masse.', want);
    if (mode === 'v') {
      if (a === b) return nothing('Les deux pointes sont sur la même ligne : il n’y a pas de différence de tension entre elles.', want);
      if (want.hi !== null && Math.max(Math.abs(want.lo), Math.abs(want.hi)) <= 0.1) return nothing(power === 'off' ? 'La carte est débranchée : aucune tension nulle part.' : want.why || 'Cette ligne reste à 0 V.', want);
    }
    if (mode === 'c' && want.hi === null && !bench.caps.some((c) => { const [x, y] = [bench.root(c.a), bench.root(c.b)]; return (x === a && y === b) || (x === b && y === a); })) return nothing('Aucun condensateur entre ces deux points.', want);
    return { kind: want.hi === null ? 'unknown' : 'value', why: want.why, want };
  }

  /* Les points où la pointe de mesure donne une valeur, l'autre étant à la masse.
   * strong : les alimentations présentes, les plus utiles. best : un seul point par ligne, pour la vue de loin. */
  function lines(bench, { mode, power, side, hidden }) {
    const strong = [];
    const weak = [];
    const best = [];
    if (!bench.ground) return { strong, weak, best };
    // Carte débranchée, en volts : où viser une fois la carte allumée.
    const live = mode === 'v' && power === 'off' ? 'on' : power;
    const near = bench.groups.get(bench.ground)[0];
    const here = (p) => bench.board.flat || p.side === 'O' || p.side === side;
    for (const [r, nets] of bench.groups) {
      if (r === bench.ground || nets.every((n) => n.kind === 'nc')) continue;
      const net = nets.find((n) => n.kind === 'pwr') || nets[0];
      const got = reads(bench, { mode, power: live, red: { net }, black: { net: near } });
      if (got.kind !== 'value') continue;
      const rail = net.kind === 'pwr' && !got.want.idle; // pas encore là : la carte n'est que branchée
      let top = null;
      for (const n of nets) {
        if (n.kind === 'nc') continue;
        for (const p of n.pins) {
          if (!here(p) || hidden(p)) continue;
          (rail ? strong : weak).push(p);
          if (rail && (!top || p.r > top.r)) top = p;
        }
      }
      if (top) best.push(top);
    }
    return { strong, weak, best };
  }

  // Rayon de ce qu'une pointe peut toucher : tout le plot d'une vis ou d'un ressort, pas seulement son centre.
  const size = (p) => {
    if (!p.part || p.part.pins.length !== 1) return p.r;
    const [x0, y0, x1, y1] = p.part.extent;
    return Math.max(p.r, Math.min(x1 - x0, y1 - y0) / 2);
  };

  // Les masses : les plus proches de l'autre pointe, et les grosses, faciles à toucher.
  function grounds(bench, { pin, side, hidden }) {
    const here = (p) => bench.board.flat || p.side === 'O' || p.side === side;
    const all = bench.ground ? bench.groups.get(bench.ground).flatMap((n) => n.pins).filter((p) => here(p) && !hidden(p)) : [];
    const one = (list, n) => {
      const seen = new Set();
      const out = [];
      for (const p of list) {
        if (out.length >= n) break;
        if (p.part && seen.has(p.part)) continue;
        seen.add(p.part);
        out.push(p);
      }
      return out;
    };
    const big = one(all.slice().sort((a, b) => size(b) - size(a)), 24);
    const near = known(pin) ? one(all.filter((p) => p !== pin).sort((a, b) => Math.hypot(a.x - pin.x, a.y - pin.y) / Math.min(3, 0.5 + size(a) / 15) - Math.hypot(b.x - pin.x, b.y - pin.y) / Math.min(3, 0.5 + size(b) / 15)), 10) : [];
    return { near, big };
  }

  /* La broche à mesurer sur une pièce choisie par son nom : une qui se touche, qui donne une valeur
   * dans ce réglage, et de préférence une alimentation. La masse seulement s'il n'y a qu'elle. */
  function start(bench, part, { mode, power, hidden }) {
    const cold = bench.ground ? bench.groups.get(bench.ground)[0].pins[0] : null;
    const live = mode === 'v' && power === 'off' ? 'on' : power;
    const score = (p) => {
      if (!known(p)) return 0;
      if (atGround(bench, p)) return 1;
      const value = cold && reads(bench, { mode, power: live, [line(mode)]: p, [ground(mode)]: cold }).kind === 'value';
      return 2 + (hidden(p) ? 0 : 8) + (value ? 4 : 0) + (p.net.kind === 'pwr' ? 2 : 0);
    };
    return part.pins.map((p) => [score(p), p]).reduce((a, b) => (b[0] > a[0] ? b : a), [-1, null])[1];
  }

  /* Une bille sous une puce ne se touche pas : le point le plus proche de la même ligne qui se
   * touche, sur la même face si possible. */
  function instead(bench, pin, hidden) {
    if (!known(pin) || !hidden(pin)) return null;
    let best = null;
    let least = Infinity;
    for (const n of bench.groups.get(bench.root(pin.net)) || [pin.net]) for (const p of n.pins) {
      if (p === pin || hidden(p) || (p.part && p.part.pins.length < 2 && !p.part.name)) continue;
      const far = !bench.board.flat && p.side !== 'O' && pin.side !== 'O' && p.side !== pin.side;
      const d = Math.hypot(p.x - pin.x, p.y - pin.y) + (far ? 1e5 : 0) + (n === pin.net ? 0 : 400);
      if (d < least) { least = d; best = p; }
    }
    return best;
  }

  /* Comment se mesure la pièce touchée, en une phrase. Dit seulement ce que le réglage choisi
   * change : rien quand il n'y a rien à ajouter. */
  function about(bench, mode, pin) {
    const part = pin && pin.part;
    if (!part || !part.name) return '';
    const name = part.name;
    if (part.absent) return `${name} n’est pas montée sur cette version de la carte : seules ses pastilles se mesurent.`;
    const kind = SondeBoard.family(part);
    const two = part.pins.length === 2;
    const end = mate(pin);
    if (kind === 'y') return `${name} est un quartz : le multimètre ne dit pas s’il oscille, il faut un oscilloscope.`;
    if (kind === 'c' && two) {
      if (mode === 'c') return '';
      if ('ob'.includes(mode)) return `${name} est un condensateur : il ne laisse pas passer le courant continu. Presque 0 Ω entre ses deux bouts : la ligne est en court-circuit, sauf sur une alimentation de processeur.`;
      return atGround(bench, end) || atGround(bench, pin) ? `${name} est un condensateur : la ligne d’un côté, la masse de l’autre. Les deux pointes tiennent dessus.` : '';
    }
    if (kind === 'r' && two) return mode === 'o' ? '' : `${name} est une résistance : en Ω, une pointe à chaque bout donne sa valeur.`;
    if (kind === 'l' && two) return mode === 'b' ? `${name} doit bipper d’un bout à l’autre. Sinon, elle est coupée.` : `${name} laisse passer le courant : même ligne aux deux bouts. Pour la tester, choisis le bip et mets une pointe à chaque bout.`;
    if (kind === 'x' && /^F\d/i.test(name) && two) return mode === 'b' ? `${name} est un fusible : il doit bipper d’un bout à l’autre.` : `${name} est un fusible : pour le tester, choisis le bip et mets une pointe à chaque bout.`;
    if (kind === 'd' && two) return mode === 'd' ? `${name} est une diode : une valeur dans un sens, OL dans l’autre. Inverse les pointes pour voir les deux.` : `${name} est une diode : elle se teste au réglage diode, une pointe à chaque bout.`;
    if (kind === 'q') return `${name} est un transistor : mesure chaque patte par rapport à la masse.`;
    return '';
  }

  // Ce que montre un multimètre qui ne touche rien.
  const idle = (mode) => (mode === 'v' ? '0,00 V' : mode === 'c' ? '0,000 nF' : 'OL');

  return { ground, line, other, NAME, known, atGround, mate, partner, reads, lines, grounds, size, start, instead, about, idle };
})();
