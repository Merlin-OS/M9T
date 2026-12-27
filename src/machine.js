/* La machine simulée : les Mac, ce qu'on y voit, ce qu'on essaie, et d'où peut venir la panne.
 * Une base de connaissances et un calcul de probabilités, écrits ici : rien n'est demandé à un
 * service, et chaque conclusion garde ses raisons. Aucun accès à l'interface.
 *
 * Sources publiques : support.apple.com 102623 et 102675 (démarrage et écrans), 102575, 102164,
 * 101666, 102535, 102601, 108900 (réanimer, restaurer), 120694 (prise DFU), 109509 et 102397
 * (chargeurs, voyant MagSafe), 102605 (SMC), 102539 (NVRAM), 102768 (voyant d'état), 102550 et
 * 102334 (Apple Diagnostics), 117308, 117310 à 117314, 125978 et 125984 (dépannage des portables),
 * 103864, 103867 et 103869 (iMac), 102969 (Mac mini, Mac Studio). Les lectures au testeur USB-C sont
 * des repères de réparateurs (repair.wiki, forum Rossmann). Lues le 27/12/2026. Les poids sont un
 * jugement de réparateur, pas une statistique. */
var SondeMachine = (() => {
  // ------------------------------------------------------------ les Mac

  /* modèle | année | famille : apple, t2 (Intel avec puce T2) ou intel | courant : ms3, ms2, ms1
   * (MagSafe), usbc, bloc (bloc magnétique) ou interne | stockage : soude ou module | b : barrettes */
  const LIST = {
    iMac: `24 pouces M6|2026|apple|bloc|soude
24 pouces M4|2024|apple|bloc|soude
24 pouces M3|2023|apple|bloc|soude
24 pouces M1|2021|apple|bloc|soude
27 pouces 5K|2020|t2|interne|soude|b
27 pouces 5K|2019|intel|interne|module|b
21,5 pouces 4K|2019|intel|interne|module|b
Pro 27 pouces|2017|t2|interne|module|b
27 pouces 5K|2017|intel|interne|module|b
21,5 pouces|2017|intel|interne|module|b
27 pouces 5K|2014-2015|intel|interne|module|b
21,5 pouces|2014-2015|intel|interne|module
27 pouces|2012-2013|intel|interne|module|b
21,5 pouces|2012-2013|intel|interne|module|b`,
    'MacBook Air': `13 et 15 pouces M5|2026|apple|ms3|soude
13 et 15 pouces M4|2025|apple|ms3|soude
13 et 15 pouces M3|2024|apple|ms3|soude
15 pouces M2|2023|apple|ms3|soude
13 pouces M2|2022|apple|ms3|soude
13 pouces M1|2020|apple|usbc|soude
13 pouces Intel|2020|t2|usbc|soude
13 pouces Retina|2018-2019|t2|usbc|soude
11 et 13 pouces|2013-2017|intel|ms2|module
11 et 13 pouces|2012|intel|ms2|module`,
    'MacBook Pro': `14 pouces M6|2026|apple|ms3|soude
14 et 16 pouces M5 Pro ou Max|2026|apple|ms3|soude
14 pouces M5|2025|apple|ms3|soude
14 pouces M4|2024|apple|ms3|soude
14 et 16 pouces M4 Pro ou Max|2024|apple|ms3|soude
14 pouces M3|2023|apple|ms3|soude
14 et 16 pouces M3 Pro ou Max|2023|apple|ms3|soude
14 et 16 pouces M2 Pro ou Max|2023|apple|ms3|soude
13 pouces M2|2022|apple|usbc|soude
14 et 16 pouces M1 Pro ou Max|2021|apple|ms3|soude
13 pouces M1|2020|apple|usbc|soude
13 pouces Intel|2020|t2|usbc|soude
16 pouces|2019|t2|usbc|soude
13 et 15 pouces Touch Bar|2018-2019|t2|usbc|soude
13 et 15 pouces Touch Bar|2016-2017|intel|usbc|soude
13 pouces sans Touch Bar|2016-2017|intel|usbc|module
13 et 15 pouces Retina|2012-2015|intel|ms2|module
13 et 15 pouces|2012|intel|ms1|module|b`,
    MacBook: `Neo||apple|usbc|soude
12 pouces|2015-2017|intel|usbc|soude`,
    'Mac mini': `M6 ou M5 Pro|2026|apple|interne|module
M4 ou M4 Pro|2024|apple|interne|module
M2 ou M2 Pro|2023|apple|interne|soude
M1|2020|apple|interne|soude
Intel|2018|t2|interne|soude|b
Intel|2014|intel|interne|module
Intel|2012|intel|interne|module|b`,
    'Mac Studio': `M5|2026|apple|interne|module
M4 Max ou M3 Ultra|2025|apple|interne|module
M2 Max ou Ultra|2023|apple|interne|module
M1 Max ou Ultra|2022|apple|interne|module`,
    'Mac Pro': `M2 Ultra|2023|apple|interne|module
Intel|2019|t2|interne|module|b`,
  };
  const FORMS = { iMac: 'imac', 'Mac mini': 'boite', 'Mac Studio': 'boite', 'Mac Pro': 'boite' };
  const MACHINES = Object.entries(LIST).flatMap(([kind, text]) => text.split('\n').map((line) => {
    const [name, years, family, power, store, sticks] = line.split('|');
    const year = +years.slice(0, 4) || 2026;
    return { id: [kind, name, years].join(' ').trim(), kind, name, years, year, family, power, store, sticks: sticks === 'b', form: FORMS[kind] || 'portable', neo: name === 'Neo' };
  }));
  const FAMILY = { apple: 'puce Apple', t2: 'Intel avec puce T2', intel: 'Intel sans puce T2' };
  const find = (id) => MACHINES.find((m) => m.id === id) || null;

  // Une carte rangée par M9T (« MacBook Air 13 pouces M3, 2024 ») donne sa machine.
  function fromTitle(title) {
    const kind = Object.keys(LIST).sort((a, b) => b.length - a.length).find((k) => title.startsWith(k + ' '));
    if (!kind) return null;
    const year = +(/20\d\d/.exec(title) || [])[0];
    const chip = (/\bM\d( Pro| Max| Ultra)?\b/.exec(title) || [])[0];
    const inch = (/(\d\d(,5)?) pouces/.exec(title) || [])[1];
    const span = (m) => { const [a, b] = m.years.split('-').map(Number); return year >= a && year <= (b || a); };
    const near = MACHINES.filter((m) => m.kind === kind && (!year || span(m)) && (!chip || m.name.includes(chip.slice(0, 2))) && (chip || !/\bM\d\b/.test(m.name)));
    const same = (m, word) => (m.name.includes(word) === title.includes(word) ? 2 : 0);
    const fit = (m) => same(m, 'Retina') + same(m, 'sans Touch Bar') + (inch && m.name.includes(inch) ? 1 : 0);
    return near.sort((a, b) => fit(b) - fit(a))[0] || null;
  }

  const portable = (m) => m.form === 'portable';
  const magsafe = (m) => m.power.startsWith('ms');
  const modern = (m) => m.family !== 'intel'; // se met en DFU

  // La prise DFU, telle qu'Apple la donne modèle par modèle.
  function dfuPort(m) {
    if (!modern(m)) return '';
    if (m.kind === 'Mac Pro') return 'boîtier tour : sur le dessus, la prise USB-C la plus éloignée du bouton ; boîtier rack : à l’avant, la plus proche du bouton';
    if (portable(m)) {
      const right = m.family === 't2' || (m.kind === 'MacBook Air' && m.year >= 2025) || (m.kind === 'MacBook Pro' && /^14 pouces M[4-6]$/.test(m.name));
      return `la prise USB-C la plus à ${right ? 'droite' : 'gauche'}, quand on regarde le côté gauche du Mac`;
    }
    if (m.kind === 'Mac mini' && m.family === 'apple') return m.year >= 2025 ? 'la prise USB-C du milieu, à l’arrière' : 'la prise USB-C la plus à gauche, vue de l’arrière';
    return 'la prise USB-C la plus à droite, vue de l’arrière';
  }

  function chargerOf(m) {
    if (m.power === 'bloc') return 'le bloc d’alimentation magnétique de l’iMac';
    if (!portable(m)) return 'le câble secteur, l’alimentation est à l’intérieur';
    if (m.neo) return 'chargeur USB-C de 20 W';
    if (m.power === 'ms3') return m.kind === 'MacBook Air' ? 'MagSafe 3, chargeur de 30 à 70 W' : 'MagSafe 3, chargeur de 67 à 140 W selon la taille';
    if (m.power === 'usbc') return m.kind === 'MacBook Pro' ? (/16/.test(m.name) ? 'USB-C, 96 W' : /15/.test(m.name) ? 'USB-C, 61 W en 13 pouces, 87 W en 15 pouces' : 'USB-C, 61 W') : 'USB-C, 30 W';
    return m.power === 'ms2' ? 'MagSafe 2' : 'MagSafe';
  }
  // En clair, pour l'en-tête : ce qu'il faut savoir de ce modèle avant de commencer.
  const factsOf = (m) => [FAMILY[m.family], 'alimentation : ' + chargerOf(m), m.store === 'module' ? 'stockage sur une carte amovible' : 'stockage soudé', dfuPort(m) && 'DFU : ' + dfuPort(m)].filter(Boolean).map((x) => x.charAt(0).toUpperCase() + x.slice(1) + '.').join(' ');
  const HOW = {
    rec: (m) => (m.family === 'apple' ? 'Éteins-le, puis garde le bouton d’allumage enfoncé jusqu’à voir « Options ».' : 'Allume-le en tenant Commande et R.'),
    safe: (m) => (m.family === 'apple' ? 'Garde le bouton d’allumage enfoncé jusqu’aux options, choisis le disque, puis tiens Majuscule en cliquant sur « Continuer ».' : 'Allume-le en tenant Majuscule.'),
    diag: (m) => (m.family === 'apple' ? 'Garde le bouton d’allumage enfoncé jusqu’aux options, puis tiens Commande et D.' : 'Allume-le en tenant D. Si rien ne vient, Option et D.'),
    smc: (m) => (!portable(m) ? 'Débranche-le 15 secondes, rebranche-le, attends 5 secondes, puis allume-le.'
      : m.family === 't2' ? 'Éteint : tiens Contrôle gauche, Option gauche et Majuscule droite 7 secondes, ajoute le bouton d’allumage, encore 7 secondes. Relâche, attends, allume.'
        : 'Éteint : tiens Majuscule, Contrôle et Option à gauche, avec le bouton d’allumage, 10 secondes. Relâche, puis allume.'),
    dfu: (m) => `Prise DFU : ${dfuPort(m)}. ` + (!portable(m) ? 'Débranche-le du courant, tiens le bouton d’allumage et rebranche-le sans relâcher, 10 secondes au plus.'
      : m.family === 't2' ? 'Tiens Contrôle gauche, Option gauche, Majuscule droite et le bouton d’allumage 3 secondes environ.'
        : 'Éteint : un appui bref sur le bouton d’allumage, puis tout de suite Contrôle gauche, Option gauche, Majuscule droite et le bouton, 10 secondes. Relâche tout sauf le bouton, encore 10 secondes.') + ' Câble USB-C de données, pas un câble Thunderbolt 3. L’écran reste noir, c’est normal.',
  };

  // ------------------------------------------------- d'où ça peut venir

  /* kind : simple, logiciel, piece ou carte. base : ce qui arrive le plus souvent, à égalité de
   * signes. fault : la panne correspondante du diagnostic sur la carte ; at : ses circuits à voir
   * d'abord. fix : que faire. */

  const CAUSES = {
    stuck: { say: 'Un blocage passager', kind: 'simple', base: 0.3, fix: 'Rien à réparer. Mets macOS à jour, et surveille si cela revient.' },
    empty: { say: 'Une batterie vide', kind: 'simple', base: 0.2, only: portable, fix: 'Laisse-le charger au moins 30 minutes avant de conclure.' },
    charger: { say: (m) => (portable(m) ? 'Le chargeur, son câble ou la prise' : 'Le câble secteur ou la prise murale'), kind: 'simple', base: 0.4, fix: 'Remplace le câble ou le chargeur par un modèle de la bonne puissance.' },
    extra: { say: 'Un appareil branché dessus', kind: 'simple', base: 0, fix: 'Rebranche-les un par un pour trouver celui qui bloque.' },
    pair: { say: 'Le clavier ou la souris externe', kind: 'simple', base: -1, fix: 'Allume-le, recharge-le, ou branche-le par câble.' },
    monitor: { say: 'L’écran externe, son câble ou son réglage', kind: 'simple', base: 0.4, only: (m) => m.form === 'boite', fix: 'Vérifie l’entrée choisie sur l’écran, puis change le câble.' },
    net: { say: 'Le réseau pendant la récupération', kind: 'simple', base: -1, fix: 'Essaie un autre Wi-Fi ou un câble réseau.' },
    lock: { say: 'Un verrouillage, pas une panne', kind: 'simple', base: -2, fix: 'Mot de passe du programme interne, code envoyé par Localiser ou verrouillage d’activation : seul le propriétaire peut le lever.' },
    host: { say: 'Le câble ou le Mac qui sert à réparer', kind: 'simple', base: -1.5, only: modern, fix: 'Câble USB-C de données, sans hub, sur la bonne prise, et un Mac sous macOS 14 ou plus récent avec Internet.' },
    smc: { say: 'Le contrôleur SMC, à remettre à zéro', kind: 'logiciel', base: -0.3, only: (m) => m.family !== 'apple', fix: 'C’est fait. Si cela revient, cherche ce qui le dérègle : batterie, capteur, chargeur.' },
    nvram: { say: 'Les réglages de démarrage (NVRAM)', kind: 'logiciel', base: -0.8, only: (m) => m.family !== 'apple', fix: 'C’est fait. Vérifie le disque de démarrage dans les réglages.' },
    system: { say: 'macOS, abîmé ou incomplet', kind: 'logiciel', base: 0.4, fix: 'Répare le disque avec Utilitaire de disque, puis réinstalle macOS depuis la récupération : les données restent.', cure: ['rec', 'du', 'reinst'] },
    firmware: { say: 'Le micrologiciel, à réanimer', kind: 'logiciel', base: 0, only: modern, fault: 'restore', at: ['rom'], fix: 'Réanime-le depuis un autre Mac, en DFU. Réanimer n’efface rien ; restaurer efface tout.', cure: ['dfu', 'revive', 'restore'] },
    battery: { say: 'La batterie', kind: 'piece', base: 0.2, only: portable, fault: 'charge', fix: 'Remplace la batterie. Si elle est gonflée, arrête de l’utiliser tout de suite.' },
    port: { say: 'La prise de charge ou sa nappe', kind: 'piece', base: 0, only: portable, fault: 'charge', fix: 'Nettoie la prise à la brosse sèche, essaie l’autre prise et l’autre sens, puis remplace la petite carte de charge.' },
    supply: { say: (m) => (m.power === 'bloc' ? 'Le bloc d’alimentation' : 'L’alimentation interne'), kind: 'piece', base: 0.4, only: (m) => !portable(m), fault: 'dead', at: ['input'], fix: 'Remplace l’alimentation. À l’intérieur, elle garde une tension dangereuse même débranchée.' },
    inlet: { say: 'La carte adaptateur, où arrive le courant', kind: 'piece', base: -0.3, only: (m) => m.power === 'bloc', fault: 'dead', at: ['input'], fix: 'Cherche une broche tordue ou corrodée dans la prise ronde, puis remplace la petite carte adaptateur avant la carte mère.' },
    button: { say: 'Le bouton d’allumage ou sa nappe', kind: 'piece', base: -0.4, fault: 'button', fix: 'Rebranche sa nappe, puis essaie un autre bouton.' },
    loose: { say: 'Une nappe mal remise', kind: 'piece', base: -0.6, fault: 'plugs', fix: 'Rebranche toutes les nappes, une par une, jusqu’au clic.' },
    audio: { say: (m) => (m.neo ? 'Le haut-parleur gauche ou son câble' : 'La petite carte audio'), kind: 'piece', base: -0.8, only: (m) => m.family === 'apple' && portable(m) && m.year >= 2024, fault: 'audio', fix: 'S’il démarre sans elle, remplace-la.' },
    las: { say: 'Le capteur d’angle de l’écran', kind: 'piece', base: -0.8, only: (m) => m.family === 'apple' && portable(m), fault: 'lid', fix: 'Si le défaut part quand sa nappe est débranchée, remplace-le.' },
    panel: { say: 'L’écran ou sa nappe', kind: 'piece', base: 0.1, only: (m) => m.form !== 'boite', fault: 'display', fix: 'Rebranche sa nappe, puis essaie un autre écran.' },
    light: { say: 'Le rétroéclairage', kind: 'carte', base: -0.3, only: (m) => m.form !== 'boite', fault: 'light', fix: 'Mesure le circuit de lumière sur la carte, puis essaie un autre écran.' },
    sensor: { say: 'Un capteur de température absent', kind: 'piece', base: -0.4, fault: 'fan', at: ['sensor'], fix: 'Rebranche les nappes des capteurs. Le rapport de plantage donne souvent le nom de celui qui manque.' },
    fan: { say: 'Un ventilateur bloqué ou encrassé', kind: 'piece', base: -0.6, only: (m) => !(m.kind === 'MacBook Air' && m.family === 'apple') && m.kind !== 'MacBook', fault: 'fan', at: ['fan'], fix: 'Dépoussière-le et vérifie qu’il tourne librement, sinon remplace-le.' },
    disk: { say: 'Le SSD ou le disque', kind: 'piece', base: 0, only: (m) => m.store === 'module', fault: 'storage', at: ['storage'], fix: 'Essaie un autre SSD. Sur un Mac à puce Apple, il doit être du même modèle et le Mac est à restaurer ensuite.' },
    ram: { say: (m) => (m.sticks ? 'Une barrette de mémoire' : 'La mémoire vive, soudée'), kind: 'carte', base: -0.5, fault: 'loop', at: ['ram'], fix: 'Barrettes : essaie-les une par une. Soudée : mesure ses alimentations sur la carte.' },
    kbd: { say: 'Le clavier', kind: 'piece', base: -1, only: portable, fault: 'keys', at: ['kbd'], fix: 'Rebranche sa nappe. S’il est rivé, le dessus complet se remplace.' },
    trackpad: { say: 'Le trackpad ou sa nappe', kind: 'piece', base: -1, only: portable, fault: 'keys', at: ['tpad'], fix: 'Rebranche sa nappe, vérifie que la batterie ne pousse pas dessous, puis remplace-le.' },
    touchid: { say: 'Le bouton Touch ID', kind: 'piece', base: -1, only: (m) => portable(m) && m.year >= 2016, fault: 'keys', at: ['touchid'], fix: 'Rebranche sa nappe. Il est lié à la carte mère : un bouton d’une autre machine n’ouvrira pas la session avec le doigt.' },
    speaker: { say: 'Un haut-parleur', kind: 'piece', base: -1, fault: 'audio', fix: 'Mesure-le : quelques ohms. Sinon remplace la paire.' },
    mic: { say: 'Le micro ou sa nappe', kind: 'piece', base: -1, fault: 'audio', at: ['mic'], fix: 'Sur beaucoup de portables, il fait partie du dessus.' },
    camera: { say: 'La caméra ou sa nappe', kind: 'piece', base: -1, only: (m) => m.form !== 'boite', fault: 'camera', fix: 'Rebranche sa nappe. Elle fait partie de l’écran sur les portables.' },
    wifi: { say: 'Le Wi-Fi ou ses antennes', kind: 'piece', base: -1, fault: 'wifi', fix: 'Vérifie les prises d’antenne, puis le module.' },
    io: { say: 'Une prise USB-C, ou la petite carte qui la porte', kind: 'piece', base: -1, fault: 'usb', fix: 'Nettoie-la, essaie les deux sens, puis remplace la petite carte.' },
    usbc: { say: 'La puce qui gère l’USB-C, sur la carte', kind: 'carte', base: -0.2, only: (m) => m.power === 'usbc' || m.power === 'ms3', fault: 'nodfu', at: ['usb'], fix: 'Mesure ses alimentations de veille et les lignes de la prise.' },
    rail: { say: 'Une alimentation de la carte mère, souvent en court-circuit', kind: 'carte', base: 0.1, fault: 'dead', fix: 'Carte débranchée, cherche une ligne à la masse, puis suis les tensions dans l’ordre.' },
    nand: { say: 'La mémoire de stockage soudée, ou son alimentation', kind: 'carte', base: 0, only: (m) => m.store === 'soude', fault: 'storage', at: ['storage'], fix: 'Mesure ses alimentations : court-circuit débranché, puis tension pendant la restauration. Si tout est bon, la mémoire ou ses soudures sont en cause.' },
    gpu: { say: 'La puce graphique', kind: 'carte', base: -0.8, only: (m) => m.family !== 'apple', fault: 'display', at: ['core', 'display'], fix: 'Confirme avec un écran externe, puis mesure ses alimentations.' },
    soc: { say: 'Le processeur ou ses soudures', kind: 'carte', base: -0.8, fault: 'dead', at: ['core', 'main'], fix: 'À n’accuser qu’en dernier, quand toutes ses alimentations sont bonnes.' },
  };
  /* Défauts connus, par modèle : reconnus par Apple (programme de réparation) ou repérés par des
   * réparateurs. Ils pèsent un peu, et seulement si le signe est là. */
  const KNOWN = [
    { on: (m) => m.kind === 'MacBook Pro' && /^13/.test(m.name) && m.years === '2016-2017', cause: 'light', when: (s) => ['sombre', 'raye', 'noir'].includes(s.see.screen), say: '13 pouces 2016 : taches claires en bas de l’écran, puis lumière qui s’éteint quand on l’ouvre trop. C’est la nappe de l’écran.', from: 'Apple, programme de 2019, terminé' },
    { on: (m) => m.kind === 'MacBook Pro' && m.years === '2016-2017', cause: 'battery', when: (s) => (s.see.bad || []).includes('charge'), say: 'Modèles 2016 et 2017 : la charge reste bloquée à 1 %. Mets d’abord macOS à jour, puis remplace la batterie.', from: 'Apple, programme de 2021' },
    { on: (m) => m.name === '13 pouces sans Touch Bar', cause: 'disk', when: (s) => ['dossier', 'pomme', 'barre', 'croix'].includes(s.see.screen), say: 'SSD de 128 ou 256 Go des machines vendues entre juin 2017 et juin 2018 : il peut perdre les données et lâcher.', from: 'Apple, programme de 2018, terminé' },
    { on: (m) => (m.kind === 'MacBook' && m.family === 'intel') || (m.kind === 'MacBook Air' && m.years === '2018-2019') || (m.kind === 'MacBook Pro' && ['2016-2017', '2018-2019'].includes(m.years)), cause: 'kbd', when: (s) => (s.see.bad || []).includes('clavier'), say: 'Clavier papillon : touches qui se répètent, collent ou ne répondent plus.', from: 'Apple, programme terminé en novembre 2024' },
    { on: (m) => m.kind === 'MacBook Pro' && /Retina/.test(m.name), cause: 'battery', when: (s) => (s.see.bad || []).some((b) => ['batt', 'chaud', 'charge'].includes(b)), say: '15 pouces de mi-2015 : batterie rappelée, risque de feu. Vérifie le numéro de série sur le site d’Apple avant de le rallumer.', from: 'Apple, rappel de 2019, toujours ouvert' },
    { on: (m) => m.kind === 'Mac mini' && m.year === 2023, cause: 'rail', when: (s) => s.see.life === 'aucun' || s.see.lamp === 'eteint', say: 'Mac mini M2 fabriqué du 16 juin au 23 novembre 2024 : il peut ne plus s’allumer. Apple le répare gratuitement, trois ans après la vente.', from: 'Apple, programme de juin 2025, ouvert' },
    { on: (m) => m.kind === 'MacBook Pro' && m.name === '16 pouces', cause: 'nand', when: (s) => ['exclam', 'dossier', 'noir'].includes(s.see.screen), say: '16 pouces 2019 : court-circuit sur l’alimentation du stockage soudé. De 1 à 3 ohms à la masse sur cette ligne, les puces sont le plus souvent mortes.', from: 'Repère de réparateurs, à vérifier' },
  ];
  const knownOf = (m) => KNOWN.filter((k) => k.on(m));

  const KINDS = { simple: 'Simple', logiciel: 'Logiciel', piece: 'Pièce', carte: 'Carte mère' };
  const nameOf = (key, m) => { const { say } = CAUSES[key]; return typeof say === 'function' ? say(m) : say; };

  /* Où regarder sur la carte pour cette cause : la panne du diagnostic, et ses circuits d'abord.
   * Une restauration ratée se suit comme telle : les tensions se mesurent pendant la copie. */
  function placeOf(key, s) {
    const c = CAUSES[key];
    if (!c.fault) return null;
    const copy = ['install', 'debut'].includes(s.done.restore) || s.done.revive === 'non';
    const fault = copy && ['nand', 'disk', 'ram', 'soc', 'rail'].includes(key) ? 'restore' : c.fault;
    return { fault, first: c.at || (fault === 'restore' ? ['main'] : []) };
  }

  // ------------------------------------------------------ ce qu'on voit

  /* Chaque réponse change le poids des causes : « rail+1.5 » le monte, « rail-2 » le baisse,
   * « rail! » l'écarte. « * » vaut pour toutes les causes qui ne sont pas citées. */
  const RAN = 'charger-1.5 empty-2 button-2 port-1 inlet-1.5 supply-0.5 light-1 monitor-1.5 lock-2 pair-2 net-1';
  const BOOTS = 'charger-3 supply-3 inlet-3 empty! button! usbc-2 port-2 rail-0.7 light! monitor-3 net-1 lock! smc-0.5';
  // Arrivé à la session : le démarrage est hors de cause, le chargeur et les prises restent possibles.
  const RUNS = 'stuck-0.7 charger-0.8 port-0.8 usbc-0.8 supply-1.5 inlet-1.5 empty! button-1 light! monitor-2 net-2 lock! host! firmware! panel-3 nand-1.5 disk-0.8 ram-0.3 gpu-0.5 soc-1.5 rail-1.5 loose-0.3 kbd0 trackpad0 touchid0 speaker0 mic0 camera0 wifi0 io0';
  const ASKS = {
    screen: {
      ask: 'Ce que montre l’écran',
      one: {
        noir: ['Noir', 'rail+1.2 charger+1 supply+1 inlet+0.8 usbc+1 port+0.5 button+0.5 panel+0.8 light+0.3 empty+1 stuck+1 battery+0.5 firmware+0.8 soc+0.5 monitor+1 smc+0.7 audio+0.2 las+0.4 loose+0.4 ram+0.4 nand-1.5 disk-2 system-1.5 net! lock! pair!', 'Rien ne s’affiche. Le Mac peut être éteint, ou allumé sans image.'],
        sombre: ['Image très sombre', 'light+4 panel+1.8 *-4', 'L’image est là, mais sans lumière : le Mac démarre.'],
        pomme: ['Logo Apple, puis rien', BOOTS + ' system+1.8 disk+1.5 nand+1.5 extra+0.8 ram+0.7 gpu+0.8 soc+0.3 firmware+0.3 stuck+0.6 nvram+0.3 panel-3', 'Il commence à démarrer puis se fige.'],
        barre: ['Barre qui n’avance plus', BOOTS + ' system+2.2 disk+1.5 nand+1.2 extra+0.8 gpu+0.8 ram+0.5 stuck+0.6 firmware-0.5 panel-3', 'Pendant une mise à jour, elle peut rester longtemps immobile. Laisse-lui une nuit avant de conclure.'],
        dossier: ['Dossier « ? »', 'disk+3.2 nand+2.8 system+2 loose+0.6 nvram+0.8 extra-0.5 ram-1.5 rail-2 *-4', 'Le disque de démarrage est introuvable, ou n’a pas de macOS qui marche.'],
        interdit: ['Cercle barré', 'system+4 disk+0.5 nand-0.5 *-4', 'Le disque a bien un macOS, mais pas une version que ce Mac peut lancer.'],
        exclam: ['Rond avec « ! »', 'firmware+3 nand+1 soc+0.4 ram+0.4 rail-0.3 battery-0.5 usbc-0.5 host0 system-1.5 audio-1 las-1 loose-1 *-4', 'Le micrologiciel doit être réanimé ou restauré depuis un autre Mac.'],
        globe: ['Globe avec avertissement', 'net+2.5 system+1.2 disk+1.2 nand+1 wifi+0.8 *-4', 'La récupération par Internet n’a pas réussi à démarrer.'],
        croix: ['Rond avec une croix', 'system+3 nand+0.8 disk+0.8 *-3', 'macOS n’a pas réussi à démarrer et propose l’assistant de récupération.'],
        vide: ['Gris ou bleu, vide', BOOTS + ' system+1.6 gpu+1.3 panel+0.3 disk+0.6 firmware+0.8 nand+0.4 extra+0.5 ram+0.3 stuck+0.6', 'Il semble démarrer, mais rien n’arrive.'],
        cadenas: ['Cadenas', 'lock+6 *-5', 'Un mot de passe protège le démarrage. Il apparaît quand on démarre sur un autre disque.'],
        code: ['Code ou activation', 'lock+6 *-5', 'Le Mac est verrouillé à distance, ou lié au compte de son propriétaire.'],
        souris: ['Dessin de souris ou de clavier', 'pair+6 *-4', 'Le Mac ne voit ni souris ni clavier.'],
        raye: ['Lignes, taches, fausses couleurs', 'panel+3.5 gpu+2 soc+0.3 loose+0.8 light-1 *-4', 'Des lignes dans les deux sens viennent presque toujours d’un écran fêlé.'],
        session: ['Arrive à la session', RUNS, 'Le démarrage est bon. La panne est ailleurs.'],
      },
    },
    life: {
      ask: 'Donne-t-il signe de vie ?',
      one: {
        aucun: ['Aucun signe', 'rail+1.2 charger+1.2 supply+1.5 inlet+1.2 usbc+1 port+0.8 button+1 empty+1 battery+0.7 firmware+0.4 smc+0.6 audio+0.4 las+0.2 loose+0.3 panel-2.5 light! system! disk! nand-1 gpu-1 soc+0.2 monitor-1.5'],
        signes: ['Il réagit : son, ventilateur, clic du trackpad, chaleur', 'charger-3 supply-2.5 inlet-2.5 empty-2 button-2.5 port-1.5 usbc-1 rail-0.5 panel+1 light+0.8 monitor+1.2 firmware+0.7 soc+0.3 ram+0.4'],
      },
    },
    led: {
      ask: 'Voyant du câble MagSafe', only: magsafe,
      one: {
        orange: ['Orange fixe', 'charger-3 port-2 empty+0.5 usbc-1.5', 'En charge, ou charge en pause.'],
        vert: ['Vert fixe', 'charger-2.5 port-1.5 empty-2 usbc-1', 'Batterie pleine.'],
        clignote: ['Orange qui clignote', 'charger+1.5 port+1.8 battery+0.5 usbc+0.7', 'Souvent un problème de contact : essuie la prise et le connecteur.'],
        trois: ['Trois clignotements, puis éteint', 'port+1.8 usbc+1.5 rail+1 battery+0.8 charger+0.6', 'Apple y voit un problème matériel possible.'],
        eteint: ['Éteint', 'charger+1.2 port+1 usbc+0.9 rail+0.9 firmware+0.6 battery+0.2 stuck+1.4', 'Le Mac est peut-être resté en mode DFU : tiens le bouton 10 secondes, puis rallume.'],
      },
    },
    amp: {
      ask: 'Testeur USB-C, si tu en as un', only: (m) => m.power === 'usbc' || m.power === 'ms3',
      one: {
        zero: ['Rien ne passe', 'port+1.6 charger+1 usbc+1.5 rail+0.8'],
        bas: ['5 V, moins de 0,05 A', 'rail+2.4 usbc+1 firmware+0.6 charger-1', 'Repère de réparateurs : ligne principale absente ou en court-circuit.'],
        moyen: ['5 V, de 0,1 à 0,3 A', 'usbc+2.4 rail+0.7 charger-0.5', 'Repère de réparateurs : la puce USB-C ne négocie pas.'],
        haut: ['20 V, le courant monte', 'charger! port-2.5 usbc-3 rail-0.5 empty+0.6 firmware+0.4', 'La négociation est faite, le Mac consomme.'],
      },
    },
    lamp: {
      ask: 'Voyant à l’avant', only: (m) => m.form === 'boite',
      one: {
        blanc: ['Blanc fixe', 'supply-3 charger-3 rail-1 button-3 monitor+1.2', 'Il est allumé : cherche du côté de l’image.'],
        ambre: ['Orange, fixe ou clignotant vite', 'firmware+4 supply-2 charger-3 *-1.5', 'Le Mac attend qu’on réanime son micrologiciel.'],
        pulse: ['Blanc qui clignote dès l’allumage', 'ram+1.5 rail+1 soc+1 disk+0.8 nand+0.8 monitor-3 charger-3', 'Problème matériel : lance Apple Diagnostics.'],
        eteint: ['Éteint', 'supply+1.2 charger+1 button+0.6 rail+0.8 monitor-3 system-3'],
      },
    },
    mains: {
      ask: 'Le courant',
      one: {
        oui: ['Branché', 'stuck0'],
        non: ['Pas branché', 'empty+2.5 charger+0.6 rail-0.8 supply-1.5 usbc-0.5', 'Branche-le d’abord : l’essai ne dit rien sans courant.'],
        secteur: ['Ne marche que branché', 'battery+4 smc+0.5 usbc+0.4'],
        batterie: ['Ne marche que sur batterie', 'charger+2.5 port+2.2 usbc+1.8 battery-2'],
      },
      hide: { secteur: 1, batterie: 1 },
    },
    moves: {
      ask: 'Comment il se comporte',
      one: {
        stable: ['Il reste dans cet état', 'sensor-1.5'],
        coupe: ['S’éteint tout seul', 'battery+2 supply+1.2 rail+1 sensor+0.7 fan+0.6 charger+0.5 ram+0.3 soc+0.3 smc+0.5'],
        boucle: ['Redémarre en boucle, tout de suite', 'rail+1.5 system+0.8 ram+0.8 battery+0.7 supply+0.8 extra+0.4 firmware+0.5 audio+0.6 las+0.2'],
        trois: ['Redémarre au bout de quelques minutes', 'sensor+3.5 loose+1 fan+0.5 battery+0.5 system+0.3'],
        panic: ['Dit qu’il a redémarré à cause d’un problème', 'system+1 extra+1.2 ram+0.9 sensor+1 nand+0.5 disk+0.5 gpu+0.6'],
        lent: ['Marche, mais très lentement', 'sensor+1.4 battery+1 system+1 disk+1.2 fan+0.6 smc+0.5'],
      },
    },
    // Ce qu'un rapport collé désigne. S'il existe, c'est que macOS a tourné ou que la restauration a commencé.
    log: {
      ask: 'Rapport de plantage ou journal',
      many: {
        sensor: ['Plantage : un capteur ne répond plus', RAN + ' sensor+4 loose+1.2 battery+0.8 fan-0.5 system-1 nand-1 disk-1 panel-1'],
        storage: ['Plantage : le stockage ne répond plus', RAN + ' disk+3 nand+3 system+0.6 ram+0.3 rail+0.3 panel-1'],
        display: ['Plantage : le contrôleur d’écran', RAN + ' system+1.4 extra+1.4 gpu+1.8 panel+1 soc+0.6'],
        gpu: ['Plantage : la partie graphique', RAN + ' gpu+3 soc+1.8 system+1 ram+0.6'],
        wifi: ['Plantage : la puce Wi-Fi', RAN + ' wifi+3.5 system+0.6 panel-1'],
        pcie: ['Plantage : une puce reliée en PCIe', RAN + ' wifi+1.4 extra+1.4 disk+1.2 nand+0.5 rail+0.8'],
        power: ['Plantage : la gestion du courant', RAN + ' rail+1.5 smc+1.8 battery+1.2 sensor+0.6 soc+0.5'],
        ram: ['Plantage : la mémoire vive', RAN + ' ram+3.5 soc+1.2'],
        usb: ['Plantage : un contrôleur USB', RAN + ' extra+2.5 io+1.4 usbc+1.4'],
        sep: ['Plantage : la Secure Enclave', RAN + ' firmware+1.2 soc+1.4 touchid+0.8'],
        rien: ['Plantage : aucune puce désignée', RAN + ' system+1.2 extra+1 ram+0.6'],
        'r-stock': ['Restauration arrêtée au stockage', RAN + ' nand+3 disk+3 ram+0.8 system-1 panel-1'],
        'r-debut': ['Restauration arrêtée au démarrage de la carte', RAN + ' ram+1.4 soc+1.2 rail+1 firmware+0.4 system-1'],
        'r-micro': ['Restauration arrêtée aux micrologiciels', RAN + ' firmware+1 soc+1.4 rail+0.8 nand+0.8 system-1'],
        'r-usb': ['Restauration arrêtée à la liaison USB', RAN + ' host+3 usbc+1 io+0.8 system-0.5'],
      },
    },
    past: {
      ask: 'Ce qui lui est arrivé',
      many: {
        liquide: ['Un liquide', 'rail+1.3 usbc+1 port+0.6 kbd+1.2 light+0.8 audio+0.4 trackpad+0.4 panel+0.4 stuck-1'],
        chute: ['Une chute ou un choc', 'panel+1.3 port+0.4 disk+0.7 loose+0.6 soc+0.3 las+0.3 fan+0.3'],
        maj: ['Une mise à jour interrompue', 'firmware+2 system+1.8'],
        ouvert: ['Ouvert ou réparé récemment', 'loose+2.2 sensor+1.6 las+0.7 panel+0.6 battery+0.4 audio+0.3 button+0.5'],
        stock: ['Des mois sans servir', 'battery+1.5 empty+1.5'],
      },
    },
    bad: {
      ask: 'Ce qui ne marche pas',
      many: {
        charge: ['Il ne charge pas', 'charger+2 port+1.6 battery+1.8 usbc+1.5 smc+0.6'],
        batt: ['Batterie qui fond ou gonflée', 'battery+4'],
        veille: ['Mise en veille ou réveil', 'las+3.5 system+0.7 battery+0.3'],
        chaud: ['Ventilateur à fond ou surchauffe', 'fan+2.6 sensor+2.5 smc+0.6 system+0.4'],
        clavier: ['Clavier', 'kbd+4 loose+0.8 las+0.3'],
        trackpad: ['Trackpad', 'trackpad+4 battery+0.6 las+0.7 loose+0.8'],
        doigt: ['Touch ID', 'touchid+4 loose+0.8'],
        son: ['Son', 'speaker+3 audio+2 loose+0.6 system+0.3'],
        micro: ['Micro', 'mic+4 loose+0.6'],
        wifi: ['Wi-Fi ou Bluetooth', 'wifi+4 loose+0.7 system+0.4'],
        prise: ['Une prise USB-C', 'io+4 usbc+1 loose+0.5'],
        camera: ['Caméra', 'camera+4 panel+0.6 loose+0.7'],
      },
      only: { batt: portable, veille: portable, charge: portable, clavier: portable, trackpad: portable, doigt: (m) => portable(m) && m.year >= 2016, camera: (m) => m.form !== 'boite' },
    },
    plugs: {
      ask: 'Ce qui est branché dessus',
      many: { disque: ['Clé ou disque', 'extra+0.4'], hub: ['Hub ou station', 'extra+0.6'], ecran: ['Écran externe', 'extra+0.2'], clavier: ['Clavier ou souris', 'extra0'] },
    },
  };

  // ----------------------------------------------------- ce qu'on essaie

  /* cost : 1 sans outil, 2 avec du matériel, 3 en ouvrant la machine. when : seulement si cela a un
   * sens à ce moment. Une réponse « =cause » veut dire que cela a réparé, et que c'était elle. */
  const dark = (s) => ['noir', 'vide', 'sombre', 'raye', undefined].includes(s.see.screen);
  const boots = (s) => ['pomme', 'barre', 'vide', 'croix', 'session'].includes(s.see.screen);
  const up = (s) => s.see.life !== 'aucun';
  const off = (s) => ['noir', undefined].includes(s.see.screen);
  const TRIES = {
    hold: { say: 'Tenir le bouton 10 secondes, puis rallumer', cost: 1, when: (m, s) => s.see.screen !== 'session' && s.see.screen !== 'exclam', out: { ok: ['Il redémarre bien', '=stuck'], non: ['Pareil', 'stuck!'] } },
    charger: { say: (m) => (portable(m) ? 'Essayer un autre chargeur et un autre câble' : 'Essayer une autre prise et un autre câble secteur'), how: (m) => 'Il lui faut : ' + chargerOf(m) + '.', cost: 1, when: (m, s) => off(s) || (s.see.bad || []).includes('charge') || s.see.moves === 'coupe', out: { ok: ['Ça marche', '=charger'], non: ['Pareil', 'charger!'] } },
    load: { say: 'Laisser charger 30 minutes, puis réessayer', cost: 1.2, only: portable, when: (m, s) => off(s), out: { ok: ['Il démarre', '=empty'], non: ['Pareil', 'empty! battery+0.3'] } },
    ports: { say: 'Brosser les prises, puis charger sur chacune, dans les deux sens', how: () => 'Mac éteint et débranché, brosse sèche non métallique. Pas d’air comprimé.', cost: 1, only: (m) => m.power === 'usbc' || m.power === 'ms3', when: (m, s) => off(s) || (s.see.bad || []).includes('charge') || ['clignote', 'trois'].includes(s.see.led), out: { ok: ['Ça charge', '=port'], non: ['Pareil', 'port-1.2'] } },
    alone: { say: (m) => (portable(m) && m.year >= 2018 ? 'L’allumer sans toucher au bouton' : 'Essayer un autre bouton, ou rebrancher sa nappe'), how: (m) => (portable(m) && m.year >= 2018 ? 'Ferme puis ouvre l’écran, ou branche le chargeur : il doit démarrer tout seul.' : ''), cost: (m) => (portable(m) && m.year >= 2018 ? 1 : 2.8), when: (m, s) => s.see.life === 'aucun', out: { ok: ['Il démarre', '=button'], non: ['Pareil', 'button!'] } },
    prise: { say: 'Regarder la prise ronde et la carte adaptateur', how: () => 'Broche tordue ou corrodée, connecteur qui ne tient plus : essaie une autre carte adaptateur avant la carte mère.', cost: 2.8, only: (m) => m.power === 'bloc', when: (m, s) => off(s) && s.done.psu === 'non', out: { ok: ['Elle était abîmée, il démarre avec une autre', '=inlet'], non: ['Pareil', 'inlet!'] } },
    bare: { say: 'Débrancher tout ce qui n’est pas indispensable', cost: 1, when: (m, s) => s.see.screen !== 'sombre', out: { ok: ['Ça marche', '=extra'], non: ['Pareil', 'extra!'] } },
    screen2: { say: 'Essayer un autre écran et un autre câble', cost: 1.5, only: (m) => m.form === 'boite', when: (m, s) => dark(s), out: { ok: ['Image normale', '=monitor'], non: ['Pareil', 'monitor!'] } },
    torch: { say: 'Éclairer l’écran de biais avec une lampe', how: () => 'Écran allumé, dans le noir, cherche le logo ou un pointeur.', cost: 1, only: (m) => m.form !== 'boite', when: (m, s) => s.see.screen === 'noir' && up(s), out: { image: ['Une image se devine', 'light+5 panel+1.5 *-4'], rien: ['Rien du tout', 'light-3'] } },
    ext: { say: 'Brancher un écran externe', how: () => 'Mac branché au secteur : il doit s’allumer tout seul.', cost: 1.5, only: (m) => m.form !== 'boite', when: (m, s) => dark(s) && up(s), out: { image: ['Image normale dessus', 'panel+3 light+2 loose+0.5 las+0.3 gpu-2 *-4'], pareil: ['Le même défaut dessus', 'gpu+3 soc+1.5 system+0.3 panel-4 light-4'], rien: ['Rien non plus', 'panel-3 light-3.5 rail+0.8 soc+0.7 firmware+0.6 gpu+0.8 usbc+0.4 ram+0.4'] } },
    smc: { say: 'Remettre à zéro le SMC', how: HOW.smc, cost: 1, only: (m) => m.family !== 'apple', when: (m, s) => off(s) || ['coupe', 'lent', 'trois'].includes(s.see.moves) || (s.see.bad || []).some((b) => ['charge', 'chaud'].includes(b)), out: { ok: ['Ça marche', '=smc'], non: ['Pareil', 'smc!'] } },
    nvram: { say: 'Remettre à zéro la NVRAM', how: () => 'Allume-le en tenant Option, Commande, P et R, une vingtaine de secondes.', cost: 1, only: (m) => m.family !== 'apple', when: (m, s) => up(s) && !off(s), out: { ok: ['Ça marche', '=nvram'], non: ['Pareil', 'nvram!'] } },
    netw: { say: 'Essayer un autre réseau', cost: 1, when: (m, s) => s.see.screen === 'globe', out: { ok: ['La récupération démarre', '=net'], non: ['Pareil', 'net!'] } },
    safe: { say: 'Démarrer en mode sans échec', how: HOW.safe, cost: 1, when: (m, s) => boots(s) || ['panic', 'boucle', 'lent'].includes(s.see.moves), out: { ok: ['Il démarre', 'system+2.5 extra+1 gpu+0.5 nand-1.5 disk-0.5 ram-0.7 soc-1 rail-1.5 firmware-3'], non: ['Pareil', 'system-0.5 nand+0.4 disk+0.4 ram+0.4'] } },
    rec: { say: 'Démarrer en récupération', how: HOW.rec, cost: 1, opens: ['ok', 'du'], when: (m, s) => up(s) && !['session', 'exclam', 'sombre', 'raye', 'cadenas', 'code', 'souris'].includes(s.see.screen), out: { ok: ['Elle s’ouvre', 'system+1.2 disk+0.8 nand+0.4 soc-1.5 ram-1 rail-2 firmware-3 gpu-0.7 charger! supply-3 usbc-2 panel! light!'], non: ['Elle ne s’ouvre pas', 'firmware+1 soc+0.7 ram+0.6 nand+0.6 gpu+0.6 rail+0.3 system-1'] } },
    du: { say: 'Regarder le disque dans Utilitaire de disque', cost: 1, when: (m, s) => s.done.rec === 'ok' || s.see.screen === 'session', out: { sain: ['Il est là, sans erreur', 'system+1 disk-1.5 nand-1.8'], erreurs: ['Il est là, avec des erreurs', 'system+1.2 disk+1 nand+0.6'], absent: ['Il n’apparaît pas', 'disk+4 nand+4 loose+1 system-4 *-2.5'] } },
    reinst: { say: 'Réinstaller macOS sans rien effacer', cost: 2, when: (m, s) => s.done.rec === 'ok' && s.done.du && s.done.du !== 'absent', out: { ok: ['Il démarre', '=system'], non: ['L’installation échoue', 'nand+2.2 disk+2.2 ram+1 system-3'] } },
    usbboot: { say: 'Démarrer sur un disque externe', how: () => 'Allume-le en tenant Option, puis choisis le disque.', cost: 1.5, only: (m) => m.family === 'intel', when: (m, s) => up(s) && s.see.screen !== 'session', out: { ok: ['Il démarre', 'disk+2.2 system+1.8 soc-3 ram-2 rail-3 gpu-2.5'], non: ['Pareil', 'disk-2 system-2.5 ram+0.8 soc+0.8 gpu+1 rail+0.4'] } },
    diag: {
      say: 'Lancer Apple Diagnostics', how: HOW.diag, cost: 1.2, when: (m, s) => up(s) && !['exclam', 'cadenas', 'code', 'raye', 'sombre'].includes(s.see.screen),
      out: {
        rien: ['ADP000 : rien trouvé', 'battery+2 ram+2 sensor+1.8 fan+1.6 kbd+1.5 trackpad+1.5 camera+1.5 wifi+1.8 nand+2.4 disk+2.2 gpu+2 soc+1.8 *+3'], ppt: ['PPT : batterie', 'battery+4.5'], ppp: ['PPP : chargeur', 'charger+3.5 port+2.4 usbc+1.5 inlet+2'], ppm: ['PPM : mémoire', 'ram+5'],
        vdh: ['VDH : stockage', 'disk+3.8 nand+3.8'], vfd: ['VFD : écran ou graphique', 'panel+2.6 gpu+2.8 soc+0.8'], ppf: ['PPF : ventilateur', 'fan+4.5 sensor+0.6'], ppr: ['PPR : processeur', 'soc+5'],
        pfm: ['PFM : contrôleur SMC', 'smc+2 sensor+1.6 rail+0.6'], pfr: ['PFR : micrologiciel', 'firmware+4.5'], ndd: ['NDD : USB', 'extra+1.5 io+3 usbc+1'], cnw: ['CNW ou NDL : Wi-Fi, Bluetooth', 'wifi+5'],
        ndk: ['NDK : clavier', 'kbd+5'], ndr: ['NDR : trackpad', 'trackpad+5'], ndc: ['NDC : caméra', 'camera+5'], las: ['LAS : angle de l’écran', 'las+5'], vff: ['VFF : son', 'speaker+2.5 audio+2 mic+1'],
        non: ['Ne se lance pas', 'soc+0.6 ram+0.6 firmware+0.6 rail+0.3 gpu+0.4'],
      },
    },
    dfu: { say: 'Le brancher à un autre Mac, en mode DFU', how: HOW.dfu, cost: 2, opens: ['vu', 'revive'], only: modern, when: (m, s) => ['noir', 'exclam', 'vide', 'pomme', 'globe', undefined].includes(s.see.screen), out: { vu: ['L’autre Mac le voit', 'charger-3 inlet-2 supply-2 rail-2 usbc-2.5 port-1.5 soc-1.2 button! firmware+1 nand+0.5 empty-2'], pas: ['Il n’est pas vu', 'host+1.8 usbc+1.2 rail+1.2 soc+0.8 io+0.5 port+0.5 firmware-1.5 nand-1.5'] } },
    revive: { say: 'Réanimer le micrologiciel', how: () => 'Dans le Finder de l’autre Mac : « Réanimer le Mac ». Rien n’est effacé.', cost: 2, only: modern, when: (m, s) => s.done.dfu === 'vu', out: { ok: ['Il redémarre bien', '=firmware'], non: ['Ça échoue, ou rien ne change', 'firmware-2 nand+1.5 soc+0.7 ram+0.6 rail+0.3 host+1 disk+1'] } },
    host: { say: 'Refaire avec un autre câble et un autre Mac', cost: 2, only: modern, when: (m, s) => s.done.dfu === 'pas' || s.done.revive === 'non', out: { ok: ['Cette fois, ça marche', '=host'], non: ['Pareil', 'host!'] } },
    restore: { say: 'Restaurer le Mac', how: () => 'Dans le Finder de l’autre Mac : « Restaurer le Mac ». À ne faire que si réanimer a échoué, et avec l’accord du propriétaire.', erases: true, cost: 3, only: modern, when: (m, s) => s.done.revive === 'non', out: { ok: ['Il redémarre bien', '=firmware'], debut: ['Ça échoue dès le début', 'host+1.5 usbc+1 soc+1.6 ram+1 nand+0.4 rail+0.5 firmware-2.5'], install: ['Ça échoue pendant l’installation du système', 'nand+3.5 disk+3.5 ram+1.2 rail+0.7 soc+0.5 host+0.3 firmware-3'] } },
    look: { say: 'L’ouvrir : nappes, traces de liquide, brûlures', how: (m) => (portable(m) ? 'Débranche d’abord la batterie de la carte.' : 'Débranche-le du secteur et attends une minute.'), cost: 2.6, when: (m, s) => s.see.screen !== 'cadenas' && s.see.screen !== 'code', out: { nappe: ['Une nappe était mal mise, ça remarche', '=loose'], trace: ['Traces de liquide ou de brûlure', 'rail+1.6 usbc+0.7 light+0.4 port+0.4 kbd+0.2 loose-1 *-1.3'], rien: ['Rien d’anormal', 'loose-3 sensor-0.5 rail-0.3'] } },
    sens: { say: 'Vérifier les capteurs et les ventilateurs', cost: 2.8, when: (m, s) => ['trois', 'lent', 'panic', 'coupe'].includes(s.see.moves) || (s.see.bad || []).includes('chaud'), out: { capteur: ['Un capteur était débranché, ça remarche', '=sensor'], ventil: ['Un ventilateur était bloqué, ça remarche', '=fan'], rien: ['Tout est bien branché', 'sensor-2 fan-3 loose-1'] } },
    audio: { say: (m) => (m.neo ? 'Débrancher le haut-parleur gauche, puis démarrer' : 'Débrancher la carte audio, puis démarrer'), cost: 3, only: CAUSES.audio.only, when: (m, s) => off(s) || s.see.screen === 'exclam' || s.see.moves === 'boucle', out: { ok: ['Il démarre', '=audio'], non: ['Pareil', 'audio!'] } },
    las: { say: 'Débrancher le capteur d’angle d’écran', cost: 3, only: CAUSES.las.only, when: (m, s) => off(s) || (s.see.bad || []).some((b) => ['veille', 'clavier', 'trackpad'].includes(b)), out: { ok: ['Le défaut disparaît', '=las'], non: ['Pareil', 'las!'] } },
    batt: { say: 'Débrancher la batterie, puis démarrer sur secteur', cost: 3, only: portable, when: (m, s) => off(s) || ['coupe', 'boucle', 'lent'].includes(s.see.moves) || s.see.screen === 'exclam', out: { ok: ['Il démarre', '=battery'], non: ['Pareil', 'battery-3.5 rail+0.4 usbc+0.3'] } },
    psu: { say: (m) => (m.power === 'bloc' ? 'Essayer un autre bloc d’alimentation' : 'Essayer une autre alimentation interne'), cost: (m) => (m.power === 'bloc' ? 1.5 : 3), only: CAUSES.supply.only, when: (m, s) => off(s) || ['coupe', 'boucle'].includes(s.see.moves), out: { ok: ['Il démarre', '=supply'], non: ['Pareil', 'supply!'] } },
    sticks: { say: 'Essayer une barrette de mémoire à la fois', cost: 2.5, only: (m) => m.sticks, when: (m, s) => s.see.screen !== 'session' || ['panic', 'boucle', 'coupe'].includes(s.see.moves), out: { ok: ['Ça marche avec une seule', '=ram'], non: ['Pareil', 'ram!'] } },
    ssd: { say: 'Essayer un autre SSD', cost: 3, only: (m) => m.store === 'module' && m.family !== 'apple', when: (m, s) => ['dossier', 'pomme', 'barre', 'globe', 'croix', 'vide'].includes(s.see.screen) || s.done.du === 'absent', out: { ok: ['Il démarre', '=disk'], non: ['Pareil', 'disk!'] } },
  };
  const sayOf = (key, m) => { const { say } = TRIES[key]; return typeof say === 'function' ? say(m) : say; };
  const costOf = (key, m) => { const { cost } = TRIES[key]; return typeof cost === 'function' ? cost(m) : cost; };

  // ------------------------------------------------------------ le calcul

  const OUT = -9;
  const read = new Map();
  function weights(text) {
    if (read.has(text)) return read.get(text);
    const out = {};
    for (const word of text.split(/\s+/)) {
      const m = /^(\*|[a-z0-9]+?)(!|[+-]?\d+(?:\.\d+)?)$/.exec(word);
      if (word[0] === '=') { out['*'] = OUT; out[word.slice(1)] = 3; } else if (m) out[m[1]] = m[2] === '!' ? OUT : +m[2];
      else throw new Error('règle illisible : ' + word);
    }
    read.set(text, out);
    return out;
  }
  const effect = (text, cause) => { const w = weights(text); return cause in w ? w[cause] : w['*'] || 0; };

  const causesOf = (m) => Object.keys(CAUSES).filter((k) => !CAUSES[k].only || CAUSES[k].only(m));
  const asksOf = (m) => Object.keys(ASKS).filter((k) => !ASKS[k].only || typeof ASKS[k].only !== 'function' || ASKS[k].only(m));
  const optionsOf = (m, ask) => Object.entries(ASKS[ask].one || ASKS[ask].many).filter(([k]) => (ask !== 'bad' || !ASKS.bad.only[k] || ASKS.bad.only[k](m)) && (ask !== 'mains' || portable(m) || !ASKS.mains.hide[k]));

  // Une réponse d'essai : la chance de la voir si cette cause est la bonne.
  function chances(key, cause) {
    const outs = Object.entries(TRIES[key].out).map(([k, [, text]]) => [k, Math.exp(effect(text, cause))]);
    const sum = outs.reduce((n, x) => n + x[1], 0);
    return Object.fromEntries(outs.map(([k, v]) => [k, v / sum]));
  }

  // Tout ce qui a été observé ou essayé, avec son poids sur chaque cause.
  function facts(m, s) {
    const out = [];
    for (const ask of asksOf(m)) {
      const list = ASKS[ask].one ? [s.see[ask]] : s.see[ask] || [];
      for (const k of list) {
        const rule = k && (ASKS[ask].one || ASKS[ask].many)[k];
        if (rule) out.push({ text: rule[0], of: (c) => effect(rule[1], c) });
      }
    }
    for (const [key, k] of Object.entries(s.done)) {
      const it = TRIES[key];
      if (!it || !it.out[k] || (it.only && !it.only(m))) continue;
      out.push({ text: `${sayOf(key, m)} : ${it.out[k][0].charAt(0).toLowerCase()}${it.out[k][0].slice(1)}`, of: (c) => Math.max(OUT, Math.log(chances(key, c)[k])), try: key, solved: it.out[k][1][0] === '=' ? it.out[k][1].slice(1) : null });
    }
    return out;
  }

  const spread = (p) => -p.reduce((n, x) => n + (x > 0 ? x * Math.log2(x) : 0), 0);
  const share = (scores) => {
    const top = Math.max(...scores);
    const e = scores.map((x) => Math.exp(x - top));
    const sum = e.reduce((a, b) => a + b, 0);
    return e.map((x) => x / sum);
  };
  const LEVELS = [[0.55, 'Très probable'], [0.25, 'Probable'], [0.07, 'Possible'], [0.015, 'Peu probable'], [0, 'Écartée']];

  /* Où en est l'enquête. s : { see: observations, done: essais }. cases : les pannes déjà résolues
   * par l'utilisateur. Rend les causes classées, avec leurs raisons, et l'essai le plus utile. */
  function examine(m, s, cases) {
    const seen = facts(m, s);
    const keys = causesOf(m);
    const like = alike(m, s, cases || []);
    const learnt = (c) => Math.min(2.4, like.filter((x) => x.cause === c).length * 1.2);
    const known = knownOf(m).filter((k) => k.when(s));
    const score = keys.map((c) => CAUSES[c].base + learnt(c) + (known.some((k) => k.cause === c) ? 1 : 0) + seen.reduce((n, f) => n + f.of(c), 0));
    const p = share(score);
    // Une raison compte par comparaison : ce que le signe dit de cette cause, face à la cause médiane.
    for (const f of seen) f.mid = keys.map((c) => f.of(c)).sort((a, b) => a - b)[keys.length >> 1];
    const sways = (f, key) => f.of(key) - f.mid;
    const causes = keys.map((key, i) => ({
      key, p: p[i], level: LEVELS.find((l) => p[i] >= l[0])[1],
      pro: seen.filter((f) => sways(f, key) >= 0.6).sort((a, b) => sways(b, key) - sways(a, key)).map((f) => f.text),
      con: seen.filter((f) => sways(f, key) <= -0.9 || f.of(key) === OUT).sort((a, b) => sways(a, key) - sways(b, key)).map((f) => f.text),
      cases: like.filter((x) => x.cause === key),
      known: known.filter((k) => k.cause === key),
    })).sort((a, b) => b.p - a.p);
    // L'essai qui sépare le mieux les causes restantes, à l'effort près.
    const left = Object.keys(TRIES).filter((k) => !(k in s.done) && (!TRIES[k].only || TRIES[k].only(m)) && TRIES[k].when(m, s));
    // Ce qu'un essai apprend, en moyenne, sur les probabilités données.
    const gainOf = (key, q) => {
      let gain = spread(q);
      for (const o of Object.keys(TRIES[key].out)) {
        const joint = q.map((x, i) => x * chances(key, keys[i])[o]);
        const sum = joint.reduce((a, b) => a + b, 0);
        if (sum > 1e-9) gain -= sum * spread(joint.map((x) => x / sum));
      }
      return Math.max(0, gain);
    };
    const tries = left.map((key) => {
      const gain = gainOf(key, p);
      let worth = gain / costOf(key, m);
      const [door, then] = TRIES[key].opens || [];
      if (then && !(then in s.done)) {
        const joint = p.map((x, i) => x * chances(key, keys[i])[door]);
        const sum = joint.reduce((a, b) => a + b, 0);
        const after = gainOf(then, joint.map((x) => x / sum)) * sum;
        worth = Math.max(worth, (gain + after) / (costOf(key, m) + costOf(then, m) * sum));
      }
      return { key, gain, worth };
    }).sort((a, b) => b.worth - a.worth);
    const ready = seen.length > 0;
    const lead = causes[0];
    const cure = (CAUSES[lead.key].cure || []).map((k) => tries.find((t) => t.key === k)).find(Boolean);
    const own = tries.find((t) => Object.values(TRIES[t.key].out).some((o) => o[1] === '=' + lead.key));
    let next = tries.find((t) => t.gain > 0.03) || null;
    if (lead.p > 0.55) next = cure || (own && own.gain > 0.03 ? own : next);
    const solved = seen.map((f) => f.solved).filter(Boolean).pop() || null;
    // La main passe à la carte quand plus rien d'extérieur n'apprend grand-chose.
    const board = causes.filter((c) => CAUSES[c.key].kind === 'carte').reduce((n, c) => n + c.p, 0);
    // Une pièce ou la carte ne s'accuse pas sur sa seule apparence : il faut au moins un ou deux essais.
    const tried = Object.keys(s.done).length >= { simple: 0, logiciel: 1, piece: 1, carte: 2 }[CAUSES[lead.key].kind];
    const settled = !next || (tried && !cure && next !== own && ((lead.p > 0.75 && next.gain < 0.35) || (board > 0.8 && next.gain < 0.25)));
    const end = solved ? 'solved' : ready && settled ? 'clear' : null;
    return { ready, causes, tries, next: end ? null : next, solved, end, known: knownOf(m), wet: (s.see.past || []).includes('liquide') };
  }

  // -------------------------------------------- ce que l'atelier a appris

  const marks = (s) => new Set([...Object.entries(s.see).filter(([k]) => k !== 'plugs').flatMap(([k, v]) => [].concat(v || []).map((x) => k + ':' + x)), ...Object.entries(s.done).map(([k, v]) => k + '=' + v)]);
  // Un cas ressemble quand il vient d'une machine proche et partage la moitié de ses signes.
  function alike(m, s, cases) {
    const mine = marks(s);
    if (mine.size < 2) return [];
    return cases.filter((c) => {
      const other = find(c.machine);
      if (!other || !CAUSES[c.cause] || other.family !== m.family || other.form !== m.form) return false;
      const theirs = marks(c);
      const both = [...mine].filter((x) => theirs.has(x)).length;
      return both >= 2 && both / Math.min(mine.size, theirs.size) >= 0.5;
    });
  }
  // Un cas relu d'un fichier : seulement ce qui est attendu.
  function readCase(from) {
    if (!from || typeof from !== 'object' || !find(from.machine) || !Object.prototype.hasOwnProperty.call(CAUSES, from.cause)) return null;
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const see = {};
    const done = {};
    for (const [ask, rule] of Object.entries(ASKS)) {
      const v = from.see && from.see[ask];
      if (rule.one && typeof v === 'string' && has(rule.one, v)) see[ask] = v;
      if (rule.many && Array.isArray(v)) see[ask] = v.filter((x) => typeof x === 'string' && has(rule.many, x));
    }
    // Dans l'ordre où les essais ont été faits.
    for (const [key, v] of Object.entries(from.done || {})) if (has(TRIES, key) && typeof v === 'string' && has(TRIES[key].out, v)) done[key] = v;
    return { machine: from.machine, cause: from.cause, see, done, note: typeof from.note === 'string' ? from.note.slice(0, 1000) : '', date: typeof from.date === 'string' ? from.date.slice(0, 10) : '' };
  }

  // Les signes habituels d'une cause : ce qu'on verrait si c'était elle.
  function signs(m, key) {
    const out = [];
    for (const ask of asksOf(m)) for (const [, rule] of optionsOf(m, ask)) { const w = effect(rule[1], key); if (w >= 1.4) out.push([w, rule[0]]); }
    return out.sort((a, b) => b[0] - a[0]).slice(0, 5).map((x) => x[1]);
  }

  return { MACHINES, LIST, FAMILY, CAUSES, KINDS, ASKS, TRIES, KNOWN, find, fromTitle, nameOf, placeOf, sayOf, dfuPort, chargerOf, factsOf, asksOf, optionsOf, causesOf, examine, alike, readCase, signs, weights, chances, portable };
})();
