/* Mes cartes : reconnaît le modèle d'après le nom du fichier, range par marque et par
 * catégorie, et garde les fichiers dans le navigateur (IndexedDB). Rien ne quitte l'ordinateur. */
const SondeShelf = (function () {
  'use strict';

  // Numéro gravé sur les cartes Apple, après « 820- ». Seulement ceux confirmés par une source
  // de réparation : un numéro absent d'ici s'affiche tel quel, sans modèle inventé.
  const APPLE = {};
  for (const line of `
iMac|24 pouces M1, 2021|02009
iMac|27 pouces 5K, fin 2015|00134
MacBook Air|11 pouces, 2011|3024
MacBook Air|11 pouces, 2012|3208
MacBook Air|11 pouces, 2013-2014|3435
MacBook Air|11 pouces, 2015|00164
MacBook Air|13 pouces, 2011|3023
MacBook Air|13 pouces, 2012|3209
MacBook Air|13 pouces, 2013-2014|3437
MacBook Air|13 pouces, 2015-2017|00165
MacBook Air|13 pouces, 2018-2019|01521
MacBook Air|13 pouces Intel, 2020|01958
MacBook Air|13 pouces M1, 2020|02016
MacBook Air|13 pouces M2, 2022|02536
MacBook Air|13 pouces M3, 2024|03285
MacBook Pro|13 pouces Retina, 2012-2013|3462
MacBook Pro|13 pouces Retina, 2013-2014|3476 3536
MacBook Pro|13 pouces Retina, 2015|4924
MacBook Pro|13 pouces sans Touch Bar, 2016-2017|00840
MacBook Pro|13 pouces Touch Bar, 2016-2017|00239
MacBook Pro|13 pouces Touch Bar, 2018-2019|00850
MacBook Pro|13 pouces 2 ports, 2019|01598
MacBook Pro|13 pouces Intel 2 ports, 2020|01987
MacBook Pro|13 pouces Intel 4 ports, 2020|01949
MacBook Pro|13 pouces M1, 2020|02020
MacBook Pro|13 pouces M2, 2022|02773
MacBook Pro|15 pouces, 2010|2850
MacBook Pro|15 pouces, 2011|2915
MacBook Pro|15 pouces, 2012|3330
MacBook Pro|15 pouces Retina, 2012|3332
MacBook Pro|15 pouces Retina, 2013-2014|3787
MacBook Pro|15 pouces Retina, 2015|00426
MacBook Pro|15 pouces Touch Bar, 2016-2017|00281 00928
MacBook Pro|15 pouces Touch Bar, 2018-2019|01041 01814
MacBook Pro|16 pouces, 2019|01700`.trim().split('\n')) {
    const [kind, model, numbers] = line.split('|');
    for (const n of numbers.split(' ')) APPLE[n] = [kind, kind + ' ' + model];
  }

  // Marques écrites en toutes lettres dans le nom du fichier : mot, marque, catégorie.
  const WORDS = [
    [/\bipad\b/, 'Apple', 'iPad'], [/\bmac ?book ?air\b/, 'Apple', 'MacBook Air'], [/\bmac ?book ?pro\b/, 'Apple', 'MacBook Pro'],
    [/\bmac ?book\b/, 'Apple', 'MacBook'], [/\bimac\b/, 'Apple', 'iMac'], [/\bmac ?mini\b/, 'Apple', 'Mac mini'], [/\bapple ?watch\b/, 'Apple', 'Apple Watch'],
    [/\b(ps ?[1-5]|playstation)\b/, 'Sony', 'PlayStation'], [/\bxbox\b/, 'Microsoft', 'Xbox'], [/\bnintendo\b|\bswitch (oled|lite)\b/, 'Nintendo', 'Switch'],
    [/\bgalaxy\b|\bsm [a-z]\d{3}/, 'Samsung', 'Téléphones'], [/\b(xiaomi|redmi|poco)\b/, 'Xiaomi', 'Téléphones'], [/\bhuawei\b/, 'Huawei', ''], [/\bhonor\b/, 'Honor', ''],
    [/\boppo\b/, 'Oppo', 'Téléphones'], [/\bvivo\b/, 'Vivo', 'Téléphones'], [/\bone ?plus\b/, 'OnePlus', 'Téléphones'], [/\bpixel \d/, 'Google', 'Téléphones'],
    [/\b(lenovo|thinkpad|ideapad)\b/, 'Lenovo', 'PC portables'], [/\b(dell|latitude|inspiron|alienware)\b/, 'Dell', 'PC portables'],
    [/\b(hp|elitebook|probook|pavilion)\b/, 'HP', 'PC portables'], [/\b(asus|zenbook|vivobook)\b/, 'Asus', ''], [/\bacer\b/, 'Acer', 'PC portables'],
    [/\bmsi\b/, 'MSI', ''], [/\btoshiba\b/, 'Toshiba', 'PC portables'], [/\bsamsung\b/, 'Samsung', ''], [/\bmnt reform\b/, 'MNT', 'PC portables'],
    [/\b(rtx|gtx) ?\d{3,4}/, 'NVIDIA', 'Cartes graphiques'], [/\brx ?\d{3,4}/, 'AMD', 'Cartes graphiques'],
    // Fabricants qui signent la carte, quelle que soit la marque du PC.
    [/\bla [a-z]?\d{3,4}p?\b/, 'Compal', 'PC portables'], [/\bda0\w{6,}/, 'Quanta', 'PC portables'], [/\bnm [a-z]\d{3}\b/, 'LCFC', 'PC portables'],
  ];
  const plain = (text) => text.replace(/[_\-.\s]+/g, ' ').trim();

  // Ce que le nom du fichier dit de la carte. Rien n'est deviné : sans indice, la marque reste vide.
  function describe(fileName) {
    const base = fileName.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\s+/g, ' ').trim();
    const code = [...base.matchAll(/(?:^|[^\d])820[-_ ]?(\d{4,5})(?!\d)(?:-([A-Z0-9]{1,2})(?![A-Z0-9]))?/gi)].sort((a, b) => (b[2] || '').length - (a[2] || '').length)[0];
    if (code) {
      const number = '820-' + code[1] + (code[2] ? '-' + code[2].toUpperCase() : '');
      const [kind, title] = APPLE[code[1]] || ['', ''];
      if (kind) return { brand: 'Apple', kind, title, number };
      const word = WORDS.find((w) => w[1] === 'Apple' && w[0].test(plain(base).toLowerCase()));
      return { brand: 'Apple', kind: word ? word[2] : '', title: word ? word[2] + ' ' + number : number, number };
    }
    const text = base.replace(/_+/g, ' ').replace(/([a-zà-ÿ])[-.](?=[a-zà-ÿ])/g, '$1 ').replace(/\s+/g, ' ').trim();
    const low = plain(base).toLowerCase();
    const phone = /\biphone ?(se|x[sr]?|\d{1,2}[se]?)?\b ?(pro max|pro|plus|mini|max|air)?\b/.exec(low);
    if (phone) {
      const which = (phone[1] || '').replace(/^(se|x[sr]?)$/, (s) => s.toUpperCase().replace('XS', 'Xs').replace('XR', 'Xr'));
      const more = (phone[2] || '').replace(/\b(p|m|a)/g, (c) => c.toUpperCase()).replace('Mini', 'mini');
      return { brand: 'Apple', kind: 'iPhone', title: which ? [['iPhone', which, more].filter(Boolean).join(' '), plain(base).slice(phone.index + phone[0].length).trim()].filter(Boolean).join(' ') : text, number: '' };
    }
    const word = WORDS.find((w) => w[0].test(low));
    return { brand: word ? word[1] : '', kind: word ? word[2] : '', title: (word ? text.replace(new RegExp('\\b' + word[1] + '\\b', 'i'), word[1]) : text) || fileName, number: '' };
  }

  // Un schéma va avec une carte s'il porte son numéro, ou commence par le même nom de fichier.
  function goesWith(planName, boardName) {
    const [a, b] = [planName, boardName].map((name) => /^820-\d+/.exec(describe(name).number));
    if (a && b) return a[0] === b[0];
    const [plan, board] = [planName, boardName].map((name) => plain(name.replace(/\.[a-z0-9]{2,4}$/i, '')).toLowerCase());
    return board.length >= 5 && (plan + ' ').startsWith(board + ' ');
  }

  // Range les cartes : marque, puis catégorie, puis nom. Ce qui n'a pas de marque vient à la fin.
  const by = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' }).compare;
  const last = (a, b) => (!a) - (!b) || by(a, b);
  const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function arrange(cards, query) {
    const words = fold(query || '').split(/\s+/).filter(Boolean);
    const brands = new Map();
    for (const card of cards) {
      const text = fold([card.brand, card.kind, card.title, card.number, card.name].join(' '));
      if (!words.every((w) => text.includes(w))) continue;
      if (!brands.has(card.brand)) brands.set(card.brand, new Map());
      const kinds = brands.get(card.brand);
      if (!kinds.has(card.kind)) kinds.set(card.kind, []);
      kinds.get(card.kind).push(card);
    }
    return [...brands].sort((a, b) => last(a[0], b[0])).map(([brand, kinds]) => ({
      brand,
      kinds: [...kinds].sort((a, b) => last(a[0], b[0])).map(([kind, list]) => ({ kind, cards: list.sort((a, b) => by(a.title, b.title) || by(a.name, b.name)) })),
    }));
  }

  // ----------------------------------------------------------- rangement

  // Les fiches et les fichiers sont séparés : la page s'affiche sans lire toutes les cartes.
  const BASE = 'sonde';
  let base = null;
  const done = (request) => new Promise((ok, no) => {
    request.onsuccess = () => ok(request.result);
    request.onerror = () => no(request.error);
  });
  function open() {
    if (!base) {
      const request = indexedDB.open(BASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('fiches', { keyPath: 'id' });
        request.result.createObjectStore('fichiers');
      };
      base = done(request);
      base.catch(() => { base = null; });
    }
    return base;
  }
  async function run(mode, work) {
    const t = (await open()).transaction(['fiches', 'fichiers'], mode);
    const end = new Promise((ok, no) => {
      t.oncomplete = ok;
      t.onabort = t.onerror = () => no(t.error);
    });
    const result = work(t.objectStore('fiches'), t.objectStore('fichiers'));
    await end;
    return result && result.result;
  }
  const list = () => run('readonly', (cards) => cards.getAll());
  const bytes = (id) => run('readonly', (cards, files) => files.get(id));
  // Ce que le schéma PDF a appris sur les composants, rangé à côté du fichier de la carte.
  const plan = (id) => run('readonly', (cards, files) => files.get('schema:' + id));
  // Le PDF lui-même, pour l'afficher à côté de la carte.
  const pdf = (id) => run('readonly', (cards, files) => files.get('pdf:' + id));
  const put = (card, data, learnt, sheet) => run('readwrite', (cards, files) => {
    cards.put(card);
    if (data) files.put(data, card.id);
    if (learnt) files.put(learnt, 'schema:' + card.id);
    if (sheet) files.put(sheet, 'pdf:' + card.id);
  });
  const remove = (id) => run('readwrite', (cards, files) => {
    cards.delete(id);
    files.delete(id);
    files.delete('schema:' + id);
    files.delete('pdf:' + id);
  });

  return { describe, goesWith, arrange, list, bytes, plan, pdf, put, remove };
})();
