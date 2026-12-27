/* Le banc d'essai : ce qu'un multimètre devrait lire entre deux points d'une carte saine.
 * Tout vient du boardview et du schéma : noms des lignes, tensions écrites, valeurs des pièces.
 * L'intérieur des puces est inconnu. Quand il compte, M9T donne une fourchette ou une limite,
 * et le dit : jamais un nombre inventé. Aucun accès à l'interface ici.
 *
 * sure : 'plan' écrit dans le schéma, 'name' lu dans le nom de la ligne, 'calc' calculé avec les
 *        pièces, 'usual' ordre de grandeur habituel, '' inconnu.
 */
var SondeBench = (function () {
  'use strict';

  // États de l'alimentation, dans l'ordre où la carte les traverse.
  const POWER = { off: 'Débranchée', plug: 'Branchée, éteinte', on: 'Allumée' };

  // Positions du multimètre. ranges : calibres d'un appareil courant, en unité de base.
  const DIAL = {
    v: { label: 'Tension continue', sign: 'V⎓', unit: 'V', ranges: [0.2, 2, 20, 200] },
    o: { label: 'Résistance', sign: 'Ω', unit: 'Ω', ranges: [200, 2e3, 2e4, 2e5, 2e6, 2e7] },
    d: { label: 'Diode', sign: '⏵|', unit: 'V', ranges: [2] },
    b: { label: 'Continuité', sign: '•))', unit: 'Ω', ranges: [200] },
    c: { label: 'Condensateur', sign: '⊣⊢', unit: 'F', ranges: [2e-9, 2e-8, 2e-7, 2e-6, 2e-5, 2e-4, 2e-3] },
  };
  const BEEP = 30; // en dessous, un multimètre courant bipe

  // ------------------------------------------------------- valeurs des pièces

  const SCALE = { p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, '': 1, r: 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
  // « 4,7 kΩ », « 10K 1% 0402 », « 4R7 », « 0,1 µF 16 V » → un nombre en ohms ou en farads, sinon null.
  function amount(kind, text) {
    const t = String(text || '').trim().replace(/(\d),(\d)/g, '$1.$2').replace(/[µμ]/g, 'u').replace(/[ΩΩ]/g, 'ohm');
    let m;
    if (kind === 'r') {
      if ((m = /^R(0\d+)\b/.exec(t))) return parseFloat('0.' + m[1]); // R005
      if ((m = /^(\d+)([RrKkM])(\d+)\b/.exec(t))) return parseFloat(m[1] + '.' + m[3]) * SCALE[m[2].replace('R', 'r')];
      if ((m = /^(\d*\.?\d+)\s*(m|k|K|M|G)?\s*(ohms?|OHMS?|R|E)?(?![A-Za-z0-9])/.exec(t))) return parseFloat(m[1]) * SCALE[m[2] || ''];
    } else if (kind === 'c') {
      if ((m = /^(\d+)([pnuPNU])(\d+)F?\b/.exec(t))) return parseFloat(m[1] + '.' + m[3]) * SCALE[m[2].toLowerCase()];
      if ((m = /^(\d*\.?\d+)\s*([pnumPNUM])[Ff]?(?![A-Za-z0-9])/.exec(t))) return parseFloat(m[1]) * SCALE[m[2].toLowerCase()];
    }
    // Écritures des fabricants : « 0.1U_0402_16V7K », « SCD1U16V2KX-3GP ».
    const spec = t && SondeNotation.read(kind, String(text).trim());
    return spec && spec.value && spec.value !== text ? amount(kind, spec.value) : null;
  }

  // ------------------------------------------------- tension d'après le nom

  // Le nombre dit la sortie du régulateur, pas la ligne : PPBUS_5VS2_VIN est l'entrée du 5 V.
  const FEED = /(^|_)(VIN|PVIN|DCIN|VBUS)\d*(_|$)|PPBUS|BOOT|BST_|_BST|DISCH|SNUB|_GATE/i;
  function nameVolts(name) {
    let best = null;
    for (const one of name.split('/')) {
      if (FEED.test(one)) continue;
      const n = one.toUpperCase().replace(/^[+_]*/, (s) => (s ? '+' : ''));
      let m;
      let v = null;
      if ((m = /(?:^|[^0-9.])(\d{1,2})V(\d{1,3})(?![0-9])/.exec(n))) v = parseFloat(m[1] + '.' + m[2]); // 3V3, 0V805
      else if ((m = /(?:^|[^0-9.])(\d{1,2})[.PD](\d{1,3})V/.exec(n))) v = parseFloat(m[1] + '.' + m[2]); // +1.8V, 1P05V, 1D8V
      else if ((m = /V(\d)[P.](\d{1,3})(?![0-9])/.exec(n))) v = parseFloat(m[1] + '.' + m[2]); // V1P8, +V3.3A
      else if ((m = /(?:VCC|VDD|VDDIO|VCCIO)_?(\d)[.V](\d{1,3})(?![0-9])/.exec(n))) v = parseFloat(m[1] + '.' + m[2]); // VCC_1.8
      else if ((m = /(?:^|[^0-9.A-Z])(\d{1,2})V(?![0-9])/.exec(n)) || (m = /^(?:PP|P)(\d{1,2})V(?![0-9])/.exec(n))) {
        v = +m[1];
        if (v === 3) v = 3.3; // sur PC, « +3VS » et « +3VALW » sont du 3,3 V
      }
      if (v !== null && v > 0 && v <= 60 && best === null) best = v;
    }
    return best;
  }

  // Tensions connues par l'usage, quand rien n'est écrit : une fourchette, pas une valeur.
  const USUAL = [
    // VBUS nomme aussi l'entrée « bus » d'un capteur de courant : seul celui d'un port USB fait 5 V.
    [/^\W*(PP_?)?V(CC|DD)?_?BUS|(USB|TYPE_?C|CONN?|PORT|CHG|PP)\w*VBUS|^VUSB/i, 4.75, 5.25, 5, 'Un chargeur USB-C peut monter jusqu’à 20 V après négociation.'],
    [/VPH_PWR|VSYS|^(PP_)?VDD_MAIN|VCC_MAIN/i, 3.4, 4.4, 3.8, 'Suit la tension de la batterie.'],
    [/^(PP_)?(V?BATT?|VBAT|BATT_VCC)/i, 3.4, 4.4, 3.8, 'Suit la batterie : 3,4 à 4,4 V par élément. Une batterie de portable en compte plusieurs.'],
    [/^PPBUS/i, 8.4, 16, null, 'Le bus principal d’un Mac : souvent 12 à 13 V sur un portable, près de 16 V sur un iMac.'],
    [/RTC/i, 2.6, 3.4, 3, 'Alimentée par la pile, même carte débranchée.'],
  ];

  // ------------------------------------------------------ quand elle est là

  // plug : dès que la carte est branchée. on : seulement allumée. maybe : allumée et si la fonction sert.
  function awake(name) {
    const n = name.toUpperCase();
    if (/(\d|_|^)[A-Z0-9]*SW(_|$)|S0SW|AWAKESW|S2SW|_FET(_|$)/.test(n) && !/SWITCH/.test(n)) return 'maybe';
    if (/(LCD|BKLT|BKL|BL_|CAM|FAN|ENET|LAN|WLAN|WIFI|SPKR|HDMI|TOUCH|HDD|ODD)/.test(n)) return 'maybe';
    if (/(^|[_\d])(AON|ALW\w?|ALWAYS|AUX|STB|STBY|S5|DSW|G3H|G3HOT|RTC|SB)(_|$)|\dVALW|\dV_?L$|VLP$|\dVL$|DCIN|DC_IN|ADP|(^|_)VIN\d*(_|$)|\d+VB$|PPBUS/.test(n)) return 'plug';
    if (/(^|[_\d])(S[0-4]\w?|SUS|RUN|AWAKE)(_|$)|\dVS$|\dV_?S$|(CPU|GPU|SOC|DDR|DRAM|CORE|VDDQ)/.test(n)) return 'on';
    return '';
  }

  // ------------------------------------------------------- lecture de la carte

  /* Prépare une carte : lignes réunies par une pièce de résistance presque nulle, réseau des
   * résistances, tension de chaque ligne. valueOf(part) rend la valeur, corrigée ou non par
   * l'utilisateur. board.rails : tensions lues dans le schéma, { nom: volts }. */
  function study(board, valueOf) {
    const value = valueOf || ((p) => p.value);
    const up = new Map(board.nets.map((n) => [n, n]));
    const root = (n) => {
      while (up.get(n) !== n) { up.set(n, up.get(up.get(n))); n = up.get(n); }
      return n;
    };
    const real = (n) => n.kind !== 'nc';
    const gnds = board.nets.filter((n) => n.kind === 'gnd');
    for (const g of gnds) up.set(root(g), root(gnds[0]));
    const ground = gnds.length ? root(gnds[0]) : null;
    // La masse absorbe : une ligne reliée à elle par 0 Ω est à la masse.
    const join = (a, b) => {
      const [x, y] = [root(a), root(b)];
      if (x === y) return;
      if (ground && (x === root(ground))) up.set(y, x); else up.set(x, y);
    };

    const res = [];
    const caps = [];
    const semi = [];
    const bridges = []; // pièces qui prolongent une ligne : bobines, ferrites, fusibles, 0 Ω
    let blind = 0; // résistances sans valeur lue
    for (const part of board.parts) {
      if (part.absent) continue;
      const nets = [...new Set(part.pins.map((p) => p.net))].filter(real);
      const kind = SondeBoard.family(part);
      const name = part.name.replace(/^N_/, '');
      if (kind === 'd') { semi.push(part); continue; }
      const link = (list) => { for (const n of list.slice(1)) join(list[0], n); bridges.push({ part, nets: list }); };
      if (/^(F|FU|PF|XW|SHORT|NT)\d/i.test(name) && nets.length === 2) { link(nets); continue; }
      if (kind === 'l' && nets.length === 2) { link(nets); continue; }
      if (kind === 'r') {
        const ohms = amount('r', value(part));
        if (ohms === null) { if (nets.length === 2) blind++; continue; }
        // Résistance de mesure à quatre broches : les fils de mesure touchent la ligne.
        if (nets.length > 2) { if (nets.length <= 4 && ohms <= 0.1 && part.pins.length <= 4) link(nets); continue; }
        if (nets.length < 2) continue;
        if (ohms <= 0.1) link(nets); else res.push({ part, a: nets[0], b: nets[1], ohms });
      } else if (kind === 'c' && nets.length === 2) {
        const farads = amount('c', value(part));
        caps.push({ part, a: nets[0], b: nets[1], farads });
      }
    }

    const bench = { board, value, root, ground: ground && root(ground), res, caps, semi, bridges, blind, groups: new Map(), wires: new Map(), levels: new Map() };
    for (const n of board.nets) {
      if (!real(n)) continue;
      const r = root(n);
      if (!bench.groups.has(r)) bench.groups.set(r, []);
      bench.groups.get(r).push(n);
    }
    for (const one of res) {
      const [a, b] = [root(one.a), root(one.b)];
      if (a === b) continue;
      for (const [x, y] of [[a, b], [b, a]]) {
        if (!bench.wires.has(x)) bench.wires.set(x, []);
        bench.wires.get(x).push({ to: y, g: 1 / one.ohms, one });
      }
    }
    for (const [r, nets] of bench.groups) bench.levels.set(r, levelOf(bench, r, nets));
    // PPBUS_AON_PORT, sans valeur écrite, est le même bus que PPBUS_AON, avant son interrupteur.
    for (const [r, L] of bench.levels) {
      const mine = L.sure !== 'plan' && L.sure !== 'name' && L.from && /^PPBUS_[A-Z0-9]+/i.exec(L.from.name);
      if (!mine) continue;
      const twin = [...bench.levels.values()].find((x) => x.from && (x.sure === 'plan' || x.sure === 'name') && x.from.name.toUpperCase().startsWith(mine[0].toUpperCase()));
      if (twin) bench.levels.set(r, { ...twin, from: L.from, sure: 'usual', why: `Même bus que ${twin.from.name}, à ${volts(twin.v)}.` });
    }
    bench.input = inputOf(bench);
    // Par définition, l'arrivée est là dès que la carte est branchée.
    if (bench.input && bench.input.level) bench.input.level.when = 'plug';
    return bench;
  }

  // Tension nominale d'un groupe de lignes réunies.
  function levelOf(bench, r, nets) {
    if (r === bench.ground) return { v: 0, lo: 0, hi: 0, sure: 'calc', when: 'plug', why: 'Reliée à la masse.' };
    const rails = bench.board.rails || {};
    const size = (n) => n.pins.length;
    const list = nets.slice().sort((a, b) => size(b) - size(a));
    const when = (list.map((n) => (n.kind === 'pwr' ? awake(n.name) : '')).filter(Boolean))[0] || '';
    const level = (v, slack, sure, from, why) => ({ v, lo: v * (1 - slack), hi: v * (1 + slack), sure, from, when, why });
    // Une ligne de décharge vide l'alimentation à l'arrêt : sa tension vient de ses résistances.
    const plan = list.filter((n) => !/DISCH/i.test(n.name) && Object.prototype.hasOwnProperty.call(rails, n.name) && rails[n.name] > 0);
    const named = list.filter((n) => n.kind === 'pwr' && nameVolts(n.name) !== null);
    const core = list.some((n) => n.rule === 'core');
    const via = (n) => (n === list[0] ? '' : ` (${n.name}, de l’autre côté de la même ligne)`);
    if (plan.length) {
      const n = plan[0];
      const v = rails[n.name];
      if (core) return { v, lo: Math.min(0.5, v * 0.6), hi: v * 1.08, sure: 'plan', from: n, when: when || 'on', core, why: `Le schéma écrit ${volts(v)}${via(n)}. La puce la règle selon la charge.` };
      return level(v, 0.05, 'plan', n, `Écrit dans le schéma : ${volts(v)}${via(n)}.`);
    }
    const file = list.find((n) => n.volt && SondeBoard.readValue(n.volt, 'v') > 0);
    if (file) return level(SondeBoard.readValue(file.volt, 'v'), 0.05, 'plan', file, 'Donnée par le fichier de la carte.');
    if (named.length && !core) return level(nameVolts(named[0].name), 0.05, 'name', named[0], `Lue dans le nom de la ligne${via(named[0])}.`);
    if (core) return { v: null, lo: 0.4, hi: 1.4, sure: 'usual', from: list[0], when: when || 'on', core, why: 'Alimentation de processeur : elle varie selon la charge, le plus souvent entre 0,5 et 1,2 V.' };
    for (const n of list) {
      if (n.kind !== 'pwr') continue;
      const u = USUAL.find((x) => x[0].test(n.name));
      if (u) return { v: u[3], lo: u[1], hi: u[2], sure: 'usual', from: n, when: /RTC/i.test(n.name) ? 'plug' : when, why: 'Tension habituelle de ce type de ligne. ' + u[4] };
    }
    return { v: null, lo: null, hi: null, sure: '', from: list[0], when, why: '' };
  }

  // Par où le courant entre : la plus haute tension qui touche un connecteur.
  function inputOf(bench) {
    let best = null;
    for (const net of bench.board.nets) {
      if (net.kind !== 'pwr') continue;
      const level = bench.levels.get(bench.root(net));
      // Plusieurs prises sur la ligne : le port USB d'abord, sinon la plus petite.
      const port = (p) => (/USB|TYPE.?C/i.test(p.part.value || '') ? 0 : 1000) + p.part.pins.length;
      const plug = net.pins.filter((p) => p.part && SondeBoard.family(p.part) === 'j').sort((a, b) => port(a) - port(b))[0];
      const said = /DCIN|DC_IN|ADP|PPBUS|VBUS|(^|_)VIN(_|$)|PORT|CHG/i.test(net.name);
      const v = level && level.v !== null ? level.v : 0;
      if (!said && v < 4.5) continue;
      const score = v + (plug ? 30 : 0) + (said ? 20 : 0) + (/PORT|DCIN|DC_IN|ADP|CONN|_IN(_|$)/i.test(net.name) ? 10 : 0) - (/(SPK|DISP|BKLT|FAN|LCD|USB|HDMI)/i.test(net.name) ? 25 : 0);
      if (!best || score > best.score) best = { net, plug: plug ? plug.part : null, level, score };
    }
    return best;
  }

  // --------------------------------------------------- réseau de résistances

  /* Réduit le réseau à quelques nœuds en éliminant les autres un par un (étoile → triangle).
   * keep : nœuds gardés. Rend une table nœud → (nœud → conductance). Exact, et rapide : les
   * réseaux d'une carte ressemblent à des arbres. */
  function reduce(bench, start, keep) {
    const seen = new Set([start]);
    const todo = [start];
    const G = new Map();
    while (todo.length) {
      const n = todo.pop();
      const row = new Map();
      G.set(n, row);
      for (const w of bench.wires.get(n) || []) {
        row.set(w.to, (row.get(w.to) || 0) + w.g);
        if (seen.has(w.to)) continue;
        seen.add(w.to);
        // Au-delà d'un nœud gardé, rien ne compte plus.
        if (keep.has(w.to)) G.set(w.to, G.get(w.to) || new Map()); else todo.push(w.to);
      }
    }
    for (const [a, row] of G) for (const [b, g] of row) { if (!G.has(b)) G.set(b, new Map()); G.get(b).set(a, g); }
    const inner = [...G.keys()].filter((n) => !keep.has(n) && n !== start);
    while (inner.length) {
      let k = 0;
      for (let i = 1; i < inner.length; i++) if (G.get(inner[i]).size < G.get(inner[k]).size) k = i;
      const n = inner[k];
      inner[k] = inner[inner.length - 1];
      inner.pop();
      const row = [...G.get(n)];
      const sum = row.reduce((s, x) => s + x[1], 0);
      for (const [a] of row) G.get(a).delete(n);
      for (let i = 0; i < row.length; i++) {
        for (let j = i + 1; j < row.length; j++) {
          const g = (row[i][1] * row[j][1]) / sum;
          const [A, B] = [G.get(row[i][0]), G.get(row[j][0])];
          A.set(row[j][0], (A.get(row[j][0]) || 0) + g);
          B.set(row[i][0], (B.get(row[i][0]) || 0) + g);
        }
      }
      G.delete(n);
    }
    return G;
  }

  // Résistance entre deux groupes, par les seules résistances connues. Infinity : aucun chemin.
  function between(bench, a, b) {
    if (a === b) return 0;
    if (!bench.wires.has(a) || !bench.wires.has(b)) return Infinity;
    const G = reduce(bench, a, new Set([a, b]));
    const g = G.has(a) && G.get(a).get(b);
    return g ? 1 / g : Infinity;
  }

  // La pièce qui explique : la résistance la plus directe entre un groupe et un autre.
  const direct = (bench, a, b) => (bench.wires.get(a) || []).filter((w) => w.to === b).sort((x, y) => y.g - x.g)[0];

  // Tension d'un groupe dans un état d'alimentation.
  function level(bench, r, power) {
    const L = bench.levels.get(r);
    if (r === bench.ground) return { v: 0, lo: 0, hi: 0, sure: 'calc', why: 'C’est la masse.' };
    if (power === 'off') {
      if (L && L.from && /RTC|BATT?|VBAT/i.test(L.from.name)) return { ...L, why: L.why + ' Débranche aussi la batterie ou la pile.' };
      return { v: 0, lo: 0, hi: 0.05, sure: 'calc', why: 'Carte débranchée. Un condensateur peut garder un reste de tension quelques secondes.' };
    }
    if (L && L.hi !== null) {
      if (power === 'on') {
        const more = L.when === 'maybe' ? ' Elle peut rester à 0 V tant que la fonction qu’elle alimente n’est pas demandée.' : '';
        return { ...L, zero: L.when === 'maybe', why: L.why + more };
      }
      if (L.when === 'plug') return L;
      if (L.when) return { ...L, zero: true, idle: true, why: L.why + ' Carte branchée mais éteinte : souvent 0 V, elle n’arrive qu’au démarrage.' };
      return { ...L, zero: true, why: L.why + ' Son nom ne dit pas si elle est déjà là quand la carte est éteinte.' };
    }
    // Pas une alimentation : tirée vers une ou plusieurs lignes par des résistances.
    if (bench.wires.has(r)) {
      const fixed = new Set([...bench.levels].filter(([g, x]) => g !== r && (g === bench.ground || (x.v !== null && x.sure))).map(([g]) => g));
      const row = reduce(bench, r, fixed).get(r) || new Map();
      const ends = [...row].filter(([g]) => fixed.has(g));
      const sum = ends.reduce((s, x) => s + x[1], 0);
      if (sum > 0) {
        const at = (g) => (g === bench.ground ? 0 : bench.levels.get(g).v);
        const v = ends.reduce((s, [g, w]) => s + at(g) * w, 0) / sum;
        const [main] = ends.sort((x, y) => y[1] - x[1]);
        const one = direct(bench, r, main[0]);
        const lead = main[0] === bench.ground ? 'la masse' : nameOf(bench, main[0]);
        const by = one ? ` par ${one.one.part.name} (${ohms(one.one.ohms)})` : '';
        const rails = ends.filter(([g]) => g !== bench.ground).map(([g]) => bench.levels.get(g).when);
        const why = ends.length > 1 ? `Calculée avec les résistances reliées, surtout ${lead}${by}.` : `Au repos, tirée vers ${lead}${by}.`;
        return { v, lo: v * 0.93, hi: Math.max(v * 1.07, 0.05), sure: 'calc', pulled: true, zero: power === 'plug' && rails.some((w) => w !== 'plug'), why: why + ' Une puce peut la tirer à 0 V : c’est alors son signal, pas une panne.' };
      }
    }
    return { v: null, lo: null, hi: null, sure: '', why: 'C’est un signal entre des puces : sa tension dépend de ce qu’elles se disent. M9T ne peut pas la calculer.' };
  }

  // Le nom le plus parlant d'un groupe.
  function nameOf(bench, r) {
    const L = bench.levels.get(r);
    if (r === bench.ground) return 'la masse';
    return L && L.from ? L.from.name : bench.groups.get(r).slice().sort((a, b) => b.pins.length - a.pins.length)[0].name;
  }

  // --------------------------------------------------------------- mesurer

  const num = (x, d) => x.toFixed(d).replace('.', ',');
  const volts = (v) => String(v < 2 ? +v.toFixed(3) : +v.toPrecision(3)).replace('.', ',') + ' V';
  const ohms = (v) => (v >= 1e6 ? String(+(v / 1e6).toPrecision(3)) + ' MΩ' : v >= 1e3 ? String(+(v / 1e3).toPrecision(3)) + ' kΩ' : v >= 1 || v === 0 ? String(+v.toPrecision(3)) + ' Ω' : String(+(v * 1e3).toPrecision(3)) + ' mΩ').replace('.', ',');
  const farads = (v) => { const [k, u] = v >= 1e-3 ? [1e3, 'mF'] : v >= 1e-6 ? [1e6, 'µF'] : v >= 1e-9 ? [1e9, 'nF'] : [1e12, 'pF']; return String(+(v * k).toPrecision(3)).replace('.', ',') + ' ' + u; };
  const say = { v: volts, d: volts, o: ohms, b: ohms, c: farads };

  // Une ligne qui touche une puce ou un transistor peut lire moins que ses résistances.
  const hasChip = (bench, r) => (bench.groups.get(r) || []).some((n) => n.pins.some((p) => p.part && !p.part.absent && !'rclj'.includes(SondeBoard.family(p.part)) && p.part.pins.length > 1));

  /* Ce que devrait lire le multimètre. red, black : des lignes de la carte.
   * Rend { v, lo, hi, sure, why, alert } : v peut être null quand seule une fourchette est connue.
   * hi = Infinity : « OL » est normal. zero : 0 V est aussi un état normal. */
  function expect(bench, { mode, red, black, power }) {
    const none = (why, more) => ({ v: null, lo: null, hi: null, sure: '', why, ...more });
    if (!red || !black) return none('Pose les deux pointes.');
    if (red.kind === 'nc' || black.kind === 'nc') return none('Cette broche n’est reliée à rien.');
    const [a, b] = [bench.root(red), bench.root(black)];
    if (mode === 'v') {
      const [A, B] = [level(bench, a, power), level(bench, b, power)];
      if (a === b) return { v: 0, lo: 0, hi: 0.02, sure: 'calc', why: red === black ? 'Les deux pointes sont sur la même ligne.' : 'Les deux pointes sont aux deux bouts d’une même ligne.' };
      if (b === bench.ground) return A;
      if (A.hi === null || B.hi === null) return none((A.hi === null ? A : B).why);
      const v = A.v !== null && B.v !== null ? A.v - B.v : null;
      const [x, y] = [A.lo - B.hi, A.hi - B.lo];
      return { v, lo: x, hi: y, sure: A.sure === B.sure ? A.sure : 'calc', zero: A.zero || B.zero, why: `Différence entre ${nameOf(bench, a)} et ${nameOf(bench, b)}.` };
    }
    if (power !== 'off') return none('Débranche la carte : sous tension, cette mesure est fausse et peut abîmer le multimètre.', { alert: true });

    const path = between(bench, a, b);
    const chips = hasChip(bench, a) && hasChip(bench, b);
    const rail = [red, black].find((n) => n.kind === 'pwr');
    const toGround = a === bench.ground || b === bench.ground;
    const other = a === bench.ground ? black : red;
    if (a === b) {
      const same = red === black;
      const d = bridge(bench, red, black);
      return { v: 0, lo: 0, hi: mode === 'd' ? 0.01 : 1, sure: 'calc', beep: true, same: true, why: a === bench.ground ? 'Masse des deux côtés : c’est le geste pour vérifier un multimètre et ses cordons.' : same ? 'Les deux pointes sont sur la même ligne.' : `Même ligne, à travers ${d || 'des pièces de résistance presque nulle'}.` };
    }
    if (mode === 'c') {
      let sum = 0;
      let n = 0;
      let lost = 0;
      for (const c of bench.caps) {
        const [x, y] = [bench.root(c.a), bench.root(c.b)];
        if (!((x === a && y === b) || (x === b && y === a))) continue;
        n++;
        if (c.farads === null) lost++; else sum += c.farads;
      }
      if (!n) return none('Aucun condensateur ne relie directement ces deux points.');
      if (lost === n) return none(n > 1 ? `Les ${n} condensateurs entre ces deux points n’ont pas de valeur connue.` : 'Ce condensateur n’a pas de valeur connue.');
      return { v: sum, lo: sum * 0.5, hi: lost ? Infinity : sum * 1.3, sure: 'calc', n, why: (n > 1 ? `Somme de ${n} condensateurs en parallèle : sur la carte, on ne peut pas en mesurer un seul.` : 'Un seul condensateur entre ces deux points.') + (lost ? ` ${lost} de plus sans valeur connue : la lecture peut être plus haute.` : '') + (sum > 1e-4 ? ' La lecture met plusieurs secondes à se stabiliser.' : '') };
    }
    if (mode === 'd') {
      const part = bench.semi.find((p) => p.pins.length === 2 && p.pins.some((q) => bench.root(q.net) === a) && p.pins.some((q) => bench.root(q.net) === b));
      if (part) return { v: null, lo: 0.1, hi: Infinity, sure: 'usual', why: `${part.name} est une diode : environ 0,2 à 0,7 V dans un sens, OL dans l’autre. Une LED demande 1,6 V ou plus.` };
      if (path < BEEP) return { v: null, lo: 0, hi: Math.max(0.03, path * 0.0015), sure: 'calc', why: `Reliées par ${ohms(path)} : lecture presque nulle.` };
      if (!toGround) return none('En diode, pose la pointe noire ou la rouge à la masse. Entre deux lignes, la lecture dépend de l’intérieur des puces.');
      if (!hasChip(bench, bench.root(other))) return { v: null, lo: 0.2, hi: Infinity, sure: 'calc', why: 'Aucune puce sur cette ligne : OL, ou une valeur qui monte pendant que les condensateurs se chargent.' };
      const core = other.rule === 'core';
      if (core) return { v: null, lo: 0, hi: 0.4, sure: 'usual', core, why: 'Alimentation de processeur : presque 0 V est souvent normal. Seule une carte saine du même modèle tranche.' };
      const cap = path < 600 ? Math.min(0.9, path * 0.0015) : 0.9;
      return { v: null, lo: rail ? 0.05 : 0.15, hi: cap, sure: 'usual', why: 'Chute dans les diodes internes des puces : le plus souvent entre 0,3 et 0,7 V. La valeur exacte ne se calcule pas, elle se relève sur une carte saine.' + (a === bench.ground ? '' : ' Mets plutôt la pointe rouge à la masse et la noire sur la ligne : c’est le sens où ces diodes conduisent.') };
    }

    // Résistance et continuité.
    const by = direct(bench, a, b);
    const only = by && bench.wires.get(a).filter((w) => w.to === b).length === 1 && Math.abs(path - by.one.ohms) < by.one.ohms * 0.01;
    const how = only ? `C’est ${by.one.part.name}.` : `Calculée avec toutes les résistances entre ces deux points${by ? ', dont ' + by.one.part.name : ''}.`;
    if (path < Infinity && !(toGround && rail)) {
      const firm = !chips || path < 100;
      return { v: path, lo: firm ? path * 0.93 : path * 0.02, hi: path * 1.06 + 0.5, sure: 'calc', beep: path < BEEP, bound: !firm, why: how + (firm ? '' : ' Des puces sont en parallèle : lire un peu moins est normal, lire plus ne l’est pas.') };
    }
    if (toGround && rail) {
      const core = other.rule === 'core';
      const low = core ? 0 : 5;
      // Le temps que ses condensateurs montent au-dessus du seuil : un grand réservoir fait un bip bref.
      const farads = core ? null : expect(bench, { mode: 'c', red, black, power }).v;
      return { v: null, lo: low, hi: path * 1.06, sure: 'usual', core, beep: false, chirp: farads * BEEP >= 0.008 ? Math.min(0.25, farads * BEEP) : 0, why: core ? 'Alimentation de processeur : quelques ohms, parfois moins de 1 Ω, sans court-circuit. Seule une carte saine du même modèle tranche.'
        : 'Au-dessus de 5 Ω, pas de court-circuit franc. Le plus souvent, la lecture monte pendant que les condensateurs se chargent.' + (path < Infinity ? ` Elle ne peut pas dépasser ${ohms(path)} : ${by ? by.one.part.name : 'une résistance'} relie la ligne à la masse.` : '') };
    }
    // Tirée vers une alimentation : la lecture passe par elle, elle ne se calcule pas.
    const pull = toGround && (bench.wires.get(bench.root(other)) || []).find((w) => bench.levels.get(w.to) && bench.levels.get(w.to).v);
    if (pull) return { v: null, lo: 100, hi: Infinity, sure: 'usual', beep: false, why: `${pull.one.part.name} (${ohms(pull.one.ohms)}) la relie à ${nameOf(bench, pull.to)} : la lecture passe par cette alimentation et par les puces. Pour vérifier la résistance, mesure à ses deux bouts.` };
    return { v: null, lo: toGround ? 100 : 30, hi: Infinity, sure: 'usual', beep: false, why: chips ? 'Aucune résistance connue entre ces deux points. La lecture vient de l’intérieur des puces : souvent des kilo-ohms, ou OL.' : 'Rien ne relie ces deux points : OL.' };
  }

  // Les pièces qui relient deux noms d'une même ligne, dans l'ordre.
  function bridge(bench, from, to) {
    const back = new Map([[from, null]]);
    const todo = [from];
    while (todo.length) {
      const n = todo.shift();
      if (n === to) break;
      for (const b of bench.bridges) if (b.nets.includes(n)) for (const x of b.nets) if (!back.has(x)) { back.set(x, [n, b.part]); todo.push(x); }
    }
    if (!back.has(to)) return '';
    const names = [];
    for (let n = to; back.get(n); n = back.get(n)[0]) names.unshift(back.get(n)[1].name);
    return names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : '');
  }

  // ------------------------------------------------------------ l'afficheur

  // Calibre à choisir : le plus petit qui contient la valeur attendue.
  function rangeFor(mode, want) {
    const { ranges } = DIAL[mode];
    const top = want.v !== null ? Math.abs(want.v) : want.hi !== null && want.hi !== Infinity ? want.hi : want.lo;
    if (top === null || top === undefined) return mode === 'v' ? 20 : ranges[mode === 'o' ? 1 : 0];
    return ranges.find((r) => top * 1.05 < r) || ranges[ranges.length - 1];
  }

  // Le texte exact de l'écran, au calibre choisi : 1999 points, OL au-delà.
  function screen(mode, value, range) {
    if (value === null || value === undefined) return '';
    if (value === Infinity || Math.abs(value) >= range) return 'OL';
    const base = { c: [[1e-6, 1e9, 'nF'], [1e-3, 1e6, 'µF'], [1, 1e3, 'mF']], o: [[1e3, 1, 'Ω'], [1e6, 1e-3, 'kΩ'], [1e12, 1e-6, 'MΩ']], b: [[1e6, 1, 'Ω']], v: [[0.3, 1e3, 'mV'], [1e6, 1, 'V']], d: [[1e6, 1, 'V']] }[mode];
    const [, k, unit] = base.find((x) => range < x[0]) || base[base.length - 1];
    const digits = Math.max(0, 3 - Math.max(0, Math.floor(Math.log10((range * k) / 2 + 1e-9)) + 0));
    return num(value * k, Math.min(3, digits)) + ' ' + unit;
  }

  // En une ligne : ce que doit lire une carte saine.
  function text(mode, want) {
    if (want.alert) return 'Débranche d’abord la carte';
    if (want.hi === null) return 'Valeur inconnue';
    const f = say[mode];
    if (want.same) return mode === 'd' ? '0 V' : 'moins de 1 Ω';
    const zero = want.zero ? ', ou 0 V' : '';
    if (want.v !== null && want.bound) return `${f(want.v)}, ou un peu moins`;
    if (want.v !== null && want.core) return `de ${f(want.lo)} à ${f(want.hi)}${zero}`;
    if (want.v !== null) return (want.hi === Infinity ? 'au moins ' : 'environ ') + f(want.v) + zero;
    if (want.lo === 0 && want.core && want.hi === Infinity) return 'quelques ohms ou plus';
    if (want.hi === Infinity) return `plus de ${f(want.lo)}, ou OL`;
    if (!want.lo) return `moins de ${f(want.hi)}${zero}`;
    return `de ${f(want.lo)} à ${f(want.hi)}${zero}`;
  }

  // -------------------------------------------------------------- le verdict

  /* Compare la mesure de l'utilisateur à ce qui était attendu.
   * reads : 'short' court-circuit, 'dead' tension absente, 'open' coupure, 'off' autre écart. */
  function verdict(mode, m, want, type) {
    if (m === null) return { state: '', text: '' };
    if (want.alert) return { state: 'warn', text: 'Mesure sans valeur : la carte est branchée' };
    if (want.hi === null) return { state: '', text: 'Rien à comparer' };
    const size = m === Infinity ? Infinity : Math.abs(m);
    if (mode === 'v') {
      if (size <= 0.05 && want.hi > 0.1) {
        if (want.zero) return { state: 'warn', text: 'Ligne éteinte : peut être normal', reads: 'dead' };
        return { state: 'bad', text: 'Pas de tension', reads: 'dead' };
      }
      if (size >= want.lo - 0.02 && size <= want.hi + 0.02) return { state: 'ok', text: 'Conforme' };
      if (size < want.lo) return { state: size < want.lo * 0.9 ? 'bad' : 'warn', text: 'Trop basse', reads: size < want.lo * 0.5 ? 'dead' : 'off' };
      return { state: size > want.hi * 1.05 ? 'bad' : 'warn', text: 'Trop haute', reads: 'off' };
    }
    if (mode === 'c') {
      if (size >= want.lo && size <= want.hi) return { state: 'ok', text: 'Conforme' };
      return size < want.lo ? { state: 'warn', text: 'Trop faible : condensateur fatigué ou mesure gênée par la ligne', reads: 'off' } : { state: 'warn', text: 'Plus que prévu : d’autres condensateurs comptent', reads: 'off' };
    }
    if (want.same) {
      if (size <= (mode === 'd' ? 0.03 : 2)) return { state: 'ok', text: 'Conforme : la ligne passe' };
      return { state: 'bad', text: 'La ligne est coupée', reads: 'open' };
    }
    if (mode === 'd') {
      if (want.core) return size <= want.hi ? { state: '', text: 'Souvent normal ici : compare à une carte saine' } : { state: 'warn', text: 'Haut pour une alimentation de processeur', reads: 'off' };
      if (want.sure === 'calc' && want.hi < 0.1) return size <= want.hi + 0.02 ? { state: 'ok', text: 'Conforme' } : { state: 'bad', text: 'Liaison coupée', reads: 'open' };
      if (size < 0.02) return { state: 'bad', text: 'Court-circuit probable', reads: 'short' };
      if (size < want.lo) return { state: 'warn', text: 'Basse : confirme en résistance', reads: 'short' };
      if (size <= want.hi) return { state: 'ok', text: 'Dans la fourchette habituelle' };
      return size === Infinity ? { state: 'warn', text: 'OL : la pointe touche-t-elle bien ? Sinon ligne coupée', reads: 'open' } : { state: 'warn', text: 'Plus haute que d’habitude', reads: 'off' };
    }
    // Résistance
    if (want.v === null) {
      const { low, short } = type === 'core' ? { low: 0, short: 0 } : { low: want.lo, short: 2 };
      if (want.core) return size < 0.3 ? { state: 'warn', text: 'Très bas, même pour un processeur : compare à une carte saine', reads: 'short' } : { state: '', text: 'Possible pour un processeur : compare à une carte saine' };
      if (size <= short) return { state: 'bad', text: 'Court-circuit probable', reads: 'short' };
      if (size < low) return { state: 'warn', text: 'Bas : court-circuit partiel possible', reads: 'short' };
      if (size > want.hi) return { state: 'warn', text: 'Plus haut que possible : une résistance est coupée', reads: 'open' };
      return { state: 'ok', text: 'Pas de court-circuit' };
    }
    if (size > want.hi) return { state: 'bad', text: 'Trop haut : résistance coupée ou mal soudée', reads: 'open' };
    if (size >= want.v * 0.93 - 0.5) return { state: 'ok', text: 'Conforme' };
    if (want.bound && size >= want.v * 0.3) return { state: 'ok', text: 'Conforme : une puce est en parallèle' };
    if (size <= 2 && want.v > 10) return { state: 'bad', text: 'Court-circuit probable', reads: 'short' };
    return { state: 'warn', text: 'Bas : quelque chose est en parallèle', reads: 'off' };
  }

  // ------------------------------------------------- où poser les pointes

  /* Le meilleur endroit pour mesurer une ligne par rapport à la masse : un condensateur dont
   * l'autre bout est à la masse (les deux pointes au même endroit), sinon un point de test,
   * sinon la plus grande broche. side : face préférée. */
  function spot(bench, net, side) {
    const r = bench.root(net);
    const area = (p) => (p.pad ? Math.min(p.pad.w, p.pad.h) : p.r * 2);
    let best = null;
    const add = (pin, mate, score) => { if (!best || score > best.score) best = { pin, mate, score }; };
    const good = (p) => (side && !bench.board.flat && p.side !== 'O' && p.side !== side ? -40 : 0);
    for (const c of bench.caps) {
      const [x, y] = [bench.root(c.a), bench.root(c.b)];
      if (!((x === r && y === bench.ground) || (y === r && x === bench.ground)) || c.part.pins.length !== 2) continue;
      const [p, q] = bench.root(c.part.pins[0].net) === r ? c.part.pins : [c.part.pins[1], c.part.pins[0]];
      add(p, q, Math.min(area(p), 60) + 45 + good(p) + (p.net === net ? 10 : 0));
    }
    for (const n of bench.groups.get(r) || [net]) {
      for (const p of n.pins) {
        const f = p.part ? SondeBoard.family(p.part) : 'test';
        const probe = p.test || p.probe || f === 'test';
        if (!probe && ('u'.includes(f) || p.part.absent)) continue;
        add(p, null, Math.min(area(p), 60) + (probe ? 22 : 0) + good(p) + (n === net ? 10 : 0));
      }
    }
    if (!best) best = { pin: net.pins[0], mate: null, score: 0 };
    if (!best.mate) best.mate = groundNear(bench, best.pin);
    return best;
  }
  function groundNear(bench, pin) {
    let mate = null;
    let near = Infinity;
    for (const n of bench.ground ? bench.groups.get(bench.ground) : []) {
      for (const p of n.pins) {
        if (!bench.board.flat && p.side !== 'O' && pin.side !== 'O' && p.side !== pin.side) continue;
        if (p.part && (p.part.absent || SondeBoard.family(p.part) === 'u')) continue;
        const d = Math.hypot(p.x - pin.x, p.y - pin.y) / Math.min(4, 0.5 + (p.r || 5) / 15);
        if (d < near) { near = d; mate = p; }
      }
    }
    return mate;
  }

  /* Qui fabrique une ligne : la bobine et la puce derrière elle, sinon la pièce qui la relie à
   * une autre alimentation. Rend [{ part, text }], de la plus parlante à la moins. */
  function sources(bench, net) {
    const r = bench.root(net);
    const nets = bench.groups.get(r) || [net];
    const out = [];
    const seen = new Set();
    const add = (part, textOf) => { if (part && !seen.has(part)) { seen.add(part); out.push({ part, text: textOf }); } };
    for (const b of bench.bridges) {
      if (SondeBoard.family(b.part) !== 'l' || bench.root(b.nets[0]) !== r) continue;
      const small = b.nets.slice().sort((x, y) => x.pins.length - y.pins.length)[0];
      // La sortie hachée d'un régulateur se reconnaît à son nom. Une ferrite de filtrage n'en a pas.
      if (!/(^|_)(SW|LX|PH|PHASE|SWITCH|LXB?|VSW)[A-Z]?\d*(_|$)/i.test(small.name) || /BST|BOOST/i.test(small.name)) continue;
      const chip = small.pins.map((p) => p.part).find((p) => p && 'uq'.includes(SondeBoard.family(p)) && !p.absent);
      if (chip) { add(chip, 'fabrique cette ligne'); add(b.part, 'bobine de sortie'); }
    }
    for (const b of bench.bridges) if (/^P?(F|FU)\d/i.test(b.part.name) && nets.includes(b.nets[0])) add(b.part, 'fusible sur la ligne');
    for (const n of nets) for (const p of n.pins) if (p.part && SondeBoard.family(p.part) === 'q' && !p.part.absent) add(p.part, 'transistor sur la ligne');
    // Sinon, une puce qui touche à la fois cette ligne et une autre alimentation plus haute :
    // la plus petite est un interrupteur, la plus grosse un gestionnaire d'alimentation.
    if (!out.some((x) => x.text === 'fabrique cette ligne')) {
      const mine = (bench.levels.get(r) || {}).v;
      const pins = nets.flatMap((n) => n.pins).filter((p) => p.part && !p.part.absent && SondeBoard.family(p.part) === 'u');
      const chips = [...new Set(pins.map((p) => p.part))];
      const feeds = (c) => c.pins.some((p) => { const L = bench.levels.get(bench.root(p.net)); return L && L.v && mine && p.net.kind === 'pwr' && bench.root(p.net) !== r && L.v >= mine * 0.98; });
      // Un INA210 mesure le courant de la ligne, il ne la fabrique pas.
      const small = chips.filter((c) => c.pins.length <= 40 && !/^INA\d/i.test(bench.value(c) || '') && feeds(c)).sort((a, b) => a.pins.length - b.pins.length)[0];
      const pmu = chips.filter((c) => c.pins.length > 60 && c.pins.filter((p) => /(^|_)(LX|SW)\d*(_|$)|BUCK\d|LDO/i.test(p.net.name)).length >= 4)[0];
      if (pmu) add(pmu, 'fabrique cette ligne');
      else if (small) add(small, 'interrupteur ou petit régulateur sur la ligne');
    }
    return out.slice(0, 6);
  }

  return { POWER, DIAL, BEEP, study, expect, verdict, level, between, amount, nameVolts, awake, rangeFor, screen, text, say, spot, groundNear, sources, nameOf, bridge };
})();
