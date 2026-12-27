/* Vérification de la carte : cherche ce qui est absent, contradictoire ou douteux
 * dans le fichier, et le dit. Rien n'est corrigé en silence : ce que les lecteurs
 * ont écarté ou redressé figure aussi dans le rapport.
 *
 * Chaque contrôle renvoie { code, level, title, why, n, items }.
 *   level : 'bad' grave, 'warn' à regarder, 'info' à savoir, 'ok' rien trouvé.
 *   items : jusqu'à 200 exemples { text, pin | part | net }.
 */
var SondeCheck = (function () {
  'use strict';

  const pinName = (p) => (p.part ? p.part.name + ', broche ' + (p.num || '#' + p.order) : p.orphan ? 'Broche sans composant' : 'Point de test' + (p.name ? ' ' + p.name : ''));
  const fr = (n) => n.toLocaleString('fr');

  // Ce que les lecteurs notent en ouvrant le fichier.
  const NOTES = {
    'pin-coord': ['bad', 'Broches à la position illisible', 'Elles ne sont pas affichées : M9T ne place jamais un point au hasard.'],
    'nail-coord': ['bad', 'Points de test à la position illisible', 'Ils ne sont pas affichés.'],
    'outline-coord': ['warn', 'Morceaux de contour illisibles', 'Ils manquent sur le dessin.'],
    'trace-coord': ['warn', 'Morceaux de piste illisibles', 'Ils manquent sur le dessin.'],
    'pin-orphan': ['bad', 'Broches rattachées à un composant qui n’existe pas', 'Leur position est affichée, mais le fichier ne dit pas à quel composant elles appartiennent.'],
    'part-unreadable': ['bad', 'Composants illisibles', 'Leur description est incomplète dans le fichier.'],
    'net-unknown': ['bad', 'Broches reliées à une ligne qui n’existe pas', 'Elles sont affichées sans liaison.'],
    'node-unknown': ['warn', 'Liaisons vers une broche qui n’existe pas', 'Le fichier relie des lignes à des broches qu’il ne décrit nulle part. Ces liaisons sont ignorées.'],
    'shape-unknown': ['warn', 'Composants sans empreinte', 'Le fichier les nomme sans donner leurs broches.'],
    'nail-conflict': ['warn', 'Points de test posés sur une autre ligne', 'Le point de test et la broche au même endroit n’ont pas le même nom de ligne. Vérifie au multimètre.'],
    'no-copper': ['info', 'Ouvertures sans cuivre, retirées', 'Ce sont des ouvertures dans la pâte à souder, pas des broches : on ne peut rien y mesurer.'],
    'pad-filler': ['info', 'Tailles de pastilles factices', 'Le fichier écrit la même taille partout. M9T les estime d’après l’écart entre les broches.'],
    'pad-shape': ['info', 'Pastilles à la forme incohérente', 'Leur forme empiète sur la voisine. Elles sont dessinées rondes, à leur place exacte.'],
    pour: ['info', 'Bords de zones de cuivre', 'Ils ne sont pas dessinés comme des pistes.'],
    mirrored: ['info', 'Carte enregistrée en miroir, remise à l’endroit', 'Presque toutes les puces étaient numérotées à l’envers. Le bouton « Retourner en miroir » annule ce choix.'],
    'bottom-straight': ['info', 'Dessous déjà vu à travers la carte', 'Ce fichier n’écrit pas le dessous comme les autres. Les vias le prouvent.'],
    'axis-found': ['info', 'Hauteur de carte absente, retrouvée grâce aux vias', 'Elle sert à superposer les deux faces.'],
    'axis-guess': ['warn', 'Hauteur de carte absente', 'Le dessous est peut-être décalé par rapport au dessus.'],
    'arc-found': ['info', 'Arrondis du contour retrouvés', 'Le fichier les écrit comme de simples traits partant du centre. M9T retrouve l’arc grâce au rayon, et le contour se ferme exactement.'],
    recentred: ['warn', 'Composants décalés dans le fichier, recalés sur leurs pistes', 'Le fichier donne la position de leur centre, mais les dessine à partir de leur première broche. Leurs pistes montrent la vraie place, à 1 mil près.'],
    'pads-version': ['warn', 'Version du format jamais essayée', 'M9T a été vérifié avec une autre version des .pcb PADS. Contrôle quelques composants avant de t’y fier.'],
    'pad-code': ['info', 'Pastilles d’une forme inconnue', 'Leur position est exacte, leur taille est estimée.'],
    'box-text': ['info', 'Cadres élargis par du texte, resserrés', 'Le fichier compte le texte imprimé dans la taille des composants. M9T recentre le cadre sur les broches.'],
    'part-box': ['bad', 'Broches hors de l’encombrement de leur composant', 'Le fichier dit où s’arrête chaque composant, et ces broches en sortent. Leur position est douteuse.'],
    'net-empty': ['warn', 'Lignes sans aucune broche', 'Le fichier les nomme sans rien y relier.'],
    'net-twice': ['bad', 'Une même ligne porte deux noms', 'Le premier nom est gardé.'],
    'net-short': ['warn', 'Lignes au nombre de liaisons inattendu', 'Le fichier annonce un autre nombre de liaisons que celui qu’il contient.'],
    'net-unnamed': ['info', 'Lignes sans nom', 'Le fichier relie ces broches entre elles sans nommer la ligne.'],
    'outline-lines': ['info', 'Contour pris dans les lignes dessinées', 'Le fichier ne déclare pas de contour, mais des lignes fermées entourent les composants.'],
    guessed: ['warn', 'Format inconnu, compris par déduction', 'M9T a reconnu les colonnes de ce fichier tout seul, et les distances entre broches le confirment. Compare quand même quelques broches avec la vraie carte.'],
    'guess-side': ['warn', 'Face des composants inconnue', 'Le fichier ne la donne pas : tout est affiché dessus.'],
    'guess-net': ['warn', 'Lignes inconnues', 'Le fichier ne dit pas quelles broches sont reliées.'],
    zones: ['info', 'Zones de cuivre non dessinées', 'Les masses et alimentations en grandes surfaces ne sont pas affichées. Les liaisons entre broches sont complètes.'],
    'tracks-none': ['info', 'Aucune piste dans ce fichier', 'Il dit quelles broches sont reliées, pas par où passe le cuivre. M9T n’en invente pas.'],
    'tracks-unread': ['warn', 'Pistes non affichées', 'Ce fichier contient des pistes que M9T ne sait pas encore lire. Les liaisons entre broches sont complètes.'],
    'unit-wrong': ['info', 'Unité mal annoncée', 'Le fichier annonce des millimètres, mais ses dimensions sont en mils. M9T les lit en mils.'],
  };

  // Ce que chaque contrôle dit quand il ne trouve rien.
  const CLEAR = {
    counts: 'Le fichier contient tout ce qu’il annonce', clash: 'Aucune broche superposée à celle d’une autre ligne', twice: 'Aucune broche écrite en double',
    overlap: 'Aucune pastille à cheval sur une autre ligne', missed: 'Aucune pastille à côté de sa piste', outside: 'Toutes les broches sont sur la carte', names: 'Chaque repère est unique',
    bare: 'Tous les composants ont des broches', alone: 'Aucune ligne à une seule broche', outline: 'Le contour est complet', upside: 'Aucune face ne semble en miroir',
    sided: 'Le dessus et le dessous sont identifiés', size: 'Les dimensions sont plausibles', 'guess-pads': 'La taille des pastilles vient du fichier', 'guess-parts': 'Le cadre des composants vient du fichier',
    'plan-doubt': 'Aucune pièce à l’aspect incertain', 'plan-kind': 'Aucun repère trompeur', 'plan-lack': 'La taille des petites pièces vient du fichier',
  };

  function run(board) {
    const out = [];
    const add = (code, level, title, why, list, n = list.length) => out.push(n ? { code, level, title, why, n, items: list.slice(0, 200) } : { code, level: 'ok', title: CLEAR[code] || title, why: '', n: 0, items: [] });

    for (const [code, entry] of board.log || []) {
      const [level, title, why] = NOTES[code] || ['info', code, ''];
      add(code, level, title, why, entry.items.map((text) => ({ text, part: board.partByName.get(text) })), entry.n);
    }

    // Fichier coupé : il annonce plus de choses qu'il n'en contient.
    const names = { parts: ['composants', 'trouvés'], pins: ['broches', 'trouvées'], nails: ['points de test', 'trouvés'], outline: ['points de contour', 'trouvés'] };
    const short = Object.keys(names).filter((k) => board.expected && board.expected[k] !== undefined && board.counts[k] !== undefined && board.expected[k] !== board.counts[k]);
    if (board.expected && Object.keys(board.expected).length) add('counts', 'bad', 'Le fichier ne contient pas tout ce qu’il annonce', 'Il a sans doute été coupé pendant un téléchargement ou une copie.',
      short.map((k) => ({ text: `${names[k][0]} : ${fr(board.expected[k])} dans l’en-tête, ${fr(board.counts[k])} ${names[k][1]}` })));

    // Deux broches au même endroit.
    const spots = new Map();
    for (const p of board.pins) {
      const id = Math.round(p.x) + ',' + Math.round(p.y);
      if (!spots.has(id)) spots.set(id, []);
      spots.get(id).push(p);
    }
    const clash = [];
    const twice = [];
    const under = [];
    const faces = (a, b) => board.flat || a.side === 'O' || b.side === 'O' || a.side === b.side;
    for (const list of spots.values()) {
      for (let i = 1; i < list.length; i++) {
        const q = list.slice(0, i).find((o) => faces(o, list[i]));
        if (!q) continue;
        const item = { text: `${pinName(list[i])} (${list[i].net.name}) sur ${pinName(q)} (${q.net.name})`, pin: list[i] };
        if (q.net !== list[i].net && q.part && q.part === list[i].part && (q.net.kind === 'nc' || list[i].net.kind === 'nc')) under.push(item);
        else if (q.net !== list[i].net) clash.push(item);
        else if (q.part === list[i].part) twice.push(item);
      }
    }
    add('clash', 'bad', 'Broches superposées sur des lignes différentes', 'Deux broches ne peuvent pas être au même endroit sans être reliées. L’une des deux est fausse dans le fichier.', clash);
    add('under', 'info', 'Pastilles sans ligne posées sur une broche de la même puce', 'Souvent un découpage de la grosse pastille du dessous. Fie-toi à la broche qui porte un nom de ligne.', under);
    add('twice', 'info', 'Broches écrites en double', 'Même endroit, même ligne : sans conséquence.', twice);

    // Deux pastilles de lignes différentes qui se touchent : impossible sur une vraie carte.
    const deep = (a, b) => {
      const r = Math.min(a.pad.w, a.pad.h) / 2;
      const pts = a.pad.round ? (() => { const c = SondeGeo.capsule(a); return [[c.x1, c.y1], [c.x2, c.y2]]; })() : SondeGeo.corners(a);
      const inset = a.pad.round ? r : 0;
      pts.push([a.x + a.pad.dx, a.y + a.pad.dy]);
      return Math.min(...pts.map(([x, y]) => SondeGeo.distance(b, x, y))) - inset;
    };
    const overlap = [];
    for (const p of board.pins) {
      if (!p.pad) continue;
      const r = Math.hypot(p.pad.w, p.pad.h) / 2;
      for (const q of board.pinsIn(p.x - r, p.y - r, p.x + r, p.y + r)) {
        if (q.id <= p.id || !q.pad || q.net === p.net || !faces(p, q)) continue;
        if (Math.hypot(p.x - q.x, p.y - q.y) < 1.5) continue; // déjà signalé
        if (Math.min(deep(p, q), deep(q, p)) > -1.5) continue;
        overlap.push({ text: `${pinName(p)} (${p.net.name}) et ${pinName(q)} (${q.net.name})`, pin: p });
      }
    }
    if (board.pins.some((p) => p.pad)) add('overlap', 'warn', 'Pastilles de lignes différentes qui se chevauchent', 'La position de l’un des composants, ou la forme de ses pastilles, est sans doute fausse dans le fichier.', overlap);

    // Pastilles que leur piste rate de peu.
    const missed = [];
    for (const p of board.pins) {
      const t = p.net.traces;
      if (!p.pad || !t.length || p.net.kind === 'nc' || p.net.kind === 'gnd') continue;
      const bit = board.flat || p.side === 'O' ? 3 : p.side === 'T' ? 1 : 2;
      let gap = Infinity;
      for (let i = 0; gap > 0 && i < t.length; i += 6) {
        if (!(t[i + 4] & bit)) continue;
        const half = (t[i + 5] || 0) / 2;
        for (const q of [0, 2]) gap = Math.min(gap, SondeGeo.distance(p, t[i + q], t[i + q + 1]) - half);
        const near = SondeGeo.closest(p.x + p.pad.dx, p.y + p.pad.dy, t[i], t[i + 1], t[i + 2], t[i + 3]);
        gap = Math.min(gap, SondeGeo.distance(p, near[0], near[1]) - half);
      }
      for (let i = 0; gap > 0 && i < p.net.vias.length; i += 3) gap = Math.min(gap, SondeGeo.distance(p, p.net.vias[i], p.net.vias[i + 1]) - 8);
      if (gap >= 2 && gap < 25) missed.push({ text: `${pinName(p)} (${p.net.name}), à ${Math.round(gap)} mils de sa piste`, pin: p });
    }
    const drawn = board.nets.some((n) => n.traces.length) && board.pins.some((p) => p.pad);
    if (drawn) add('missed', 'warn', 'Pastilles à côté de leur piste', 'La piste de leur ligne passe tout près sans les toucher. Leur position ou leur taille est peut-être fausse. C’est normal si un plan de cuivre fait la liaison.', missed);

    // Hors du contour.
    const outside = [];
    if (!board.outlineGuessed) {
      const loops = board.outline.map((path) => {
        const xs = path.map((p) => p[0]);
        const ys = path.map((p) => p[1]);
        return { path, box: { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } };
      });
      for (const p of board.pins) {
        let hits = 0;
        for (const l of loops) if (SondeOutline.within(l.box, p.x, p.y, 0) && SondeOutline.inside(l.path, p.x, p.y)) hits++;
        if (hits % 2) continue;
        const reach = (p.pad ? Math.max(p.pad.w, p.pad.h) / 2 : p.r) + 2;
        if (loops.some((l) => SondeOutline.within(l.box, p.x, p.y, reach) && SondeOutline.toEdge(l.path, p.x, p.y) <= reach)) continue;
        outside.push({ text: pinName(p) + ' (' + p.net.name + ')', pin: p });
      }
    }
    if (!board.outlineGuessed) add('outside', 'warn', 'Broches hors de la carte', 'Elles tombent à côté du contour, ou dans une découpe. C’est normal pour un connecteur qui dépasse, sinon le contour ou la position est faux.', outside);

    // Repères utilisés plusieurs fois.
    const count = new Map();
    for (const p of board.parts) count.set(p.name, (count.get(p.name) || 0) + 1);
    const again = [...count].filter(([, n]) => n > 1).map(([name, n]) => ({ text: `${name}, ${n} fois`, part: board.partByName.get(name) }));
    add('names', 'warn', 'Repères utilisés par plusieurs composants', 'Le fichier range les liaisons par repère : celles de ces composants peuvent être mélangées.', again);

    add('bare', 'info', 'Composants sans aucune broche', 'Le fichier les cite sans dire où ils sont. Ils ne sont pas affichés.', board.bare.map((p) => ({ text: p.name })));

    const alone = board.nets.filter((n) => n.kind !== 'nc' && n.pins.length === 1);
    add('alone', 'info', 'Lignes à une seule broche', 'Elles ne mènent nulle part dans ce fichier. Souvent un point de test oublié, ou une broche volontairement en l’air.', alone.map((net) => ({ text: net.name, net })));

    // Contour.
    if (board.outlineGuessed) add('outline', 'warn', 'Contour de carte absent', 'Le cadre en pointillés est une estimation autour des composants.', [], 1);
    else add('outline', 'warn', 'Contour incomplet', 'M9T a relié les morceaux par un trait pointillé : ces bords ne sont pas dans le fichier.', board.outlineAdded.map(([a, b]) => ({ text: `raccord de ${Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]))} mils` })));

    // Sens des faces, d'après la numérotation des puces.
    // Il faut assez de puces numérotées sur chaque face pour juger.
    const v = board.votes;
    const upside = [];
    const fair = v && !board.flat && v.top.ccw + v.top.cw >= 4 && v.bottom.ccw + v.bottom.cw >= 4;
    if (fair) {
      if (v.bottom.ccw >= 4 && v.bottom.ccw > 4 * v.bottom.cw && v.top.ccw > v.top.cw) upside.push({ text: `dessous : ${v.bottom.ccw} puces à l’envers sur ${v.bottom.ccw + v.bottom.cw}` });
      if (v.top.cw >= 4 && v.top.cw > 4 * v.top.ccw && v.bottom.cw > v.bottom.ccw) upside.push({ text: `dessus : ${v.top.cw} puces à l’envers sur ${v.top.ccw + v.top.cw}` });
    }
    if (fair) add('upside', 'bad', 'Une des deux faces semble en miroir', 'Les puces de cette face sont numérotées à l’envers. Les positions vues à travers la carte peuvent être fausses.', upside);

    add('sided', 'info', 'Dessus et dessous choisis d’après la disposition du fichier', 'Rien d’autre ne permet de les distinguer. S’ils sont inversés, utilise « Échanger les faces ».', [], board.sided === 'layout' ? 1 : 0);

    // Dimensions invraisemblables.
    const b = board.bounds;
    const w = (b.x1 - b.x0) * 0.0254;
    const t = (b.y1 - b.y0) * 0.0254;
    add('size', 'warn', 'Dimensions invraisemblables', 'L’unité du fichier est peut-être mal lue.', Math.max(w, t) > 1200 || Math.max(w, t) < 4 ? [{ text: `${w.toFixed(1)} sur ${t.toFixed(1)} mm` }] : []);

    // Ce qui est estimé plutôt que lu.
    const guessed = board.pins.filter((p) => p.guessed).length;
    add('guess-pads', 'info', 'Tailles de pastilles estimées', 'Le fichier ne donne pas leur taille. Leur position, elle, est exacte.', [], guessed);
    const loose = board.parts.filter((p) => !p.real).length;
    add('guess-parts', 'info', 'Cadres de composants estimés', 'Le fichier ne donne pas leur contour : le cadre entoure les broches.', [], loose);

    // Ce que le schéma prouve de l'aspect des pièces, et ce qu'il laisse en doute.
    const mended = board.parts.filter((p) => p.auto);
    if (mended.length) add('fixed', 'info', 'Corrigées par toi', 'Ton choix passe avant le fichier et le schéma.', mended.map((p) => ({ text: p.name + (p.absent ? ' : non montée' : ''), part: p })));
    const off = board.parts.filter((p) => p.absent && !p.auto);
    if (off.length) add('plan-off', 'info', 'Non montées d’après le ' + (board.planned ? 'schéma' : 'fichier'), 'Seules leurs pastilles sont dessinées.', off.map((p) => ({ text: p.name, part: p })));
    if (board.planned) {
      const say = (p, text) => ({ text: p.name + ' : ' + text, part: p });
      const known = ['', 'plan', 'like', 'file', 'fix'];
      const { family, FAMILIES } = SondeBoard;
      add('plan-doubt', 'warn', 'Pièces à l’aspect incertain', 'Le schéma ne suffit pas à prouver leur taille ou leur type. Ce sont les seules à comparer avec la vraie carte.', board.parts.map((p) => [p, SondePlan.proof(p)]).filter(([, why]) => !known.includes(why)).map(([p, why]) => say(p, why)));
      add('plan-kind', 'info', 'Repères trompeurs', 'Leur valeur dans le schéma dit une autre nature que leur nom. Elles sont dessinées selon le schéma.', board.parts.filter((p) => p.named && !p.auto && family(p) !== p.named).map((p) => say(p, FAMILIES[family(p)][0].toLowerCase())));
      const choice = board.parts.filter((p) => p.spec && p.spec.option && !p.absent);
      if (choice.length) add('plan-option', 'info', 'Montées selon la version de la carte', 'Le schéma les réserve à certaines versions. Elles sont dessinées, mais peuvent manquer sur la tienne.', choice.map((p) => say(p, p.spec.option)));
      const none = board.parts.filter((p) => !p.spec && p.pins.length > 1);
      if (none.length) add('plan-none', 'info', 'Composants que le schéma ne décrit pas', 'Leur repère n’y est pas, ou rien de lisible ne l’accompagne.', none.map((p) => ({ text: p.name, part: p })));
    } else add('plan-lack', 'info', 'Schéma non associé', 'Sans lui, la taille et le type des petites pièces sont estimés d’après leurs broches. Dépose le PDF du schéma sur la carte pour les prouver.', [], board.parts.filter((p) => !p.real && p.pins.length === 2).length);

    const order = { bad: 0, warn: 1, info: 2, ok: 3 };
    out.sort((a, c) => order[a.level] - order[c.level]);
    const cannot = [
      !(board.expected && Object.keys(board.expected).length) && 'Fichier complet : ce format n’annonce pas son contenu',
      !drawn && 'Pastilles et pistes : le fichier ne donne pas les deux',
      board.outlineGuessed && 'Broches hors de la carte : le contour est absent',
      !fair && 'Faces en miroir : trop peu de puces numérotées sur l’une des faces',
    ].filter(Boolean);
    const total = (level) => out.filter((c) => c.level === level).length;
    return { checks: out, cannot, bad: total('bad'), warn: total('warn'), info: total('info'), ok: total('ok') };
  }

  // Le même rapport, en texte.
  function text(board, report) {
    const names = { bad: 'GRAVE', warn: 'À REGARDER', info: 'À SAVOIR', ok: 'BON' };
    const lines = [`Vérification de ${board.fileName}`, `Format ${board.format}, ${fr(board.parts.length)} composants, ${fr(board.pins.length)} broches, ${fr(board.nets.length)} lignes`, ''];
    for (const c of report.checks) {
      lines.push(`[${names[c.level]}] ${c.title}${c.n ? ' : ' + fr(c.n) : ''}`);
      if (c.level === 'ok') continue;
      if (c.why) lines.push('  ' + c.why);
      for (const i of c.items) lines.push('  - ' + i.text);
      if (c.items.length && c.n > c.items.length) lines.push(`  … et ${fr(c.n - c.items.length)} autres`);
    }
    for (const c of report.cannot) lines.push('[IMPOSSIBLE À VÉRIFIER] ' + c);
    return lines.join('\r\n') + '\r\n';
  }

  return { run, text, pinName };
})();
