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
    for (const c of children.flat(5)) if (c !== null && c !== undefined && c !== false) el.append(c);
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
    real: true, // aspect de photo, ou schéma en couleurs
    opacity: 0.45,
    links: true,
    hidden: new Set(), // familles de composants masquées
    marks: { tests: true, vias: false, names: true },
    dev: false,
    panel: '',
    placing: false,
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
    // Les cartes dont M9T garde des mesures.
    boards: () => Object.keys(localStorage).filter((k) => k.startsWith('sonde:carte:')).map((k) => k.slice(12)),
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
    return { m: e.m || '', r: e.r || fileValue(net, mode) };
  }
  const fileValue = (net, mode) => ({ d: net.diode, v: net.volt })[mode] || '';

  function edit(kind, name, change) {
    const box = state.data[kind];
    const entry = box[name] || (box[name] = {});
    change(entry);
    const blank = (v) => !v || (typeof v === 'object' && Object.values(v).every((x) => !x));
    for (const k of Object.keys(entry)) if (blank(entry[k])) delete entry[k];
    if (!Object.keys(entry).length) delete box[name];
    if (kind === 'nets') reflag();
    else atelier.reset();
    save();
    paint();
  }

  function verdicts(net) {
    return Object.keys(MODES).map((mode) => Object.assign({ mode }, judge(entryOf(net, mode), mode, net.rule))).filter((v) => v.text && netData(net)[v.mode]);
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

  const PDF = /\.pdf$/i;

  // Une carte livrée en plusieurs fichiers .asc s'ouvre d'un seul coup.
  async function openFiles(list) {
    const files = [...list];
    const asc = files.filter((f) => /\.asc$/i.test(f.name));
    // Une carte et son schéma : on ouvre la carte, le schéma la complète.
    const plans = files.filter((f) => PDF.test(f.name));
    if (plans.length && files.length - plans.length === 1) {
      const file = files.find((f) => !plans.includes(f));
      await openFile(file);
      if (!state.board || state.board.fileName !== file.name) return;
      for (const f of plans) await openFile(f);
      return;
    }
    // Plusieurs cartes d'un coup : elles sont rangées, à toi de choisir laquelle ouvrir.
    if (files.length > 1 && !asc.length) return addAll(files);
    if (asc.length < 2) return files[0] && openFile(files[0]);
    const parts = await Promise.all(asc.map((f) => f.arrayBuffer().then((b) => new Uint8Array(b))));
    const name = asc[0].name.replace(/[-_ .]*(format|pins|nails|parts|nets)?\.asc$/i, '') || 'Carte';
    try {
      openBytes(new TextEncoder().encode(SondeParsers.joinASC(parts)), name + '.asc');
    } catch (e) {
      dialog('Impossible d’ouvrir ces fichiers', h('p', {}, e.message), [{ label: 'Fermer', main: true }]);
    }
  }

  function isBoard(bytes, name) {
    try {
      return !!SondeParsers.parseRaw(bytes, name, {}).pins.length;
    } catch (e) {
      return false;
    }
  }

  // Une archive .zip : la carte et son schéma en sortent, le reste est ignoré.
  async function openZip(bytes, name) {
    const wanted = /\.(brd2?|bvr|bdv|pcb|cad|fz|asc|kicad_pcb|ipc|d356|cae|pdf)$/i;
    let inside;
    try {
      const all = SondeParsers.unzip(bytes).filter((f) => !/\.(png|jpe?g|gif|bmp|webp|exe|dll|url|html?|docx?|xlsx?)$/i.test(f.name)).map((f) => ({ name: f.name, bytes: f.bytes(), sure: wanted.test(f.name) }));
      const other = all.filter((f) => !f.sure).sort((a, b) => b.bytes.length - a.bytes.length);
      // Extension inconnue : les fichiers que M9T sait lire. À défaut, le plus gros, pour dire pourquoi il est refusé.
      const extra = all.some((f) => f.sure && !PDF.test(f.name)) ? [] : other.filter((f) => isBoard(f.bytes, f.name)).slice(0, 1);
      const keep = all.filter((f) => f.sure || extra.includes(f));
      inside = (keep.length ? keep : other.filter((f) => !/\.(txt|md|csv|json)$/i.test(f.name)).slice(0, 1)).map((f) => new File([f.bytes], f.name));
    } catch (e) {
      return dialog('Impossible d’ouvrir ' + name, h('p', {}, e instanceof SondeParsers.BoardError ? e.message : 'Cette archive est abîmée.'), [{ label: 'Fermer', main: true }]);
    }
    if (!inside.length) return dialog('Aucune carte dans ' + name, h('p', {}, 'Cette archive ne contient ni boardview ni schéma que M9T sache lire, ou elle est protégée par un mot de passe.'), [{ label: 'Fermer', main: true }]);
    return openFiles(inside);
  }

  async function openFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4) return openZip(bytes, file.name);
    if (PDF.test(file.name)) return addPlan(bytes, file.name);
    if (/\.json$/i.test(file.name)) return restoreAll(bytes) || importMeasures(bytes);
    // Un tableau : la place des broches d'une carte, sinon les valeurs de la carte ouverte.
    if (/\.(csv|tsv)$/i.test(file.name) && !isBoard(bytes, file.name)) return importValues(bytes);
    openBytes(bytes, file.name);
  }

  function keys() {
    const saved = store.get('cles') || {};
    return { xzz: SondeCrypt.readKey(saved.xzz, 'xzz'), fz: SondeCrypt.readKey(saved.fz, 'fz') };
  }

  function openBytes(bytes, name) {
    let board;
    saveNow();
    const stored = store.get('carte:' + SondeBoard.fingerprint(bytes));
    try {
      board = SondeBoard.load(bytes, name, keys(), stored && stored.layout);
    } catch (e) {
      if (e instanceof SondeParsers.KeyError) return askKey(e.kind, e.wrong, () => openBytes(bytes, name));
      wanted = null;
      if (e instanceof SondeParsers.BoardError) {
        // Format inconnu : sa signature suffit pour l'étudier, sans donner la carte.
        const save = { label: 'Enregistrer le diagnostic', run: () => download(name.replace(/\.[^.]*$/, '') + ' - diagnostic.txt', '\ufeff' + e.sample, 'text/plain') };
        dialog('Impossible d’ouvrir ' + name, h('div', {}, h('p', {}, e.message), e.sample && h('p', { class: 'quiet' }, 'Le diagnostic décrit le format du fichier, pas son contenu : il sert à l’ajouter à M9T.')), [e.sample && save, { label: 'Fermer', main: true }].filter(Boolean));
      }
      else {
        console.error(e);
        dialog('Impossible d’ouvrir ' + name, h('p', {}, 'Le fichier est abîmé ou son format diffère de ce que M9T connaît.'), [{ label: 'Fermer', main: true }]);
      }
      return;
    }
    state.source = bytes;
    state.data = stored || { app: 'sonde', version: 1, file: name, parts: {}, nets: {} };
    setBoard(board, name);
    remember(board.id, board, bytes, name, true, joinPlan(board));
    if (wanted) arrive();
  }

  function setBoard(board, name) {
    state.board = board;
    SondePlan.correct(board, fixes());
    atelier.reset(true);
    state.outlinePath = new Path2D();
    for (const path of board.outline) {
      path.forEach(([x, y], i) => (i ? state.outlinePath.lineTo(x, y) : state.outlinePath.moveTo(x, y)));
      state.outlinePath.closePath();
    }
    state.sel = { part: null, pin: null, net: null };
    state.back = [];
    state.hover = null;
    state.report = null;
    state.panel = '';
    state.placing = false;
    state.hidden = new Set();
    $('display').hidden = true;
    state.view.side = 'T';
    state.view.rot = 0;
    reflag();
    document.body.classList.remove('empty');
    $('cards').setAttribute('aria-pressed', 'false');
    $('shelf').hidden = true;
    hideSim();
    nameBoard();
    aboutFile();
    $('sides').hidden = board.flat;
    const { bad } = report();
    if (bad) notice('Ce fichier contient des anomalies graves. Le rapport de vérification les détaille.', true);
    resize();
    fit();
    refresh();
  }

  function aboutFile() {
    const { board } = state;
    const name = board.fileName;
    const at = state.data.job && state.data.job.name;
    $('file-info').textContent = (at ? `Réparation : ${at}, ` : '') + ($('file-name').textContent === name ? '' : name.replace(/\s+/g, ' ') + ', ') + `${board.format}, ${plural(board.parts.length, 'composant', 'composants')}, ${plural(board.nets.length, 'net', 'nets')}`
      + (board.diodes ? `, ${plural(board.diodes, 'net avec sa diode de référence', 'nets avec leur diode de référence')}` : '')
      + (board.planned ? ', schéma associé' : '');
  }

  // En haut : le modèle quand il est connu, sinon le nom du fichier.
  function nameBoard() {
    const { id, fileName } = state.board;
    const known = shelf.cards.find((c) => c.id === id) || SondeShelf.describe(fileName);
    const name = known.brand || known.edited ? known.title : fileName;
    document.title = name + ' – M9T';
    $('file-name').textContent = name;
    $('file-name').title = fileName;
  }

  // --------------------------------------------------------- schéma PDF

  // Ce que le schéma dit de chaque composant : valeur, boîtier, taille, monté ou non.
  // La fenêtre reste vivante pendant la lecture.
  async function readPlan(bytes, board, step) {
    const pdf = SondePlan.open(bytes);
    const pages = [];
    let since = performance.now();
    for (let n = 0; n < pdf.pages; n++) {
      pages.push(pdf.texts(n));
      if (performance.now() - since < 30) continue;
      if (step) step(n + 1, pdf.pages);
      await new Promise((ok) => setTimeout(ok));
      since = performance.now();
    }
    const parts = SondePlan.gather(pages, board);
    if (SondePlan.trusted(parts, board)) return { parts, rails: SondePlan.rails(pages, board) };
    throw new SondeParsers.BoardError(pages.some((p) => p.length) ? 'Ce schéma ne nomme pas les composants de cette carte. C’est sans doute celui d’un autre modèle.' : 'Ce PDF ne contient que des images : M9T ne peut pas en lire le texte.');
  }

  // Les corrections de l'utilisateur, posées en dernier sur la carte affichée.
  const fixes = () => Object.fromEntries(Object.entries(state.data.parts).filter(([, d]) => d && d.fix).map(([name, d]) => [name, d.fix]));

  function applyPlan(board, parts, rails) {
    SondePlan.correct(board, {});
    SondePlan.apply(board, parts);
    if (state.board === board) SondePlan.correct(board, fixes());
    board.rails = rails || {};
    if (state.board !== board) return;
    state.report = null;
    thumb.key = '';
    aboutFile();
    refresh();
  }

  // À l'ouverture d'une carte : ce que son schéma avait déjà appris.
  async function joinPlan(board) {
    try {
      const plan = await SondeShelf.plan(board.id);
      if (plan) applyPlan(board, plan.parts, plan.rails);
    } catch (e) {
      console.error(e);
    }
  }

  // Les PDF trouvés tout seuls ne remplissent pas le disque : au-delà, M9T demande le fichier.
  const ROOM = 1e9;
  const planBytes = async (id) => (state.sheet && state.sheet.id === id ? state.sheet.bytes : SondeShelf.pdf(id));
  // Associe un schéma à une carte rangée. Rend le nombre de composants reconnus.
  async function attach(card, board, bytes, name, step, auto) {
    const { parts, rails } = await readPlan(bytes, board, step);
    applyPlan(board, parts, rails);
    if (card) {
      Object.assign(card, { plan: name, planned: SondePlan.VERSION, look: snapshot(board), drawn: SondeReal.VERSION });
      const kept = shelf.cards.reduce((n, c) => n + (c !== card && c.sheet ? c.sheet : 0), 0);
      const keep = !auto || kept + bytes.length < ROOM;
      try {
        if (keep) card.sheet = bytes.length;
        await SondeShelf.put(card, null, { parts, rails }, keep ? bytes : null);
      } catch (e) {
        // Plus de place pour le PDF : ce qu'il a appris est gardé quand même.
        if (!keep) throw e;
        delete card.sheet;
        await SondeShelf.put(card, null, { parts, rails });
      }
      renderShelf();
    }
    if (state.board === board) {
      state.sheet = { id: board.id, bytes };
      sheets.renew();
    }
    return board.parts.filter((p) => p.spec).length;
  }

  // Un schéma déposé à la main : pour la carte affichée, sinon pour la carte rangée du même numéro.
  async function addPlan(bytes, name) {
    const fail = (text) => dialog('Schéma non associé', h('div', {}, h('p', {}, text), h('p', { class: 'quiet' }, 'Fichier : ' + name)), [{ label: 'Fermer', main: true }]);
    if (!state.board || document.body.classList.contains('empty')) {
      const card = shelf.cards.find((c) => SondeShelf.goesWith(name, c.name));
      if (!card) return fail('Ouvre d’abord la carte qui va avec ce schéma, puis dépose le PDF.');
      await openCard(card);
      if (!state.board || state.board.id !== card.id) return;
    }
    const { board } = state;
    try {
      const n = await attach(shelf.cards.find((c) => c.id === board.id), board, bytes, name, (at, all) => notice(`Lecture du schéma, page ${at} sur ${all}.`));
      const off = board.parts.filter((p) => p.absent).length;
      notice(`Schéma associé : ${plural(n, 'composant reconnu', 'composants reconnus')} sur ${board.parts.length}` + (off ? `, dont ${plural(off, 'non monté', 'non montés')}` : '') + '.', true);
    } catch (e) {
      $('notice').hidden = true;
      if (!(e instanceof SondeParsers.BoardError)) console.error(e);
      fail(e instanceof SondeParsers.BoardError ? e.message : 'Ce PDF est abîmé, ou écrit d’une façon que M9T ne connaît pas.');
    }
  }

  // ---------------------------------------------------------- mes cartes

  const shelf = { cards: [], note: '', busy: false };

  // Range une carte. Une carte retirée à la main ne revient que si on la rouvre.
  const snapshot = (board) => SondeReal.picture(board, 640, 300).toDataURL('image/webp', 0.86);
  async function remember(id, board, bytes, name, opened, first) {
    const old = shelf.cards.find((c) => c.id === id);
    const card = old || Object.assign({ id, name }, SondeShelf.describe(name));
    if (board) Object.assign(card, { parts: board.parts.length, format: board.format, locked: false });
    else card.locked = true;
    if (opened) {
      card.opened = Date.now();
      store.set('retirees', (store.get('retirees') || []).filter((x) => x !== id));
    }
    if (!old) shelf.cards.push(card);
    try {
      // Le fichier d'abord, la vignette ensuite.
      if (!old || !(await SondeShelf.bytes(id))) await SondeShelf.put(card, bytes);
      await first;
      if (board && board.parts.length && card.drawn !== SondeReal.VERSION) {
        await new Promise((ok) => setTimeout(ok, 60)); // la carte ouverte s'affiche d'abord
        card.look = snapshot(board);
        card.drawn = SondeReal.VERSION;
      }
      await SondeShelf.put(card);
    } catch (e) {
      console.error(e);
      if (opened) notice('Cette carte n’a pas pu être gardée dans « Mes cartes ». Garde bien son fichier.');
    }
    renderShelf();
  }

  // Lit un fichier sans rien afficher. Rend l'empreinte de la carte, ou rien si ce n'en est pas une.
  async function shelve(bytes, name) {
    const id = SondeBoard.fingerprint(bytes);
    if ((store.get('retirees') || []).includes(id)) return id;
    let board = null;
    try {
      board = SondeBoard.load(bytes, name, keys());
      if (!board.parts.length || !board.pins.length) return '';
    } catch (e) {
      if (!(e instanceof SondeParsers.KeyError)) return '';
    }
    await remember(id, board, bytes, name, false);
    return id;
  }

  async function addAll(files) {
    showShelf();
    const lost = [];
    const before = shelf.cards.length;
    let linked = 0;
    for (const f of [...files].sort((a, b) => PDF.test(a.name) - PDF.test(b.name))) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (PDF.test(f.name)) {
        const done = await linkPlan(bytes, f.name, shelf.cards.filter((c) => !c.locked && SondeShelf.goesWith(f.name, c.name)));
        if (done) linked += done;
        else lost.push(f.name);
        continue;
      }
      store.set('retirees', (store.get('retirees') || []).filter((x) => x !== SondeBoard.fingerprint(bytes)));
      if (!(await shelve(bytes, f.name))) lost.push(f.name);
    }
    const n = shelf.cards.length - before;
    notice((n ? plural(n, 'carte ajoutée', 'cartes ajoutées') : 'Aucune nouvelle carte') + (linked ? ', ' + plural(linked, 'schéma associé', 'schémas associés') : '') + (lost.length ? '. Fichiers non reconnus : ' + lost.join(', ') : '') + '.', lost.length > 0);
    if (!wanted) return;
    const { machine, place, from } = wanted;
    wanted = null;
    toBoard(machine, place, from);
  }

  // Associe un schéma à des cartes rangées, sans rien afficher. Rend le nombre d'associations.
  async function linkPlan(bytes, name, cards, auto) {
    let done = 0;
    for (const card of cards) {
      try {
        const open = state.board && state.board.id === card.id;
        const board = open ? state.board : SondeBoard.load(await SondeShelf.bytes(card.id), card.name, keys());
        await attach(card, board, bytes, name, null, auto);
        done++;
      } catch (e) {
        if (!(e instanceof SondeParsers.BoardError)) console.error(e);
      }
    }
    return done;
  }

  async function openCard(card) {
    wanted = null;
    let bytes = null;
    try {
      bytes = await SondeShelf.bytes(card.id);
    } catch (e) {
      console.error(e);
    }
    if (bytes) return openBytes(bytes, card.name);
    dialog('Impossible d’ouvrir cette carte', h('p', {}, 'Son fichier n’est plus dans M9T. Ouvre-le à nouveau depuis ton ordinateur.'), [{ label: 'Fermer', main: true }]);
  }

  function editCard(card) {
    const all = (key, more) => [...new Set([...shelf.cards.map((c) => c[key]), ...more])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr'));
    const field = (label, key, more) => {
      const input = h('input', { value: card[key] || '', autocomplete: 'off', spellcheck: false });
      if (more) input.setAttribute('list', 'choix-' + key);
      return [input, h('label', { class: 'field' }, label, input, more && h('datalist', { id: 'choix-' + key }, all(key, more).map((v) => h('option', { value: v }))))];
    };
    const [title, titleLine] = field('Nom', 'title');
    const [brand, brandLine] = field('Marque', 'brand', ['Apple', 'Samsung', 'Sony', 'Nintendo', 'Microsoft', 'Dell', 'HP', 'Lenovo', 'Asus', 'Acer']);
    const [kind, kindLine] = field('Catégorie', 'kind', ['iMac', 'MacBook Air', 'MacBook Pro', 'Mac mini', 'iPhone', 'iPad', 'PC portables', 'Téléphones', 'PlayStation', 'Xbox', 'Switch', 'Cartes graphiques']);
    dialog('Ranger cette carte', h('div', {}, titleLine, brandLine, kindLine, h('p', { class: 'quiet' }, 'Fichier : ' + card.name), card.plan && h('p', { class: 'quiet' }, 'Schéma : ' + card.plan)), [
      { label: 'Retirer de mes cartes', run: () => { setTimeout(() => dropCard(card)); } },
      { label: 'Annuler' },
      {
        label: 'Enregistrer', main: true,
        run: () => {
          Object.assign(card, { title: title.value.trim() || card.title, brand: brand.value.trim(), kind: kind.value.trim(), edited: true });
          SondeShelf.put(card).catch(() => notice('Ce changement n’a pas pu être enregistré.'));
          if (state.board && state.board.id === card.id) nameBoard();
          renderShelf();
        },
      },
    ]);
  }

  function dropCard(card) {
    dialog('Retirer « ' + card.title + ' » ?', h('p', {}, 'La carte disparaît de cette page. Le fichier sur ton ordinateur et tes mesures ne sont pas effacés.'), [
      { label: 'Annuler' },
      {
        label: 'Retirer', main: true,
        run: () => {
          shelf.cards = shelf.cards.filter((c) => c !== card);
          store.set('retirees', [...(store.get('retirees') || []), card.id]);
          SondeShelf.remove(card.id).catch((e) => console.error(e));
          renderShelf();
        },
      },
    ]);
  }

  function showShelf() {
    saveNow();
    hideSim();
    document.body.classList.add('empty');
    document.title = 'Mes cartes – M9T';
    $('cards').setAttribute('aria-pressed', 'true');
    renderShelf();
  }
  function leaveShelf() {
    if (!state.board) return;
    document.body.classList.remove('empty');
    $('cards').setAttribute('aria-pressed', 'false');
    $('shelf').hidden = true;
    hideSim();
    nameBoard();
    resize();
    refresh();
  }

  // -------------------------------------------------- la machine simulée

  function hideSim() {
    $('sim').hidden = true;
    $('simulate').setAttribute('aria-pressed', 'false');
  }
  const simOpen = () => !$('sim').hidden;
  function showSim() {
    saveNow();
    document.body.classList.add('empty');
    document.title = 'Simuler une panne – M9T';
    $('cards').setAttribute('aria-pressed', 'false');
    $('simulate').setAttribute('aria-pressed', 'true');
    $('shelf').hidden = true;
    const now = state.board && cardOf(state.board);
    simulator.show(now && now.title);
  }
  function leaveSim() {
    if (state.board) return leaveShelf();
    showShelf();
  }
  // La carte ouverte, telle qu'elle est rangée dans « Mes cartes ».
  const cardOf = (board) => shelf.cards.find((c) => c.id === board.id) || null;

  /* D'une piste au diagnostic sur la carte : la carte de ce modèle si elle est rangée, sinon celle
   * que l'utilisateur ouvre. Une carte d'un autre modèle n'est jamais prise en silence. */
  const fullName = (m) => `${m.kind} ${m.name}`;
  // Le Mac d'une carte, si son nom est assez précis pour le dire.
  const macOf = (card) => (card && /20\d\d|\bM\d\b/.test(card.title) && SondeMachine.fromTitle(card.title)) || null;
  // also : les Mac pour lesquels l'utilisateur a dit « c'est cette carte ».
  const fits = (card, machine) => !!card && ((macOf(card) || {}).id === machine.id || (card.also || []).includes(machine.id));
  let wanted = null; // la piste à montrer sur la prochaine carte ouverte

  function showTrack({ place, from }) {
    leaveShelf();
    if (state.panel !== 'fault') atelier.open('fault');
    const can = atelier.can();
    if (can.includes(place.fault)) return atelier.choose(place.fault, undefined, { first: place.first, from });
    if (can.includes('plugs') && SondeMachine.CAUSES[from.cause].kind === 'piece') {
      atelier.choose('plugs', undefined, { from });
      return notice('Les noms des lignes ne disent pas laquelle est la bonne prise : les voici toutes.', true);
    }
    return notice('Les noms des lignes de cette carte ne permettent pas de situer cette panne : choisis-en une proche dans la liste.', true);
  }
  async function showOn(card, track) {
    if (!state.board || cardOf(state.board) !== card) await openCard(card);
    if (state.board && cardOf(state.board) === card) showTrack(track);
  }
  // L'utilisateur dit que cette carte va avec ce Mac : M9T ne le redemandera plus.
  function join(card, machine) {
    card.also = [...new Set([...(card.also || []), machine.id])];
    SondeShelf.put(card).catch((e) => console.error(e));
  }
  function askBoard(track) {
    setTimeout(() => { pick('', openFiles, true); wanted = track; });
  }

  async function toBoard(machine, place, from) {
    const track = { machine, place, from };
    const now = state.board && cardOf(state.board);
    if (fits(now, machine)) return showOn(now, track);
    const mine = shelf.cards.filter((c) => fits(c, machine));
    if (mine.length === 1) return showOn(mine[0], track);
    if (mine.length) return dialog('Quelle carte ?', h('div', { class: 'choices' }, mine.map((c) => h('button', { type: 'button', onclick: () => { $('dialog').close(); showOn(c, track); } }, [c.title, c.number].filter(Boolean).join(', ')))), [{ label: 'Annuler' }]);
    // Une carte de la même famille, la carte ouverte d'abord : le modèle simulé n'est peut-être pas le bon.
    const near = shelf.cards.filter((c) => (macOf(c) || {}).kind === machine.kind).sort((a, b) => (b === now) - (a === now) || (b.opened || 0) - (a.opened || 0));
    if (near.length) return otherModel(near.slice(0, 4), track);
    const unknown = now && !macOf(now); // un nom de fichier qui ne dit pas le modèle
    return dialog('Il manque la carte de ce modèle', h('div', {}, h('p', {}, `Ajoute la boardview du ${fullName(machine)} : M9T y montrera quoi tester, point après point.`), now && h('p', { class: 'quiet' }, unknown ? `M9T ne reconnaît pas le modèle de la carte ouverte, ${state.board.fileName}. Prends-la seulement si c’est bien celle de cette machine.` : `La carte ouverte est celle d’un autre modèle : ${now.title}.`)), [
      { label: 'Annuler' },
      unknown && { label: 'Prendre la carte ouverte', run: () => { join(now, machine); showTrack(track); } },
      { label: 'Ouvrir un fichier', main: true, run: () => askBoard(track) },
    ].filter(Boolean));
  }

  // Le Mac simulé et la carte ne vont pas ensemble : le dire, et proposer de quoi continuer.
  function otherModel(cards, track) {
    const { machine, from } = track;
    const act = (label, run, best) => h('button', { type: 'button', class: best ? 'best' : '', onclick: () => { $('dialog').close(); run(); } }, label);
    const macs = cards.filter((c, i) => macOf(c) && cards.findIndex((x) => (macOf(x) || {}).id === macOf(c).id) === i);
    const turn = (card) => {
      const next = simulator.turnTo(macOf(card).id, from.cause);
      if (next) return showOn(card, next);
      showSim();
      return notice('Sur ce modèle, la piste n’est plus la même : la voici.', true);
    };
    dialog('Ta carte est celle d’un autre modèle', h('div', {},
      h('p', {}, `Tu simules un ${fullName(machine)}. `, cards.length > 1 ? `Tes cartes sont celles d’autres ${machine.kind}.` : `Ta carte est celle d’un ${macs.length ? fullName(macOf(cards[0])) : cards[0].title}.`, ' Quel Mac as-tu devant toi ?'),
      h('div', { class: 'choices' },
        macs.map((c, i) => act(`Un ${fullName(macOf(c))} : continuer avec sa carte`, () => turn(c), !i)),
        act(`Un ${fullName(machine)} : ouvrir sa carte`, () => askBoard(track)),
        cards.length === 1 && act(`Un ${fullName(machine)}, mais montrer sur cette carte quand même`, async () => {
          join(cards[0], machine);
          await showOn(cards[0], track);
          notice(`Ces points sont ceux de la carte ouverte. Sur un ${fullName(machine)}, ils peuvent être ailleurs.`, true);
        })),
      h('p', { class: 'quiet' }, 'Les essais déjà faits sont gardés.')), [{ label: 'Annuler' }]);
  }

  // La carte demandée vient de s'ouvrir : la piste reprend où elle s'était arrêtée.
  function arrive() {
    const track = wanted;
    wanted = null;
    const card = cardOf(state.board);
    const mac = macOf(card);
    if (card && !fits(card, track.machine)) {
      if (mac || (card.kind && !SondeMachine.LIST[card.kind])) return otherModel([card], track);
      join(card, track.machine); // son nom ne dit pas le modèle : c'est l'utilisateur qui l'a choisie pour ce Mac
    }
    return showTrack(track);
  }

  // Copier un texte. Hors contexte sûr, le vieux chemin prend le relais.
  async function copy(text, done) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const area = h('textarea', { value: text, class: 'away' });
      document.body.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (!ok) return notice('Le texte n’a pas pu être copié.');
    }
    notice(done);
  }

  function renderShelf() {
    const home = document.body.classList.contains('empty');
    $('shelf').hidden = !home || !shelf.cards.length || simOpen();
    if (!home) return;
    $('shelf-back').hidden = !state.board;
    $('shelf-note').textContent = shelf.note || 'Pour en ajouter, dépose un ou plusieurs fichiers ici. Tout reste sur cet ordinateur.';
    const groups = SondeShelf.arrange(shelf.cards, $('shelf-search').value);
    const one = (card) => h('div', { class: 'board-card' },
      h('button', { type: 'button', class: 'look', onclick: () => openCard(card), 'aria-label': 'Ouvrir ' + card.title },
        card.look ? h('img', { src: card.look, alt: '' }) : card.locked ? 'Clé demandée à l’ouverture' : 'Ouvrir'),
      h('div', { class: 'text' }, h('strong', {}, card.title),
        h('span', { class: 'quiet' }, [card.number !== card.title && card.number, card.parts && plural(card.parts, 'composant', 'composants'), card.plan && 'schéma associé', !card.number && card.name].filter(Boolean).join(', ')),
        h('button', { type: 'button', class: 'edit', onclick: () => editCard(card), 'aria-label': 'Ranger ' + card.title }, 'Ranger')));
    $('shelf-list').replaceChildren(...groups.flatMap((g) => [
      h('h2', {}, g.brand || 'À classer'),
      ...g.kinds.flatMap((k) => [k.kind && h('h3', {}, k.kind), !k.kind && g.brand && g.kinds.length > 1 && h('h3', {}, 'Autres'), h('div', { class: 'shelf-grid' }, k.cards.map(one))]),
    ]).filter(Boolean));
    if (!groups.length) $('shelf-list').replaceChildren(h('p', { class: 'quiet' }, 'Aucune carte ne correspond à cette recherche.'));
  }

  // Les fichiers trouvés par M9T.exe. Un fichier déjà lu ne l'est pas une deuxième fois.
  async function sweep(found, read) {
    if (shelf.busy) return;
    shelf.busy = true;
    try {
      shelf.note = await readFound(found, read);
    } finally {
      shelf.busy = false;
      renderShelf();
    }
  }
  async function readFound(found, read) {
    const seen = store.get('vues') || {};
    const now = {};
    let fresh = 0;
    const plans = found.filter((f) => PDF.test(f.name));
    found = found.filter((f) => !PDF.test(f.name));
    for (const [i, f] of found.entries()) {
      const key = [f.folder, f.name, f.size, f.time].join('|');
      const id = seen[key];
      if (id !== undefined && (!id || shelf.cards.some((c) => c.id === id) || (store.get('retirees') || []).includes(id))) {
        now[key] = id;
        continue;
      }
      shelf.note = `Lecture des fichiers trouvés sur ce PC, ${i + 1} sur ${found.length}.`;
      if (document.body.classList.contains('empty')) renderShelf();
      const bytes = await read(f.n);
      if (!bytes) continue;
      const before = shelf.cards.length;
      now[key] = await shelve(bytes, f.name);
      fresh += shelf.cards.length - before;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    let linked = 0;
    for (const f of plans) {
      const key = [SondePlan.VERSION, f.folder, f.name, f.size, f.time].join('|');
      const cards = shelf.cards.filter((c) => !c.locked && c.planned !== SondePlan.VERSION && SondeShelf.goesWith(f.name, c.name));
      if (!cards.length || seen[key] === '') {
        if (key in seen) now[key] = seen[key];
        continue;
      }
      shelf.note = 'Lecture du schéma ' + f.name.replace(/\s+/g, ' ') + '.';
      if (document.body.classList.contains('empty')) renderShelf();
      const bytes = await read(f.n);
      if (!bytes) continue;
      const done = await linkPlan(bytes, f.name, cards, true);
      now[key] = done ? 'schema' : '';
      linked += done;
    }
    store.set('vues', now);
    return (fresh ? plural(fresh, 'nouvelle carte trouvée', 'nouvelles cartes trouvées') : 'Aucune nouvelle carte') + (linked ? ', ' + plural(linked, 'schéma associé', 'schémas associés') : '') + ' dans Téléchargements, Bureau et Documents.';
  }

  // Change la disposition des faces d'un .pcb, retenue pour cette carte.
  function relayout(change) {
    const { board, data, source } = state;
    data.layout = Object.assign({}, data.layout, change);
    const next = SondeBoard.load(source, board.fileName, keys(), data.layout);
    setBoard(next, board.fileName);
    joinPlan(next);
    saveNow();
  }

  function askKey(kind, wrong, then) {
    const xzz = kind === 'xzz';
    const saved = (store.get('cles') || {})[kind] || '';
    const input = h(xzz ? 'input' : 'textarea', { value: saved, spellcheck: false, autocomplete: 'off', rows: 4, placeholder: xzz ? '16 caractères hexadécimaux' : '44 mots hexadécimaux' });
    const error = h('p', { class: 'bad', role: 'alert' }, wrong ? 'La clé enregistrée ne correspond pas à ce fichier.' : '');
    dialog(xzz ? 'Clé des fichiers .pcb (XZZ)' : 'Clé des fichiers .fz', h('div', {},
      h('p', {}, xzz ? 'Dans les .pcb XZZ, les composants sont chiffrés. Entre ta clé pour les lire.' : 'Ce type de .fz est chiffré. Entre ta clé pour le lire.'),
      h('p', { class: 'quiet' }, 'M9T ne fournit pas de clé. La tienne est enregistrée sur cet ordinateur seulement.'),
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
  let sharpX = 1;
  let sharpY = 1;
  let dpr = 1;

  function resize() {
    const box = $('stage').getBoundingClientRect();
    width = box.width;
    height = box.height;
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    // Le rapport exact, arrondi compris : le dessin et les clics restent alignés.
    sharpX = canvas.width / width || 1;
    sharpY = canvas.height / height || 1;
    paint();
  }

  const matrix = () => SondeGeo.matrix(state.view, width, height);
  const { toScreen } = SondeGeo;
  const toWorld = (sx, sy) => SondeGeo.toWorld(matrix(), sx, sy);

  function scaleFor(w, hh, pad) {
    const turned = state.view.rot % 2;
    return Math.min((width - pad * 2) / Math.max(turned ? hh : w, 1), (height - pad * 2) / Math.max(turned ? w : hh, 1));
  }
  function fit() {
    const b = state.board.bounds;
    go({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, scale: scaleFor(b.x1 - b.x0, b.y1 - b.y0, 28) });
  }

  let flight = 0;
  let aim = null; // vue visée pendant un déplacement animé
  function go(target) {
    cancelAnimationFrame(flight);
    const v = state.view;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) {
      Object.assign(v, target);
      aim = null;
      paint();
      return;
    }
    aim = target;
    const from = { x: v.x, y: v.y, scale: v.scale };
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - t0) / 220));
      const k = 1 - Math.pow(1 - t, 3);
      if (t < 1) {
        v.scale = from.scale * Math.pow(target.scale / from.scale, k);
        v.x = from.x + (target.x - from.x) * k;
        v.y = from.y + (target.y - from.y) * k;
        flight = requestAnimationFrame(step);
      } else {
        Object.assign(v, target);
        aim = null;
      }
      draw();
    };
    flight = requestAnimationFrame(step);
  }
  function still() {
    cancelAnimationFrame(flight);
    aim = null;
  }
  const viewNow = () => Object.assign({}, state.view, aim);

  function zoomAt(sx, sy, factor) {
    still();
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
    T: { mask: '#282a29', body: '#383b3a', edge: '#151616' },
    B: { mask: '#252c34', body: '#333d48', edge: '#13171c' },
    silk: '#c3c7c5', pwr: '#f0cd74', sig: '#cf9f45', gnd: '#7fa297', nc: '#626967', hole: '#101111',
    lead: '#ff4a3d', far: '#ffb9b2', link: '#ffe9e6', fault: '#ff9d2e', white: '#ffffff', note: '#8ec9ff', dev: '#7dffb0',
  };
  const FONT = '-apple-system, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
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
  const shown = (part) => !state.hidden.has(SondeBoard.family(part));
  const pinShown = (p) => (p.part ? shown(p.part) : state.marks.tests);

  // Ajoute au tracé en cours la pastille telle que le fichier la décrit.
  function padPath(p, grow) {
    const pad = p.pad;
    if (!pad) {
      ctx.moveTo(p.x + p.r + grow, p.y);
      ctx.arc(p.x, p.y, p.r + grow, 0, TAU);
    } else if (!pad.round) {
      const c = grow ? SondeGeo.corners({ x: p.x, y: p.y, pad: Object.assign({}, pad, { w: pad.w + grow * 2, h: pad.h + grow * 2 }) }) : p.corners || (p.corners = SondeGeo.corners(p));
      ctx.moveTo(c[0][0], c[0][1]);
      for (let i = 1; i < 4; i++) ctx.lineTo(c[i][0], c[i][1]);
      ctx.closePath();
    } else {
      const c = p.capsule || (p.capsule = SondeGeo.capsule(p));
      const a = Math.atan2(c.y2 - c.y1, c.x2 - c.x1);
      const r = c.r + grow;
      ctx.moveTo(c.x1 + r * Math.cos(a + Math.PI / 2), c.y1 + r * Math.sin(a + Math.PI / 2));
      ctx.arc(c.x1, c.y1, r, a + Math.PI / 2, a + Math.PI * 1.5);
      ctx.arc(c.x2, c.y2, r, a - Math.PI / 2, a + Math.PI / 2);
      ctx.closePath();
    }
  }
  const reach = (p) => (p.pad ? Math.max(p.pad.w, p.pad.h) / 2 : p.r);

  // Pendant un déplacement, la vue réaliste simplifie ses ombres. La qualité complète
  // revient dès que la carte s'arrête.
  let last = { key: '', at: 0 };
  let settle = 0;
  function inMotion() {
    const { x, y, scale } = state.view;
    const key = [x, y, scale].join();
    const now = performance.now();
    const quick = key !== last.key && now - last.at < 120;
    last = { key, at: now };
    clearTimeout(settle);
    if (quick) settle = setTimeout(paint, 140);
    return quick;
  }

  function draw() {
    const { board, view, sel } = state;
    if (!board || !width) return;
    if ((window.devicePixelRatio || 1) !== dpr) return resize();
    const m = matrix();
    const px = 1 / view.scale;
    const { real } = state;
    const ink = real ? SondeReal.INK : INK[view.side];
    ctx.setTransform(sharpX, 0, 0, sharpY, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(sharpX * m.a, sharpY * m.b, sharpX * m.c, sharpY * m.d, sharpX * m.e, sharpY * m.f);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const scene = real && { board, m, px, dpr, scale: view.scale, bit: faceBit(), outline: state.outlinePath, onSide, quick: inMotion() };
    if (real) SondeReal.board(ctx, scene);
    else {
      ctx.fillStyle = ink.mask;
      ctx.fill(state.outlinePath, 'evenodd');
      ctx.strokeStyle = ink.edge;
      ctx.lineWidth = Math.max(6, 1.5 * px);
      ctx.stroke(state.outlinePath);
    }
    if (board.outlineGuessed || board.outlineAdded.length) {
      // Bords que le fichier ne donne pas : en pointillés, pour ne pas les faire passer pour vrais.
      ctx.beginPath();
      if (board.outlineGuessed) for (const [a, b, c, d] of board.outline) for (const [p, q] of [[a, b], [b, c], [c, d], [d, a]]) { ctx.moveTo(...p); ctx.lineTo(...q); }
      else for (const [a, b] of board.outlineAdded) { ctx.moveTo(...a); ctx.lineTo(...b); }
      ctx.strokeStyle = INK.silk;
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([7 * px, 6 * px]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Seul ce qui est à l'écran est dessiné.
    const corners = [toWorld(0, 0), toWorld(width, height)];
    const vx0 = Math.min(corners[0][0], corners[1][0]);
    const vx1 = Math.max(corners[0][0], corners[1][0]);
    const vy0 = Math.min(corners[0][1], corners[1][1]);
    const vy1 = Math.max(corners[0][1], corners[1][1]);
    const partsHere = board.partsIn(vx0, vy0, vx1, vy1).filter(shown);
    const pinsHere = board.pinsIn(vx0, vy0, vx1, vy1).filter(pinShown);
    const seen = (p) => p.x > vx0 - 60 && p.x < vx1 + 60 && p.y > vy0 - 60 && p.y < vy1 + 60;
    const trace = (part) => {
      for (const path of part.frame) {
        path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
      }
    };
    const dot = (p) => {
      const r = reach(p);
      if (r * view.scale < 1.6) ctx.rect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
      else padPath(p, 0);
    };

    if (state.ghost && !board.flat) {
      ctx.globalAlpha = state.opacity;
      ctx.beginPath();
      for (const p of partsHere) if (!onSide(p)) trace(p);
      ctx.strokeStyle = INK.silk;
      ctx.lineWidth = px;
      ctx.setLineDash([5 * px, 4 * px]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      for (const p of pinsHere) if (!onSide(p)) dot(p);
      ctx.fillStyle = INK[view.side === 'T' ? 'B' : 'T'].body;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    const parts = partsHere.filter(onSide);
    const pins = pinsHere.filter(onSide);
    // En vue réaliste, les couleurs électriques ne reviennent sur les broches que de près.
    const tint = real ? SondeReal.xray(state.board, view.scale) : 1;
    if (real) {
      Object.assign(scene, { parts, pins, dot });
      SondeReal.pads(ctx, scene);
      holes();
      SondeReal.bodies(ctx, scene);
    } else drawBodies();

    if (tint > 0) {
      ctx.globalAlpha = tint;
      for (const kind of ['nc', 'gnd', 'sig', 'pwr']) {
        ctx.beginPath();
        for (const p of pins) if (p.net.kind === kind) dot(p);
        ctx.fillStyle = INK[kind];
        ctx.fill();
      }
      holes();
      ctx.globalAlpha = 1;
    }

    if (state.marks.vias && view.scale > 0.08) {
      ctx.beginPath();
      for (const net of board.nets) if (net !== sel.net) viaRings(net, seen, px);
      ctx.strokeStyle = INK.gnd;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = Math.max(2, px);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (state.flagged.size) {
      ctx.beginPath();
      for (const net of state.flagged.keys()) {
        if (net === sel.net) continue;
        for (const p of net.pins) {
          if (!onSide(p) || !seen(p) || !pinShown(p)) continue;
          const r = Math.max(reach(p) * 1.2, 4 * px);
          ctx.moveTo(p.x + r, p.y);
          ctx.arc(p.x, p.y, r, 0, TAU);
        }
      }
      ctx.strokeStyle = INK.fault;
      ctx.lineWidth = Math.max(Math.min(5, 3 * px), 2 * px);
      ctx.stroke();
    }

    if (sel.net) {
      drawNet(sel.net, sel.pin, { px, ink, seen, trace });
      if (tint > 0.5) holes();
    }
    if (sel.part && (onSide(sel.part) || state.ghost)) {
      ctx.beginPath();
      trace(sel.part);
      ctx.strokeStyle = INK.white;
      ctx.lineWidth = (onSide(sel.part) ? 3 : 1.5) * px;
      if (!onSide(sel.part)) ctx.setLineDash([6 * px, 5 * px]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    atelier.drawBoard(ctx, px, seen);
    const hov = state.hover;
    if (hov) {
      ctx.beginPath();
      if (hov.pin) padPath(hov.pin, 3 * px);
      else trace(hov.part);
      ctx.strokeStyle = INK.white;
      ctx.lineWidth = 1.5 * px;
      ctx.stroke();
    }

    ctx.setTransform(sharpX, 0, 0, sharpY, 0, 0);
    drawLabels(m, parts, pins, ink);
    drawNotes(m);
    atelier.drawProbes(ctx, m);
    if (state.dev) drawDev(m, pins);
    drawMap(vx0, vy0, vx1, vy1);

    function drawBodies() {
      ctx.beginPath();
      for (const p of parts) trace(p);
      ctx.fillStyle = ink.body;
      ctx.fill();
      ctx.strokeStyle = INK.silk;
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = Math.min(3, 1.1 * px);
      ctx.stroke();
      // De près, le vrai dessin du fichier (sérigraphie) remplace l'idée du simple cadre.
      if (view.scale > 0.12) {
        ctx.beginPath();
        for (const p of parts) {
          const b = p.body;
          if (!b || p.real === null || b.length > 2400) continue;
          for (let i = 0; i + 3 < b.length; i += 4) {
            ctx.moveTo(b[i], b[i + 1]);
            ctx.lineTo(b[i + 2], b[i + 3]);
          }
        }
        ctx.globalAlpha = 0.5;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    function holes() {
      // Une broche traversante se reconnaît à son trou. De près, le trou devient un
      // cercle au bord : le numéro et le nom de la ligne restent lisibles.
      ctx.beginPath();
      const near = [];
      for (const p of pins) {
        const r = p.r * view.scale;
        if (p.side !== 'O' || r < 4) continue;
        if (r >= 8) near.push(p);
        else {
          ctx.moveTo(p.x + p.r * 0.5, p.y);
          ctx.arc(p.x, p.y, p.r * 0.5, 0, TAU);
        }
      }
      ctx.fillStyle = INK.hole;
      ctx.fill();
      ctx.beginPath();
      for (const p of near) {
        ctx.moveTo(p.x + p.r * 0.84, p.y);
        ctx.arc(p.x, p.y, p.r * 0.84, 0, TAU);
      }
      ctx.strokeStyle = INK.hole;
      ctx.lineWidth = 1.5 * px;
      ctx.stroke();
    }
  }

  // Un via se voit sur une face s'il y débouche. Dessiné en anneau : ce n'est pas une broche.
  const faceBit = () => (state.board.flat ? 3 : state.view.side === 'T' ? 1 : 2);
  function viaRings(net, seen, px) {
    const v = net.vias;
    for (let i = 0; i < v.length; i += 3) {
      if (!(v[i + 2] & faceBit()) || !seen({ x: v[i], y: v[i + 1] })) continue;
      const r = Math.max(6, 2.4 * px);
      ctx.moveTo(v[i] + r, v[i + 1]);
      ctx.arc(v[i], v[i + 1], r, 0, TAU);
    }
  }

  // Les pistes ne sont dessinées que si le fichier les contient. Sinon, les traits
  // sont des liaisons logiques, en pointillés : ils disent « relié », pas « passe par là ».
  const linksDrawn = (net) => state.links && !net.traces.length && net.kind !== 'nc' && net.kind !== 'gnd' && net.pins.length <= 400;

  function drawNet(net, pin, { px, ink, seen, trace }) {
    // Le reste de la carte s'assombrit pour faire ressortir le net.
    ctx.fillStyle = ink.mask;
    ctx.globalAlpha = 0.55;
    ctx.fill(state.outlinePath, 'evenodd');
    ctx.globalAlpha = 1;

    // Une broche non connectée n'est reliée à aucune autre : elle seule s'allume.
    const lit = net.kind === 'nc' && pin ? [pin] : net.pins;
    const far = state.board.flat ? [] : lit.filter((p) => !onSide(p));
    const near = lit.filter(onSide);

    if (net.traces.length) {
      const t = net.traces;
      const bit = faceBit();
      const line = (test) => {
        const widths = new Map();
        for (let i = 0; i < t.length; i += 6) {
          if (!test(t[i + 4])) continue;
          const w = Math.max(t[i + 5] || 5, 1.5 * px);
          if (!widths.has(w)) widths.set(w, []);
          widths.get(w).push(i);
        }
        for (const [w, list] of widths) {
          ctx.beginPath();
          for (const i of list) {
            ctx.moveTo(t[i], t[i + 1]);
            ctx.lineTo(t[i + 2], t[i + 3]);
          }
          ctx.lineWidth = w;
          ctx.stroke();
        }
      };
      // Sous la surface : fin et en pointillés.
      ctx.strokeStyle = INK.far;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      for (let i = 0; i < t.length; i += 6) {
        if (t[i + 4] & bit) continue;
        ctx.moveTo(t[i], t[i + 1]);
        ctx.lineTo(t[i + 2], t[i + 3]);
      }
      ctx.lineWidth = 1.2 * px;
      ctx.setLineDash([4 * px, 4 * px]);
      ctx.stroke();
      ctx.setLineDash([]);
      // En surface : à sa vraie largeur.
      ctx.strokeStyle = INK.lead;
      ctx.globalAlpha = 0.75;
      line((l) => l & bit);
      ctx.globalAlpha = 1;
      ctx.beginPath();
      viaRings(net, seen, px);
      ctx.strokeStyle = INK.lead;
      ctx.lineWidth = Math.max(3, 1.6 * px);
      ctx.stroke();
    } else if (linksDrawn(net)) {
      const ends = state.ghost ? lit : near;
      const hub = pin && ends.includes(pin) ? pin : ends[0];
      ctx.beginPath();
      for (const p of ends) {
        if (p === hub) continue;
        ctx.moveTo(hub.x, hub.y);
        ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = INK.link;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = px;
      ctx.setLineDash([2 * px, 5 * px]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // Les broches de l'autre face n'apparaissent que si l'autre face est affichée, et
    // toujours avec leur composant : jamais un repère posé sur du vide.
    if (state.ghost && far.length) {
      ctx.beginPath();
      for (const part of new Set(far.map((p) => p.part))) if (part) trace(part);
      ctx.strokeStyle = INK.far;
      ctx.lineWidth = 1.2 * px;
      ctx.setLineDash([5 * px, 4 * px]);
      ctx.stroke();
      ctx.beginPath();
      for (const p of far) if (seen(p)) padPath(p, reach(p) * state.view.scale < 3 ? 3 * px - reach(p) : 0);
      ctx.setLineDash([2.5 * px, 2.5 * px]);
      ctx.lineWidth = 1.5 * px;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.beginPath();
    const small = (p) => reach(p) * state.view.scale < 3.2;
    for (const p of near) {
      if (!seen(p)) continue;
      if (small(p)) {
        ctx.moveTo(p.x + 3.2 * px, p.y);
        ctx.arc(p.x, p.y, 3.2 * px, 0, TAU);
      } else padPath(p, 0);
    }
    ctx.fillStyle = INK.lead;
    ctx.fill();
    ctx.strokeStyle = INK.white;
    ctx.lineWidth = net.pins.length > 300 ? 0.6 * px : 1.2 * px;
    ctx.stroke();

    if (pin && (onSide(pin) || state.ghost)) {
      ctx.beginPath();
      const r = Math.max(pin.pad ? Math.hypot(pin.pad.w, pin.pad.h) / 2 : pin.r, 3.2 * px) + 5 * px;
      ctx.arc(pin.x + (pin.pad ? pin.pad.dx : 0), pin.y + (pin.pad ? pin.pad.dy : 0), r, 0, TAU);
      ctx.lineWidth = 2.5 * px;
      if (!onSide(pin)) ctx.setLineDash([5 * px, 4 * px]);
      ctx.stroke();
      ctx.setLineDash([]);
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
        if (state.real && SondeReal.hidden(state.board, p, view.scale)) continue;
        const [x, y] = toScreen(m, p.x + (p.pad ? p.pad.dx : 0), p.y + (p.pad ? p.pad.dy : 0));
        // Place disponible en largeur, selon le sens de la pastille à l'écran.
        let half = r;
        if (p.pad) {
          const c = Math.cos(p.pad.rot + (view.rot * Math.PI) / 2);
          half = (Math.abs(c) > 0.99 ? p.pad.w : Math.abs(c) < 0.14 ? p.pad.h : p.r * 2) * 0.5 * view.scale;
        }
        const hot = p.net === sel.net;
        ctx.fillStyle = hot ? '#fff' : p.net.kind === 'nc' ? '#d5e4de' : '#14201d';
        const num = p.num || (p.test ? '' : '#' + p.order);
        const two = r > 15 && p.net.kind !== 'nc';
        const line = (text, dy, max) => {
          if (!text) return;
          const size = Math.min(max, 26, (half * 1.75) / (text.length * 0.56));
          if (size < 5) return;
          ctx.font = `600 ${size}px ${FONT}`;
          ctx.fillText(text, x, y + dy);
        };
        line(num, two ? -r * 0.32 : 0, r * 0.95);
        if (two) line(p.net.name, r * 0.36, r * 0.6);
      }
    }

    if (state.marks.names) for (const part of parts) {
      const c = ((state.real && SondeReal.face(state.board, part)) || part.label).map(([x, y]) => toScreen(m, x, y));
      const w = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]);
      const hh = Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]);
      // Sur un processeur, le texte tient sur la puce polie, pas sur son support.
      const long = Math.max(w, hh) * (state.real ? SondeReal.room(state.board, part) : 1);
      const short = Math.min(w, hh);
      // Gravé petit, comme sur une vraie puce : le nom ne remplit pas le boîtier.
      const size = Math.min(short * 0.6, (long * 0.86) / (part.name.length * 0.6), Math.max(11, Math.min(18, short * 0.2)));
      if (size < 7) continue;
      if (state.real && part !== sel.part && SondeReal.tiny(state.board, part) && SondeReal.xray(state.board, view.scale) < 0.5) continue;
      const x = (c[0][0] + c[2][0]) / 2;
      const y = (c[0][1] + c[2][1]) / 2;
      const side = w >= hh ? [c[0], c[1]] : [c[1], c[2]];
      let angle = Math.atan2(side[1][1] - side[0][1], side[1][0] - side[0][0]);
      if (short > part.name.length * size * 0.6) angle = 0;
      if (angle > Math.PI / 2 + 0.01) angle -= Math.PI;
      if (angle <= -Math.PI / 2 + 0.01) angle += Math.PI;
      ctx.globalAlpha = sel.net && part !== sel.part && !part.pins.some((p) => p.net === sel.net) ? 0.4 : 1;
      // De près, les broches portent leurs propres textes : si le nom les recouvre, il passe
      // au-dessus du composant, sans sortir de l'écran.
      const pinPx = part.pins[0].r * view.scale;
      if (pinPx > 8 && !(state.real && part.pins.every((p) => SondeReal.hidden(state.board, p, view.scale)))) {
        const half = Math.max(size, part.name.length * size * 0.3);
        const covers = part.pins.some((p) => {
          const [px_, py_] = toScreen(m, p.x, p.y);
          return Math.abs(px_ - x) < half + pinPx && Math.abs(py_ - y) < size * 0.6 + pinPx;
        });
        if (covers) {
          const left = Math.max(4, Math.min(...c.map((q) => q[0])));
          const right = Math.min(width - 4, Math.max(...c.map((q) => q[0])));
          const top = Math.max(12, Math.min(...c.map((q) => q[1])) - 10);
          if (right - left < 10 || Math.max(...c.map((q) => q[1])) < 12) continue;
          ctx.font = `600 14px ${FONT}`;
          const full = [part.name, valueOf(part)].filter(Boolean).join('  ');
          const text = ctx.measureText(full).width <= Math.max(right - left, 50) ? full : part.name;
          ctx.strokeStyle = ink.edge;
          ctx.fillStyle = '#f4faf7';
          ctx.lineWidth = 4;
          ctx.strokeText(text, (left + right) / 2, top);
          ctx.fillText(text, (left + right) / 2, top);
          continue;
        }
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      const etched = state.real && SondeReal.marking(state.board, part, view.scale);
      ctx.strokeStyle = ink.edge;
      ctx.fillStyle = etched || '#f4faf7';
      const value = size > 9 && short > size * 2.3 ? valueOf(part) : '';
      const line = (text, dy, s) => {
        if (SondeStrokes.knows(text)) {
          SondeStrokes.write(ctx, text, 0, dy, s, ctx.fillStyle, etched ? '' : ink.edge);
          return;
        }
        ctx.font = `500 ${s}px ${FONT}`;
        ctx.lineWidth = Math.max(2, s * 0.22);
        if (!etched) ctx.strokeText(text, 0, dy);
        ctx.fillText(text, 0, dy);
      };
      // Le texte reste droit quand le boîtier est assez haut : c'est alors sa largeur qui compte.
      const room = angle === 0 && Math.abs(side[1][0] - side[0][0]) < Math.abs(side[1][1] - side[0][1]) ? short : long;
      const small = Math.min(size * 0.8, (room * 0.86) / (value.length * 0.58));
      const core = part.core && !(state.real && SondeReal.xray(state.board, view.scale) < 0.5) ? part.core.r * view.scale : 0;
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

  // Notes posées sur la carte par l'utilisateur.
  const layoutKey = () => JSON.stringify([state.board.flat, state.board.swapped, state.board.turned]);
  const notesHereAll = () => (state.data.spots || []).filter((n) => n.layout === layoutKey());
  const notesHere = () => notesHereAll().filter((n) => state.board.flat || n.side === state.view.side);
  function drawNotes(m) {
    for (const n of notesHere()) {
      const [x, y] = toScreen(m, n.x, n.y);
      if (x < -200 || y < -40 || x > width + 40 || y > height + 40) continue;
      ctx.font = `600 13px ${FONT}`;
      const text = n.text.length > 40 ? n.text.slice(0, 39) + '…' : n.text;
      const w = ctx.measureText(text).width;
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, TAU);
      ctx.moveTo(x, y);
      ctx.lineTo(x + 12, y - 12);
      ctx.fillStyle = INK.note;
      ctx.fill();
      ctx.strokeStyle = INK.note;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillRect(x + 12, y - 32, w + 14, 21);
      ctx.fillStyle = '#0d1f30';
      ctx.textAlign = 'left';
      ctx.fillText(text, x + 19, y - 21);
      ctx.textAlign = 'center';
    }
  }

  // Mode développeur : une croix sur chaque coordonnée exacte, et la position du curseur.
  let cursor = null;
  function drawDev(m, pins) {
    ctx.beginPath();
    if (state.view.scale > 0.15) {
      for (const p of pins) {
        const [x, y] = toScreen(m, p.x, p.y);
        ctx.moveTo(x - 4, y);
        ctx.lineTo(x + 4, y);
        ctx.moveTo(x, y - 4);
        ctx.lineTo(x, y + 4);
      }
    }
    ctx.strokeStyle = INK.dev;
    ctx.lineWidth = 1;
    ctx.stroke();
    const box = $('dev');
    if (!cursor) {
      box.textContent = 'Passe la souris sur la carte.';
      return;
    }
    const [wx, wy] = toWorld(...cursor);
    const back = toScreen(m, wx, wy);
    const f = (v) => v.toFixed(2);
    const lines = [
      `écran  ${f(cursor[0])}, ${f(cursor[1])} px`,
      `carte  ${f(wx)}, ${f(wy)} mils`,
      `aller-retour  ${Math.hypot(back[0] - cursor[0], back[1] - cursor[1]).toExponential(1)} px`,
      `face ${state.view.side}, rotation ${state.view.rot * 90}°, ${f(state.view.scale)} px par mil, écran ×${dpr}`,
    ];
    if (state.hover && state.hover.pin) lines.push(`broche n° ${state.hover.pin.id}, à ${f(SondeGeo.distance(state.hover.pin, wx, wy))} mil de son bord`);
    box.textContent = lines.join('\n');
  }

  // --------------------------------------------------------------- mini-carte

  const map = $('map');
  let thumb = { key: '', image: null };
  const mapView = () => {
    const b = state.board.bounds;
    const turned = state.view.rot % 2;
    const w = b.x1 - b.x0;
    const hh = b.y1 - b.y0;
    return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, rot: state.view.rot, side: state.view.side, scale: Math.min(172 / (turned ? hh : w), 122 / (turned ? w : hh)) };
  };
  function drawMap(x0, y0, x1, y1) {
    const b = state.board.bounds;
    const whole = x0 <= b.x0 && x1 >= b.x1 && y0 <= b.y0 && y1 >= b.y1;
    map.hidden = whole;
    if (whole) return;
    const v = mapView();
    const m = SondeGeo.matrix(v, 180, 130);
    const c = map.getContext('2d');
    const key = [state.board.id, layoutKey(), v.rot, v.side, dpr, state.real].join();
    if (thumb.key !== key) {
      const image = document.createElement('canvas');
      image.width = map.width = 180 * dpr;
      image.height = map.height = 130 * dpr;
      const t = image.getContext('2d');
      t.setTransform(dpr * m.a, dpr * m.b, dpr * m.c, dpr * m.d, dpr * m.e, dpr * m.f);
      t.fillStyle = state.real ? SondeReal.INK.mask : INK[v.side].mask;
      t.fill(state.outlinePath, 'evenodd');
      t.beginPath();
      for (const p of state.board.parts) {
        if (!onSide(p)) continue;
        for (const path of p.frame) {
          path.forEach(([x, y], i) => (i ? t.lineTo(x, y) : t.moveTo(x, y)));
          t.closePath();
        }
      }
      t.fillStyle = INK.silk;
      t.globalAlpha = 0.45;
      t.fill();
      thumb = { key, image };
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, map.width, map.height);
    c.drawImage(thumb.image, 0, 0);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [ax, ay] = toScreen(m, x0, y0);
    const [bx, by] = toScreen(m, x1, y1);
    c.strokeStyle = INK.white;
    c.lineWidth = 1.5;
    c.strokeRect(Math.max(1, Math.min(ax, bx)), Math.max(1, Math.min(ay, by)), Math.min(178, Math.abs(bx - ax)), Math.min(128, Math.abs(by - ay)));
    const { sel } = state;
    const at = sel.pin || (sel.part && { x: (sel.part.extent[0] + sel.part.extent[2]) / 2, y: (sel.part.extent[1] + sel.part.extent[3]) / 2, side: sel.part.side });
    if (at && onSide(at)) {
      const [x, y] = toScreen(m, at.x, at.y);
      c.beginPath();
      c.arc(x, y, 3.5, 0, TAU);
      c.fillStyle = INK.lead;
      c.fill();
      c.stroke();
    }
  }
  const mapGo = (e) => {
    if (e.type === 'pointermove' && !e.buttons) return;
    const b = map.getBoundingClientRect();
    const [x, y] = SondeGeo.toWorld(SondeGeo.matrix(mapView(), 180, 130), ((e.clientX - b.left) * 180) / b.width, ((e.clientY - b.top) * 130) / b.height);
    still();
    state.view.x = x;
    state.view.y = y;
    paint();
  };
  map.addEventListener('pointerdown', (e) => { map.setPointerCapture(e.pointerId); mapGo(e); });
  map.addEventListener('pointermove', mapGo);

  // -------------------------------------------------------------- pointeur

  function hit(sx, sy, slack) {
    const [x, y] = toWorld(sx, sy);
    return SondeGeo.hit(state.board, state.view.side, x, y, 1 / state.view.scale, slack, (t) => (t.pins ? shown(t) : pinShown(t)));
  }

  const fingers = new Map();
  let moved = 0;
  let pinch = 0;
  let probe = null; // la pointe du multimètre tenue par son manche
  const at = (e) => {
    const b = canvas.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 1) return;
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, at(e));
    if (fingers.size === 1) moved = 0;
    probe = state.board && fingers.size === 1 && !state.placing ? atelier.grab(at(e), matrix()) : null;
    pinch = 0;
    hideTip();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.board) return;
    const now = at(e);
    cursor = now;
    if (state.dev) paint();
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
    still();
    canvas.classList.add('dragging');
    if (probe) {
      const [x, y] = [now[0] + probe.dx, now[1] + probe.dy];
      return atelier.slide(probe.tip, hit(x, y, 2), toWorld(x, y));
    }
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
    if (probe) { probe = null; atelier.drop(); }
    if (!was || e.type !== 'pointerup' || moved >= 4 || fingers.size) return;
    if (state.placing) return placeNote(...at(e));
    const found = hit(...at(e), e.pointerType === 'touch' ? 12 : 3);
    if (atelier.isOpen()) return atelier.click(found, toWorld(...at(e)));
    if (found) select({ pin: found.pin, part: found.part, net: found.pin ? found.pin.net : null }, true);
    else select({}, true);
  };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('pointerleave', () => {
    hideTip();
    cursor = null;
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

  const pinTitle = (pin) => (pin.part ? `${pin.part.name}, broche ${pin.num || '#' + pin.order}` : pin.orphan ? 'Broche sans composant' : 'Point de test' + (pin.name || pin.num ? ' ' + (pin.name || pin.num) : ''));

  function hideTip() {
    $('tip').hidden = true;
  }
  function hoverAt([x, y]) {
    canvas.classList.toggle('grip', !!atelier.grab([x, y], matrix()));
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
      lines.push(h('b', {}, pinTitle(pin)), h('div', {}, pin.net.name));
      const d = pin.diode || pin.net.diode;
      const mine = netData(pin.net).d;
      const live = atelier.tip(pin);
      if (live) lines.push(h('div', {}, live));
      if (d) lines.push(h('div', {}, 'Diode de référence : ' + d));
      if (mine && mine.m) lines.push(h('div', {}, 'Diode mesurée : ' + showValue(readValue(mine.m, 'd'), 'd')));
    } else lines.push(h('b', {}, part.name), h('div', {}, valueOf(part) || part.desc || plural(part.pins.length, 'broche', 'broches')));
    tip.replaceChildren(...lines);
    const bw = tip.offsetWidth;
    const bh = tip.offsetHeight;
    tip.style.left = Math.min(x + 16, width - bw - 6) + 'px';
    tip.style.top = (y + 18 + bh > height ? y - bh - 10 : y + 18) + 'px';
  }

  // Une note libre : on clique sur « Poser une note », puis à l'endroit voulu.
  function placeNote(sx, sy) {
    state.placing = false;
    document.body.classList.remove('placing');
    const [x, y] = toWorld(sx, sy);
    const input = h('input', { maxLength: 200, autocomplete: 'off' });
    dialog('Note à cet endroit', h('label', { class: 'field' }, 'Texte', input), [
      { label: 'Annuler' },
      {
        label: 'Poser la note', main: true,
        run: () => {
          const text = input.value.trim();
          if (!text) return false;
          (state.data.spots = state.data.spots || []).push({ x, y, side: state.view.side, text, layout: layoutKey() });
          save();
          refresh();
          return true;
        },
      },
    ]);
    input.focus();
  }

  // ------------------------------------------------------------- sélection

  function select(next, keepView) {
    const sel = { part: next.part || null, pin: next.pin || null, net: next.net || null };
    const old = state.sel;
    if (sel.part === old.part && sel.pin === old.pin && sel.net === old.net) return;
    // On retient aussi l'endroit : « Retour » ramène la vue, pas seulement la sélection.
    state.back.push({ sel: old, view: viewNow() });
    if (state.back.length > 100) state.back.shift();
    apply(sel, keepView);
  }
  function apply(sel, keepView) {
    state.sel = sel;
    state.panel = '';
    document.body.classList.remove('searching');
    if (!keepView) {
      if (sel.pin) show([[sel.pin.x, sel.pin.y], ...(sel.part ? sel.part.box : [])], sel.pin.side, 0.45);
      else if (sel.part) show(sel.part.box, sel.part.side, 0.4);
      else if (sel.net) {
        const here = sel.net.pins.filter(onSide);
        const target = here.length ? here : sel.net.pins;
        show(target.map((p) => [p.x, p.y]), here.length ? null : target[0].side, 0.9);
      }
    }
    refresh();
  }
  // Multimètre ouvert : choisir une pièce ou une ligne y pose les pointes.
  const metering = () => {
    if (state.panel === 'meter') document.body.classList.remove('searching');
    return state.panel === 'meter';
  };
  const toPart = (part) => (metering() ? atelier.onPart(part) : select({ part }));
  const toNet = (net) => (metering() ? atelier.aim(net) : select({ net }));
  const toPin = (pin) => select({ pin, part: pin.part, net: pin.net });
  function goBack() {
    const last = state.back.pop();
    if (!last) return;
    const { side, rot, x, y, scale } = last.view;
    if (!state.board.flat) state.view.side = side;
    state.view.rot = rot;
    apply(last.sel, true);
    go({ x, y, scale });
  }

  function refresh() {
    for (const b of $('sides').children) b.setAttribute('aria-pressed', String(b.dataset.side === state.view.side));
    $('dev').hidden = !state.dev;
    for (const id of ['meter', 'fault']) $(id).setAttribute('aria-pressed', String(state.panel === id));
    renderLegend();
    renderList();
    renderInspector();
    sheets.sync();
    paint();
  }

  // Légende de ce qui est allumé : chaque signe dessiné a son explication.
  function renderLegend() {
    const box = $('legend');
    const { net, pin } = state.sel;
    const live = atelier.legend();
    if (live) {
      box.hidden = false;
      box.replaceChildren(...live);
      return;
    }
    box.hidden = !net;
    if (!net) return;
    const key = (cls, ...text) => h('span', { class: 'key' }, h('i', { class: cls }), ...text);
    const flat = state.board.flat;
    const lit = net.kind === 'nc' && pin ? [pin] : net.pins;
    const near = lit.filter(onSide).length;
    const far = lit.length - near;
    const items = [];
    if (net.kind === 'nc') items.push(h('span', { class: 'key' }, pin ? 'Le fichier ne relie cette broche à rien.' : 'Ces broches ne sont pas reliées entre elles.'));
    items.push(key('near', plural(near, 'broche', 'broches') + (flat ? '' : ' sur cette face')));
    if (far) {
      items.push(key(state.ghost ? 'far' : '', `${far.toLocaleString('fr')} sur l’autre face`),
        h('button', { type: 'button', onclick: () => { state.ghost = !state.ghost; refresh(); } }, state.ghost ? 'Masquer' : 'Montrer'),
        h('button', { type: 'button', onclick: () => flip() }, 'Retourner'));
    }
    if (net.traces.length) {
      const surface = flat || net.traces.some((l, i) => i % 6 === 4 && l & faceBit());
      const under = !flat && net.traces.some((l, i) => i % 6 === 4 && !(l & faceBit()));
      if (surface) items.push(key('copper', 'piste en surface'));
      if (under) items.push(key('under', 'piste en dessous'));
      if (net.vias.length) items.push(key('via', 'via'));
    } else if (linksDrawn(net)) items.push(key('link', 'reliées entre elles, tracé réel absent du fichier'));
    else if (net.kind !== 'nc' && state.links) items.push(h('span', { class: 'key' }, 'Trop de broches pour dessiner les liaisons.'));
    box.replaceChildren(...items);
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
      if (name.split('/').includes(q)) return 0.5; // une ligne à deux noms : « PP_VDD_MAIN/VDD_MAIN_SNS »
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
  // Ce que M9T sait de la ligne pour juger ses mesures.
  const typeName = (net) => (net.kind === 'pwr' && net.rule === 'core' ? 'Alimentation de processeur' : kindName[net.kind]);
  const kindName = { pwr: 'Alimentation', gnd: 'Masse', sig: 'Signal', nc: 'Broches sans connexion' };

  function renderInspector() {
    const box = $('inspector');
    const { part, pin, net } = state.sel;
    const back = h('button', { type: 'button', disabled: !state.back.length, title: 'Sélection et vue précédentes (Retour arrière)', onclick: goBack }, 'Retour');
    const top = h('div', { class: 'top-row' }, back,
      net && part && h('button', { type: 'button', onclick: () => toPart(part) }, 'Voir ' + part.name),
      net ? star('net', net.name) : part && star('part', part.name),
      net && net.kind !== 'nc' && h('button', { type: 'button', title: 'Poser les pointes du multimètre sur cette ligne', onclick: () => atelier.open('meter') }, 'Mesurer'));
    // Les outils gardent leur place : refaire leur contenu ne doit pas remonter en haut de la page.
    const stay = atelier.isOpen() && box.dataset.panel === state.panel ? box.scrollTop : 0;
    box.dataset.panel = state.panel;
    const views = state.panel === 'check' ? checkView() : atelier.isOpen() ? atelier.view()
      : net ? [top, ...netView(net, pin)]
        : part ? [top, ...partView(part)]
          : [state.back.length > 0 && h('div', { class: 'top-row' }, back), ...summary()];
    if (state.dev && (part || pin) && !state.panel) views.push(...devView(part, pin));
    box.replaceChildren(...views.filter(Boolean));
    box.scrollTop = stay;
  }

  // Favoris : enregistrés avec la carte, retrouvés dans la vue d'ensemble.
  function star(kind, name) {
    const list = state.data.stars || [];
    const at = list.findIndex((s) => s.kind === kind && s.name === name);
    return h('button', {
      type: 'button', 'aria-pressed': String(at >= 0),
      onclick: () => {
        state.data.stars = at >= 0 ? list.filter((_, i) => i !== at) : list.concat({ kind, name });
        save();
        renderInspector();
      },
    }, 'Favori');
  }

  // ----------------------------------------------- vérification du fichier

  const report = () => state.report || (state.report = SondeCheck.run(state.board));
  const verdictOf = (r) => (r.bad ? [`${plural(r.bad, 'anomalie grave', 'anomalies graves')}${r.warn ? ` et ${plural(r.warn, 'point à regarder', 'points à regarder')}` : ''}.`, 'bad']
    : r.warn ? [`${plural(r.warn, 'point', 'points')} à regarder, rien de grave.`, 'warn'] : ['Aucune anomalie.', 'ok']);

  // En une phrase : combien de pièces le schéma prouve, et combien restent à regarder.
  function lookView() {
    const { board } = state;
    if (!board.planned) {
      const small = board.parts.filter((p) => p.pins.length === 2 && 'rcl'.includes(SondeBoard.family(p)));
      const vague = small.filter((p) => !p.auto && !(p.real && p.value));
      if (vague.length < small.length * 0.3 || !vague.length) return null;
      return h('p', { class: 'quiet' }, 'Sans schéma, M9T déduit le type d’une pièce de son nom, et sa taille de l’écart de ses broches. Pour les vraies valeurs et les vraies tailles, dépose le PDF du schéma qui porte le même numéro. Une pièce mal reconnue se corrige dans sa fiche.');
    }
    const count = { like: 0, doubt: 0 };
    for (const p of board.parts) { const why = SondePlan.proof(p); if (why === 'like') count.like++; else if (!['', 'plan', 'file', 'fix'].includes(why)) count.doubt++; }
    const read = board.parts.filter((p) => p.spec && p.spec.page).length;
    return h('p', { class: 'quiet' }, `Schéma : ${plural(read, 'composant lu', 'composants lus')} sur ${board.parts.length.toLocaleString('fr')}`
      + (count.like ? `, ${plural(count.like, 'taille déduite', 'tailles déduites')} de pièces identiques` : '')
      + (count.doubt ? `, ${plural(count.doubt, 'pièce', 'pièces')} à vérifier.` : ', aucune pièce à vérifier.'));
  }

  function checkView() {
    const r = report();
    const [text, cls] = verdictOf(r);
    const go_ = (i) => (i.pin ? () => toPin(i.pin) : i.net ? () => toNet(i.net) : i.part ? () => toPart(i.part) : null);
    const block = (c) => {
      const rows = c.items.map((i) => h('li', {}, go_(i) ? link(i.text, go_(i)) : i.text));
      return h('details', { class: 'finding', open: c.level === 'bad' },
        h('summary', {}, h('b', {}, c.title), h('span', { class: 'count' }, c.n.toLocaleString('fr'))),
        c.why && h('p', { class: 'quiet' }, c.why),
        rows.length > 0 && h('ul', { class: 'plain' }, rows),
        c.items.length > 0 && c.n > c.items.length && h('p', { class: 'quiet' }, `… et ${(c.n - c.items.length).toLocaleString('fr')} autres.`));
    };
    const group = (level, title) => {
      const list = r.checks.filter((c) => c.level === level);
      return list.length ? [h('h3', {}, title), ...list.map(block)] : [];
    };
    return [
      h('div', { class: 'top-row' },
        h('button', { type: 'button', onclick: () => { state.panel = ''; refresh(); } }, 'Fermer'),
        h('button', { type: 'button', onclick: () => download(baseName() + ' - vérification.txt', '\ufeff' + SondeCheck.text(state.board, r), 'text/plain') }, 'Exporter le rapport')),
      h('h2', {}, 'Vérification'),
      h('p', { class: 'verdict ' + cls }, text),
      ...group('bad', 'Grave'), ...group('warn', 'À regarder'), ...group('info', 'À savoir'),
      h('h3', {}, 'Contrôles sans anomalie'),
      h('ul', { class: 'plain quiet' }, r.checks.filter((c) => c.level === 'ok').map((c) => h('li', {}, c.title))),
      r.cannot.length > 0 && h('h3', {}, 'Impossible à vérifier avec ce fichier'),
      r.cannot.length > 0 && h('ul', { class: 'plain quiet' }, r.cannot.map((c) => h('li', {}, c))),
    ];
  }

  // Mode développeur : ce que M9T a lu, et ce qu'elle en a fait.
  function devView(part, pin) {
    const { board } = state;
    const f = (v) => (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '–');
    const rows = [];
    const row = (k, v) => rows.push(h('tr', {}, h('td', { class: 'quiet' }, k), h('td', {}, v)));
    if (pin) {
      const raw = (v) => f(v / board.unit);
      row('Identifiant', 'broche n° ' + pin.id);
      row('Dans le fichier', `${raw(pin.sx)}, ${raw(pin.sy)}` + (board.unit !== 1 ? ` (1 unité = ${f(board.unit)} mils)` : ' mils'));
      row('Sur la carte', `${f(pin.x)}, ${f(pin.y)} mils`);
      const m = matrix();
      const [sx, sy] = toScreen(m, pin.x, pin.y);
      const [wx, wy] = SondeGeo.toWorld(m, sx, sy);
      row('À l’écran', `${f(sx)}, ${f(sy)} px`);
      row('Erreur aller-retour', Math.hypot(wx - pin.x, wy - pin.y).toExponential(1) + ' mil');
      row('Face', { T: 'dessus', B: 'dessous', O: 'traversante' }[pin.side]);
      row('Pastille', pin.pad ? `${pin.pad.round ? 'ronde' : 'rectangulaire'}, ${f(pin.pad.w)} × ${f(pin.pad.h)} mils, ${f((pin.pad.rot * 180) / Math.PI)}°` : `rayon ${f(pin.r)} mils, ${pin.guessed ? 'estimé' : 'lu dans le fichier'}`);
      row('Ligne', `${pin.net.name} (${pin.net.kind}), ${pin.net.pins.length} broches, jugée « ${pin.net.rule} », ${pin.net.traces.length / 6} segments, ${pin.net.vias.length / 3} vias`);
    }
    if (part) {
      row('Composant', `${part.name}, face ${part.side}, ${part.mount === 'th' ? 'traversant' : 'posé en surface'}`);
      row('Cadre', (part.real ? 'dessin du fichier' : 'estimé') + ' : ' + part.box.map((c) => c.map((v) => Math.round(v)).join(', ')).join(' ; '));
      row('Empreinte', part.pkg || '–');
    }
    return [h('h3', {}, 'Données brutes'), h('table', { class: 'rows' }, h('tbody', {}, rows))];
  }

  // Réglages d'affichage, dans la barre du haut.
  function setReal(on) {
    state.real = on;
    store.set('aspect', on ? 'real' : 'plan');
    $('stage').classList.toggle('real', on);
    refresh();
  }

  function displayMenu() {
    const box = $('display');
    if (!box.hidden) {
      box.hidden = true;
      return;
    }
    const count = new Map();
    for (const p of state.board.parts) count.set(SondeBoard.family(p), (count.get(SondeBoard.family(p)) || 0) + 1);
    const check = (label, on, set) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => { set(e.target.checked); state.hover = null; paint(); } }), label);
    const ghost = check('Voir ses composants en transparence', state.ghost, (on) => { state.ghost = on; renderLegend(); });
    box.replaceChildren(...[
      h('h3', {}, 'Aspect'),
      ...[[true, 'Réaliste, comme une photo'], [false, 'Dessin en couleurs']].map(([on, label]) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'aspect', checked: state.real === on, onchange: () => setReal(on) }), label)),
      h('p', { class: 'quiet' }, 'Positions, tailles et pistes viennent du fichier. Matières et couleurs sont déduites du type de composant.'),
      h('h3', {}, 'Composants'),
      ...Object.entries(SondeBoard.FAMILIES).filter(([k]) => count.get(k)).map(([k, [label]]) => check(`${label} (${count.get(k).toLocaleString('fr')})`, !state.hidden.has(k), (on) => { state.hidden[on ? 'delete' : 'add'](k); })),
      h('h3', {}, 'Repères'),
      check('Noms des composants', state.marks.names, (on) => { state.marks.names = on; }),
      state.board.pins.some((p) => !p.part) && check('Points de test', state.marks.tests, (on) => { state.marks.tests = on; }),
      state.board.nets.some((n) => n.vias.length) && check('Vias', state.marks.vias, (on) => { state.marks.vias = on; }),
      check('Liaisons de la ligne choisie, en pointillé', state.links, (on) => { state.links = on; renderLegend(); }),
      !state.board.flat && h('h3', {}, 'Autre face'),
      !state.board.flat && ghost,
      !state.board.flat && h('label', { class: 'field' }, 'Transparence', h('input', { type: 'range', min: 10, max: 100, value: Math.round(state.opacity * 100), oninput: (e) => { state.opacity = e.target.value / 100; state.ghost = true; ghost.firstChild.checked = true; renderLegend(); paint(); } })),
    ].filter(Boolean));
    box.hidden = false;
  }

  function summary() {
    const b = state.board;
    const w = (b.bounds.x1 - b.bounds.x0) * 0.0254;
    const t = (b.bounds.y1 - b.bounds.y0) * 0.0254;
    const mm = (v) => v.toFixed(0) + ' mm';
    return [
      h('h2', {}, 'Vue d’ensemble'),
      h('p', {}, b.flat ? 'Les deux faces sont côte à côte, comme dans le fichier.' : b.boards > 1 ? `Ce fichier contient ${b.boards} cartes, posées l’une à côté de l’autre.` : `Carte d’environ ${mm(w)} sur ${mm(t)}.`),
      b.foldable && h('div', { class: 'top-row' },
        h('button', { type: 'button', onclick: () => relayout({ flat: !b.flat }) }, b.flat ? 'Replier les faces' : 'Mettre à plat'),
        !b.flat && h('button', { type: 'button', 'aria-pressed': String(b.swapped), title: 'Si le dessus et le dessous sont inversés', onclick: () => relayout({ swap: !b.swapped }) }, 'Échanger les faces')),
      b.guessed && h('label', { class: 'field' }, 'Format inconnu : unité à changer si les dimensions sont fausses',
        h('select', { onchange: (e) => relayout({ unit: e.target.value }) }, SondeGuess.UNITS.map((u) => h('option', { value: u.name, selected: u.name === b.guessed }, u.name)))),
      h('p', {}, 'Clique sur une broche pour voir où va sa ligne, ou sur un composant pour voir ses broches.'),
      jobView(),
      h('h3', {}, 'Vérification du fichier'),
      (() => { const [text, cls] = verdictOf(report()); return h('p', { class: 'verdict ' + cls }, text); })(),
      lookView(),
      h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => { state.panel = 'check'; refresh(); } }, 'Voir le rapport')),
      ...starred(), ...spots(),
      fold('Couleurs des broches',
      h('ul', { class: 'legend' }, [[INK.pwr, 'Alimentation'], [INK.sig, 'Signal'], [INK.gnd, 'Masse'], [INK.nc, 'Non connectée'], [INK.lead, 'Ligne choisie'], [INK.fault, 'Mesure en écart (cercle)']].map(([c, text]) => h('li', {}, h('i', { style: 'background:' + c }), text))),
      ), fold('Raccourcis',
      h('dl', { class: 'keys' }, [['F', 'chercher'], ['Espace', 'changer de face'], ['R', 'pivoter'], ['0', 'voir toute la carte'], ['V', 'vue réaliste ou dessin'], ['S', 'schéma PDF'], ['M', 'multimètre'], ['P', 'diagnostic'], ['Échap', 'tout désélectionner'], ['Retour arrière', 'sélection et vue précédentes'], ['D', 'mode développeur']].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      ), fold('Fichiers chiffrés',
      h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => askKey('xzz', false) }, 'Clé .pcb'), h('button', { type: 'button', onclick: () => askKey('fz', false) }, 'Clé .fz')),
      ), fold('Réglages avancés',
      h('div', { class: 'top-row' },
        h('button', { type: 'button', 'aria-pressed': String(b.turned), title: 'Si les puces sont numérotées à l’envers', onclick: () => relayout({ turn: !(state.data.layout && state.data.layout.turn) }) }, 'Retourner en miroir'),
        h('button', { type: 'button', 'aria-pressed': String(state.dev), onclick: toggleDev }, 'Mode développeur')),
      ),
    ].filter(Boolean);
  }

  // ------------------------------------------------- la réparation en cours

  const F = SondeFolder;
  const dateOf = (d) => (d ? new Date(d + 'T12:00').toLocaleDateString('fr-FR') : '');
  const jobName = (j) => (j && j.name) || 'Sans nom';
  // Après un changement de réparation, tout ce qui dépend des mesures se refait.
  function renewed(text) {
    atelier.reset(true);
    reflag();
    save();
    aboutFile();
    refresh();
    if (text) notice(text);
  }
  function jobView() {
    const { data } = state;
    const job = data.job || {};
    const n = F.measured(F.taken(data).nets);
    const set = (key) => (e) => { F.job(data, new Date())[key] = e.target.value; save(); aboutFile(); };
    const past = data.jobs || [];
    const open = h('details', { class: 'fold', open: state.pastOpen, ontoggle: (e) => { state.pastOpen = e.target.open; } }, h('summary', {}, `Réparations précédentes (${past.length})`),
      [...past].reverse().map((j) => h('div', { class: 'job' }, h('p', {}, h('b', {}, jobName(j)), ' ', h('span', { class: 'quiet' }, [dateOf(j.date), plural(F.measured(j.nets), 'mesure', 'mesures')].filter(Boolean).join(', '))),
        j.note && h('p', { class: 'quiet' }, j.note),
        h('div', { class: 'top-row' },
          h('button', { type: 'button', class: 'mini', onclick: () => { F.resume(data, j.id, new Date()); renewed(`Réparation « ${jobName(j)} » reprise.`); } }, 'Reprendre'),
          F.measured(j.nets) > 0 && h('button', { type: 'button', class: 'mini', title: 'Ses mesures deviennent les valeurs attendues sur ce modèle', onclick: () => useAsReference(j) }, 'Prendre comme référence'),
          h('button', { type: 'button', class: 'mini', onclick: () => dropJob(j) }, 'Supprimer')))));
    return h('div', { class: 'jobs' }, h('h3', {}, 'Réparation en cours'),
      h('label', { class: 'field' }, 'Client ou numéro', h('input', { value: job.name || '', autocomplete: 'off', spellcheck: false, oninput: set('name') })),
      h('label', { class: 'field' }, 'Ce qui a été fait', h('textarea', { rows: 2, value: job.note || '', oninput: set('note') })),
      h('p', { class: 'quiet' }, n ? `${plural(n, 'mesure relevée', 'mesures relevées')} sur cette machine.` : 'Aucune mesure sur cette machine pour l’instant.'),
      h('div', { class: 'top-row' },
        h('button', { type: 'button', title: 'Range les mesures de cette machine et repart de zéro. Références, valeurs et notes restent.', onclick: () => {
          const was = F.busy(data) ? jobName(data.job) : '';
          F.start(data, new Date());
          renewed(was ? `« ${was} » est rangée. Tu repars de zéro.` : '');
        } }, 'Nouvelle machine'),
        h('button', { type: 'button', onclick: saveSheet }, 'Enregistrer la fiche')),
      past.length > 0 && open);
  }
  function useAsReference(j) {
    dialog('Prendre ces mesures comme référence', h('p', {}, `Les mesures de « ${jobName(j)} » deviendront les valeurs attendues sur ce modèle, et remplaceront les références des mêmes lignes. À faire seulement si cette machine marche.`), [
      { label: 'Annuler' },
      { label: 'Prendre comme référence', main: true, run: () => { renewed(plural(F.reference(state.data, j.id), 'référence enregistrée', 'références enregistrées') + '.'); } },
    ]);
  }
  function dropJob(j) {
    dialog('Supprimer cette réparation', h('p', {}, `« ${jobName(j)} » et ses ${plural(F.measured(j.nets), 'mesure', 'mesures')} seront effacées pour de bon.`), [
      { label: 'Annuler', main: true },
      { label: 'Supprimer', run: () => { F.drop(state.data, j.id); renewed('Réparation supprimée.'); } },
    ]);
  }

  // La fiche : une page seule, à imprimer ou à envoyer, avec la vue affichée.
  function saveSheet() {
    const { board, data } = state;
    const known = cardOf(board) || SondeShelf.describe(board.fileName);
    const rows = [];
    for (const [name, m] of Object.entries(F.taken(data).nets)) {
      const net = findNet(name);
      if (!net) continue;
      for (const mode of Object.keys(m)) {
        const e = entryOf(net, mode);
        const say = (v) => (v ? showValue(readValue(v, mode), mode) || v : '');
        rows.push([name, MODES[mode].label, say(e.m), say(e.r), judge(e, mode, net.rule).text]);
      }
    }
    const notes = [...Object.entries(data.parts), ...Object.entries(data.nets)].filter(([, d]) => d.note).map(([name, d]) => [name, d.note]).concat((data.spots || []).map((s) => ['Sur la carte', s.text]));
    const { symptom, end } = atelier.summary();
    const job = data.job || {};
    const html = F.sheet({
      name: job.name, note: job.note, date: dateOf(job.date) || new Date().toLocaleDateString('fr-FR'), title: known.title || board.fileName, board: [known.number, board.fileName].filter((x, i, a) => x && a.indexOf(x) === i).join(', '),
      symptom, end, rows, notes, image: canvas.toDataURL('image/jpeg', 0.88),
    });
    download('Fiche - ' + [job.name, known.title || baseName()].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/ +/g, ' ') + '.html', html, 'text/html');
    notice('Fiche enregistrée. Ouvre-la pour l’imprimer ou l’envoyer.');
  }

  // -------------------------------------------------- la sauvegarde complète

  function backupAll() {
    saveNow();
    const boards = {};
    for (const id of store.boards()) { const d = F.readData(store.get('carte:' + id)); if (d) boards[id] = d; }
    const now = new Date();
    download(`M9T - sauvegarde ${F.day(now)}.json`, JSON.stringify(F.pack(boards, store.get('cas') || [], now)), 'application/json');
    notice(`Sauvegarde de ${plural(Object.keys(boards).length, 'carte', 'cartes')}. Elle ne contient ni les boardviews, ni les schémas, ni tes clés.`, true);
  }
  // Rend vrai si le fichier était bien une sauvegarde.
  function restoreAll(bytes) {
    let saved = null;
    try {
      saved = F.unpack(JSON.parse(new TextDecoder().decode(bytes)));
    } catch (e) { /* un autre genre de fichier */ }
    if (!saved) return false;
    const ids = Object.keys(saved.boards);
    dialog('Reprendre cette sauvegarde', h('div', {}, h('p', {}, `Elle date du ${dateOf(saved.date) || '?'} et contient les mesures de ${plural(ids.length, 'carte', 'cartes')}${saved.cases.length ? ` et ${plural(saved.cases.length, 'réparation gardée', 'réparations gardées')} de la machine simulée` : ''}.`), h('p', {}, 'Ce qui est déjà ici n’est pas remplacé : ce qui diffère s’ajoute aux réparations précédentes.')), [
      { label: 'Annuler' },
      {
        label: 'Reprendre', main: true,
        run: () => {
          saveNow();
          const now = new Date();
          let bad = 0;
          for (const id of ids) if (!store.set('carte:' + id, F.merge(store.get('carte:' + id), saved.boards[id], now))) bad++;
          const mine = store.get('cas') || [];
          const known = new Set(mine.map((c) => JSON.stringify(c)));
          if (!store.set('cas', [...mine, ...saved.cases.filter((c) => !known.has(JSON.stringify(c)))])) bad++;
          if (state.board && ids.includes(state.board.id)) { state.data = store.get('carte:' + state.board.id); SondePlan.correct(state.board, fixes()); state.report = null; renewed(); }
          if (simOpen()) simulator.render();
          notice(bad ? 'La mémoire de M9T est pleine : tout n’a pas pu être repris.' : 'Sauvegarde reprise. Ouvre une carte pour retrouver ses mesures.', true);
        },
      },
    ]);
    return true;
  }
  // Rubrique repliée : utile de temps en temps, pas à chaque regard.
  const fold = (title, ...inside) => h('details', { class: 'fold' }, h('summary', {}, title), inside);
  function toggleDev() {
    state.dev = !state.dev;
    refresh();
  }

  function starred() {
    const list = (state.data.stars || []).map((s) => {
      const x = s.kind === 'net' ? findNet(s.name) : state.board.partByName.get(s.name);
      return x && h('li', {}, link(s.name, () => (s.kind === 'net' ? toNet(x) : toPart(x))));
    }).filter(Boolean);
    return list.length ? [h('h3', {}, 'Favoris'), h('ul', { class: 'plain' }, list)] : [];
  }
  function spots() {
    const all = state.data.spots || [];
    const rows = notesHereAll().map((n) => h('li', {}, link(n.text, () => show([[n.x - 150, n.y - 150], [n.x + 150, n.y + 150]], n.side, 0.6) || refresh()),
      ' ', h('button', { type: 'button', class: 'mini', onclick: () => { state.data.spots = all.filter((o) => o !== n); save(); refresh(); } }, 'Retirer')));
    return [h('h3', {}, 'Notes sur la carte'), rows.length > 0 && h('ul', { class: 'plain' }, rows),
      h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: () => { state.placing = true; document.body.classList.add('placing'); notice('Clique à l’endroit de la carte où poser la note.'); } }, 'Poser une note'))].filter(Boolean);
  }

  // D'où vient l'aspect d'une pièce, pour savoir s'il faut la vérifier.
  function proofText(part) {
    const spec = part.spec || {};
    const why = SondePlan.proof(part);
    if (why === 'fix') return 'Corrigée par toi.';
    if (why === 'like') return `Taille déduite de ${spec.like.toLocaleString('fr')} pièces de même empreinte.`;
    if (why === 'plan') return 'Taille donnée par le schéma.';
    return ['', 'file'].includes(why) ? '' : 'À vérifier : ' + why + '.';
  }

  // Une pièce mal reconnue se corrige ici, seule ou avec ses semblables. Dessin, multimètre et
  // diagnostic suivent aussitôt.
  const KINDS = { r: 'Résistance', c: 'Condensateur', l: 'Bobine ou ferrite', d: 'Diode', q: 'Transistor', u: 'Puce', j: 'Connecteur', y: 'Quartz', x: 'Autre' };
  function setFix(list, fix) {
    for (const p of list) {
      const d = state.data.parts[p.name] || (state.data.parts[p.name] = {});
      if (fix) d.fix = fix; else delete d.fix;
      if (!Object.keys(d).length) delete state.data.parts[p.name];
    }
    SondePlan.correct(state.board, fixes());
    state.report = null;
    thumb.key = '';
    atelier.reset();
    save();
    refresh();
  }
  function fixView(part) {
    const auto = part.auto || { family: SondeBoard.family(part), absent: part.absent };
    const like = SondePlan.twins(state.board, part);
    const mm = (v) => (v / 39.37).toLocaleString('fr', { maximumFractionDigits: 2, useGrouping: false });
    const kind = h('select', {}, Object.entries(KINDS).map(([k, name]) => h('option', { value: k, selected: k === SondeBoard.family(part) }, name)));
    const [long, wide] = SondePlan.dims(part).map((v) => h('input', { value: mm(v), inputmode: 'decimal' }));
    const fitted = h('input', { type: 'checkbox', checked: !part.absent });
    const all = h('input', { type: 'checkbox' });
    const size = SondePlan.sizable(part);
    const apply = () => {
      const fix = {};
      if (kind.value !== auto.family) fix.kind = kind.value;
      if (fitted.checked === !!auto.absent) fix.fit = fitted.checked ? 'oui' : 'non';
      const typed = [long, wide].map((i) => i.value.trim());
      if (size && typed.join() !== SondePlan.dims(part, true).map(mm).join()) {
        const read = SondePlan.readFix({ size: typed.map((v) => parseFloat(v.replace(',', '.')) * 39.37) });
        if (!read) return notice('La longueur et la largeur s’écrivent en millimètres, entre 0,2 et 100. Par exemple : 1,6 et 0,8.');
        fix.size = read.size;
      }
      const list = [part].concat(all.checked ? like : []);
      setFix(list, SondePlan.readFix(fix));
      return notice(SondePlan.readFix(fix) ? (list.length > 1 ? `${plural(list.length, 'pièce corrigée', 'pièces corrigées')}.` : `${part.name} est corrigé.`) : `${part.name} : rien à changer.`);
    };
    const doubt = !['', 'plan', 'like', 'file', 'fix'].includes(SondePlan.proof(part));
    return h('details', { class: 'fold fix', open: doubt && state.board.planned }, h('summary', {}, 'Corriger cette pièce'),
      h('label', { class: 'field' }, 'Type', kind),
      size && h('div', { class: 'pair' }, h('label', { class: 'field' }, 'Longueur (mm)', long), h('label', { class: 'field' }, 'Largeur (mm)', wide)),
      h('label', { class: 'check' }, fitted, 'Montée sur ma carte'),
      like.length > 0 && h('label', { class: 'check' }, all, `Faire pareil pour ${plural(like.length, 'pièce identique', 'pièces identiques')}`),
      h('div', { class: 'top-row' }, h('button', { type: 'button', onclick: apply }, 'Appliquer'),
        part.auto && h('button', { type: 'button', onclick: () => { setFix([part].concat(all.checked ? like : []), null); } }, 'Annuler la correction')));
  }

  function partView(part) {
    const diodes = part.pins.some((p) => p.diode);
    const spec = part.spec || {};
    const kind = KINDS[SondeBoard.family(part)];
    const about = [kind !== KINDS.x && kind, part.pkg || part.desc || spec.box, spec.type, plural(part.pins.length, 'broche', 'broches'), sideName(part.side)].filter(Boolean).join(', ');
    const rows = part.pins.map((p) => {
      const v = state.flagged.get(p.net);
      return h('tr', {}, h('td', {}, link(p.num || '#' + p.order, () => toPin(p))),
        h('td', {}, p.net.kind === 'nc' ? 'Non connectée' : link(p.net.name, () => toPin(p)), v && h('div', { class: v.state }, v.text)),
        diodes && h('td', { class: 'num' }, p.diode));
    });
    return [
      h('h2', {}, part.name),
      h('p', { class: 'quiet' }, about),
      part.absent && h('p', {}, `Non montée d’après ${part.auto && !part.auto.absent ? 'toi' : part.unfit ? 'le fichier de la carte' : 'le schéma'} : son emplacement reste vide.`),
      (state.board.planned || part.auto) && proofText(part) && h('p', { class: 'quiet' }, proofText(part)),
      sheets.links('part', part),
      spec.option && !part.absent && h('p', { class: 'quiet' }, 'Montée selon la version de la carte : ' + spec.option + '.'),
      h('label', { class: 'field' }, 'Valeur', h('input', { value: valueOf(part), placeholder: 'Absente du fichier, à compléter', onchange: (e) => { const t = e.target.value.trim(); edit('parts', part.name, (d) => { d.value = t === part.value ? '' : t; }); renderList(); } })),
      h('label', { class: 'field' }, 'Note', h('textarea', { rows: 2, value: partData(part).note || '', oninput: (e) => edit('parts', part.name, (d) => { d.note = e.target.value; }) })),
      fixView(part),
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
    const tests = net.pins.filter((p) => p.test || p.probe);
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
    if (pin) out.push(h('p', { class: 'quiet' }, pinTitle(pin)));
    if (net.kind === 'nc' && pin) {
      return out.concat(h('h2', {}, 'Non connectée'),
        h('p', {}, 'Le fichier ne relie cette broche à aucune autre.'),
        h('p', { class: 'quiet' }, `La carte compte ${plural(net.pins.length, 'broche', 'broches')} dans ce cas. Elles ne sont pas reliées entre elles.`));
    }
    out.push(h('h2', {}, net.name),
      h('p', { class: 'quiet' }, [typeName(net), plural(net.pins.length, 'broche', 'broches'), tests.length && plural(tests.length, 'point de test', 'points de test'), ].filter(Boolean).join(', ')),
      net.kind === 'nc' && h('p', {}, 'Ces broches ne sont pas reliées entre elles.'),
      net.like && h('p', { class: 'quiet' }, 'Mesures jugées comme ', link(net.like.net.name, () => toNet(net.like.net)), `, de l’autre côté de ${net.like.part.name}.`),
      net.about && h('p', {}, net.about));
    if (net.kind !== 'nc') out.push(sheets.links('net', net), meter(net), h('label', { class: 'field' }, 'Note', h('textarea', { rows: 2, value: netData(net).note || '', oninput: (e) => { edit('nets', net.name, (d) => { d.note = e.target.value; }); if (state.tab === 'measures') renderList(); } })));
    if (tests.length) {
      out.push(h('h3', {}, 'Où poser la pointe'), h('div', {}, tests.slice(0, 12).flatMap((p, i) => [i ? ', ' : '', link((p.part ? p.part.name + ' ' + (p.num || '#' + p.order) : p.name || p.num || 'Point ' + (i + 1)) + (sideName(p.side) ? ` (${sideName(p.side)})` : ''), () => toPin(p))])));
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
      const hint = h('p', { class: 'advice', role: 'status', hidden: true });
      const update = () => {
        const v = judge(entryOf(net, mode), mode, net.rule);
        verdict.textContent = v.text;
        verdict.dataset.state = v.state;
        hint.textContent = v.hint || '';
        hint.hidden = !v.hint;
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
      const fromFile = fileValue(net, mode);
      box.replaceChildren(
        h('div', { class: 'segment', role: 'group', 'aria-label': 'Type de mesure' }, Object.entries(MODES).map(([k, r]) => h('button', { type: 'button', 'aria-pressed': String(k === mode), onclick: () => { state.mode = k; fill(); } }, r.label))),
        h('div', { class: 'lcd' },
          h('label', { class: 'big' }, h('span', {}, 'Mesure'), h('input', { value: saved.m || '', placeholder: '–', autocomplete: 'off', oninput: set('m'), onchange: tidy('m') }), h('em', {}, rule.unit)),
          h('label', { class: 'small' }, h('span', {}, 'Référence'), h('input', { value: saved.r || '', placeholder: fromFile ? fromFile + ' (fichier)' : '–', autocomplete: 'off', title: 'Valeur relevée sur une carte saine', oninput: set('r'), onchange: tidy('r') }), h('em', {}, rule.unit)),
          verdict, hint));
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
        rows.push([net.name, rule.label, showValue(readValue(e.r, mode), mode), showValue(readValue(e.m, mode), mode), judge(e, mode, net.rule).text, first ? d.note : '']);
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
    if (!data || data.app !== 'sonde' || typeof data.nets !== 'object') return notice('Ce fichier ne contient pas de mesures exportées par M9T.');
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
          if (src && typeof src === 'object' && state.board.partByName.has(name)) state.data.parts[name] = Object.assign({ value: text(src.value), note: text(src.note) }, SondePlan.readFix(src.fix) && { fix: SondePlan.readFix(src.fix) });
        }
      }
      reflag();
      atelier.reset();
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
    atelier.reset();
    save();
    refresh();
    notice(n ? plural(n, 'valeur importée', 'valeurs importées') + '.' : 'Aucun repère de ce tableau ne correspond à la carte. Il faut une colonne repère et une colonne valeur.', !n);
  }

  // --------------------------------------------------------------- actions

  function pick(accept, run, many) {
    const input = $('picker');
    input.accept = accept;
    input.multiple = !!many;
    input.value = '';
    wanted = null;
    input.oncancel = () => { wanted = null; };
    input.onchange = () => { if (input.files[0]) run(many ? input.files : input.files[0]); };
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

  // Le multimètre et le diagnostic empruntent à la page ce dont ils ont besoin.
  const onBoard = ([x, y]) => {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const on = ctx.isPointInPath(state.outlinePath, x, y, 'evenodd');
    ctx.restore();
    return on;
  };
  const atelier = SondeAtelier({ state, h, $, store, plural, show, toScreen, paint, flip: () => flip(), toMachine: () => showSim(), refresh, save, edit, entryOf, valueOf, notice, pick, onSide, link, onBoard, seeNet: (net) => select({ net }) });

  const sheets = SondeSheets({ state, h, $, store, notice, pick, openFile, link, refresh, select, findNet, planBytes });

  const simulator = SondeSimulator({ state, h, $, store, notice, copy, toBoard, found: (cause) => atelier.found(cause), leave: leaveSim,
    // Les Mac dont la carte est rangée, la dernière ouverte d'abord.
    macs: () => [...shelf.cards].sort((a, b) => (b.opened || 0) - (a.opened || 0)).flatMap((c) => [(macOf(c) || {}).id, ...(c.also || [])]).filter(Boolean) });
  $('cards').onclick = () => (document.body.classList.contains('empty') && !simOpen() ? leaveShelf() : showShelf());
  $('simulate').onclick = $('simulate2').onclick = () => (simOpen() ? leaveSim() : showSim());
  $('shelf-back').onclick = leaveShelf;
  $('backup').onclick = backupAll;
  $('restore').onclick = $('restore2').onclick = () => pick('.json', openFile);
  $('shelf-search').oninput = renderShelf;
  $('open').onclick = $('open2').onclick = () => pick('', openFiles, true);
  $('sides').onclick = (e) => e.target.dataset.side && flip(e.target.dataset.side);
  $('rotate').onclick = rotate;
  $('find').onclick = () => { document.body.classList.add('searching'); $('search').select(); };
  $('find-close').onclick = () => document.body.classList.remove('searching');
  $('fit').onclick = fit;
  $('show').onclick = displayMenu;
  $('meter').onclick = () => atelier.open('meter');
  $('fault').onclick = () => atelier.open('fault');
  canvas.addEventListener('pointerdown', () => { $('display').hidden = true; });
  $('sheets').onclick = () => sheets.toggle();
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
    if (!state.board || $('dialog').open || document.body.classList.contains('empty')) return;
    const typing = /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      $('find').onclick();
      return;
    }
    if (e.key === 'Escape') {
      if (typing) e.target.blur();
      else if (state.placing) {
        state.placing = false;
        document.body.classList.remove('placing');
      } else if (!$('display').hidden) $('display').hidden = true;
      else if (state.panel) {
        state.panel = '';
        refresh();
      } else select({}, true);
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' && e.target.tagName === 'BUTTON') return;
    const pan = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (pan && !$('lists').contains(e.target) && !$('inspector').contains(e.target)) {
      const [x, y] = toWorld(width / 2 + pan[0] * 80, height / 2 + pan[1] * 80);
      go({ x, y, scale: state.view.scale });
    } else if (e.key === 'f' || e.key === 'F' || e.key === '/') $('find').onclick();
    else if (e.key === ' ') flip();
    else if (e.key === 'r' || e.key === 'R') rotate();
    else if (e.key === 'v' || e.key === 'V') setReal(!state.real);
    else if (e.key === 'd' || e.key === 'D') toggleDev();
    else if (e.key === 's' || e.key === 'S') sheets.toggle();
    else if (e.key === 'm' || e.key === 'M') atelier.open('meter');
    else if (e.key === 'p' || e.key === 'P') atelier.open('fault');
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
    if (e.dataTransfer.files[0]) { wanted = null; openFiles(e.dataTransfer.files); }
  });

  // Dans M9T.exe et M9T.app, la fenêtre transmet les fichiers déposés sur l'icône du programme, et la
  // liste des cartes trouvées sur le PC. La page ne peut demander que les fichiers de cette liste.
  const host = window.chrome && window.chrome.webview;
  const unpack = (data) => {
    const text = atob(data);
    const out = new Uint8Array(text.length);
    for (let i = 0; i < out.length; i++) out[i] = text.charCodeAt(i);
    return out;
  };
  const awaited = new Map();

  // ------------------------------------------------------- mise à jour

  // La page ne peut pas se connecter : c'est la fenêtre du programme qui va sur GitHub, et
  // seulement quand on appuie sur le bouton.
  const LATEST = 'https://github.com/Merlin-OS/M9T/releases/latest';
  const busyUpdate = (on) => { $('update').disabled = on; };
  function onUpdate(m) {
    busyUpdate(false);
    if (m.maj === 'derniere') return notice(`Tu as déjà la dernière version, M9T ${m.version}.`, true);
    if (m.maj === 'nouvelle') {
      return dialog(`M9T ${m.version} est disponible`, h('div', {}, h('p', {}, `Tu as la version ${m.actuelle}. M9T prend la nouvelle sur son dépôt GitHub, vérifie le fichier, se remplace, puis redémarre.`), h('p', { class: 'quiet' }, 'Tes cartes, tes mesures et tes notes restent.')), [
        { label: 'Plus tard' },
        { label: 'Installer et redémarrer', main: true, run: () => { busyUpdate(true); saveNow(); notice(`Téléchargement de M9T ${m.version}…`, true); host.postMessage('sonde:installer'); } },
      ]);
    }
    return dialog('Mise à jour impossible', h('p', {}, m.texte), [{ label: 'Fermer', main: true }]);
  }
  $('update').onclick = () => {
    if (host) {
      busyUpdate(true);
      notice('Recherche d’une nouvelle version sur GitHub…', true);
      return host.postMessage('sonde:maj');
    }
    return dialog('Mettre à jour M9T', h('div', {}, h('p', {}, 'Cette page est ouverte dans un navigateur : elle ne peut pas se remplacer elle-même. ', h('a', { href: LATEST, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvre la dernière version sur GitHub'), ' et télécharge-la à la place de celle-ci.'), h('p', { class: 'quiet' }, 'L’application pour Windows ou pour Mac se met à jour toute seule avec ce bouton.')), [{ label: 'Fermer', main: true }]);
  };

  if (host) {
    host.addEventListener('message', ({ data }) => {
      if (Array.isArray(data)) openFiles(data.map((f) => new File([unpack(f.data)], f.name)));
      else if (data.found) {
        ready.then(() => sweep(data.found, (n) => new Promise((ok) => {
          awaited.set(n, ok);
          host.postMessage('sonde:lire:' + n);
        }))).catch((e) => console.error(e));
      } else if (data.maj) {
        onUpdate(data);
      } else if (awaited.has(data.n)) {
        awaited.get(data.n)(data.data === null ? null : unpack(data.data));
        awaited.delete(data.n);
      }
    });
    $('shelf-auto-line').hidden = false;
    // Sur un Mac, lire ces dossiers demande trois autorisations : M9T attend qu'on le lui dise.
    const search = () => { const said = store.get('chercher'); return host.mac ? said === true : said !== false; };
    $('shelf-auto').checked = search();
    if (host.mac) $('shelf-again').textContent = 'Chercher sur ce Mac';
    $('shelf-auto').onchange = (e) => {
      store.set('chercher', e.target.checked);
    };
    $('shelf-again').hidden = false;
    $('shelf-again').onclick = () => host.postMessage('sonde:chercher');
  }
  const ready = SondeShelf.list().then((cards) => {
    const early = new Set(shelf.cards.map((c) => c.id));
    // Une version plus récente de M9T peut connaître un modèle de plus ; ce qui est rangé à la main reste.
    for (const c of cards) if (!c.edited) Object.assign(c, SondeShelf.describe(c.name));
    shelf.cards.push(...cards.filter((c) => !early.has(c.id)));
    if (state.board) nameBoard();
  }).catch((e) => console.error(e)).then(() => {
    if (!state.board && !simOpen()) $('cards').setAttribute('aria-pressed', 'true');
    renderShelf();
  });
  if (host) {
    ready.then(() => {
      host.postMessage('sonde:pret');
      if ($('shelf-auto').checked) host.postMessage('sonde:chercher');
    });
  }
  state.real = store.get('aspect') !== 'plan';
  $('stage').classList.toggle('real', state.real);
  new ResizeObserver(resize).observe($('stage'));
})();
