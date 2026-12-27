/* Le diagnostic : une panne choisie ou décrite donne des circuits à vérifier, dans l'ordre, et
 * chaque circuit donne des mesures. Une mesure en écart fixe la suite. Aucun accès à l'interface.
 * Les circuits se trouvent par le nom des lignes : cela marche sur toute carte bien nommée. */
const SondeDoctor = (() => {
  const CIRCUITS = {
    input: { name: 'Arrivée du courant' },
    standby: { name: 'Alimentations de veille' },
    main: { name: 'Alimentations principales' },
    core: { name: 'Alimentations du processeur', net: /CPU|SOC|GPU|SRAM|VCORE|VDDCR/i },
    ram: { name: 'Mémoire vive', net: /DRAM|DDR|VDDQ|VDD2|(^|_)MEM(_|\d)|VTT/i },
    storage: { name: 'Stockage', net: /NAND|SSD|EMMC|UFS|NVME|SATA|(^|_)ANS\d/i },
    rom: { name: 'Mémoire de démarrage', net: /(^|_)(SPI|SPIROM|ROM|BIOS|BOOTROM|SPINOR)(_|\d|$)/i },
    usb: { name: 'USB', net: /USB|^(PP_?)?VBUS|(^|_)(UPC|TBT|ATC|HPM|CC[12])(\d|_|$)/i },
    charge: { name: 'Batterie et charge', net: /CHG|CHARG|BATT|(^|_)VBAT/i },
    display: { name: 'Écran', net: /EDP|(^|_)LCD|DISP|PANEL|LVDS|(^|_)DSI|HDMI/i },
    light: { name: 'Rétroéclairage', net: /BKLT|BKL|BACKLIGHT|LED_RET|BLC/i },
    audio: { name: 'Son', net: /(^|_)AUD|SPK|CODEC|HEADPHONE|(^|_)HP_|DMIC/i },
    wifi: { name: 'Wi-Fi et Bluetooth', net: /WLAN|WIFI|(^|_)BT_|RF_ANT/i },
    lan: { name: 'Réseau par câble', net: /ENET|(^|_)LAN(_|\d)|(^|_)MDI/i },
    fan: { name: 'Ventilateur', net: /FAN/i },
    sensor: { name: 'Capteurs', net: /THMSNS|TEMP|THERM|NTC|TDIODE|SMC_SNS/i },
    camera: { name: 'Caméra', net: /CAM(ERA)?(\d|_|$)|(^|_)CSI/i },
    // tap : une pièce au bout d'une nappe. Sans prise reconnue sur la carte, il n'y a rien à montrer.
    mic: { name: 'Micro', net: /(^|_)D?MIC(_|\d|$)/i, tap: true },
    kbd: { name: 'Clavier', net: /KBD|KEYB|(^|_)IPD(_|$)/i, tap: true },
    tpad: { name: 'Trackpad', net: /TPAD|TRACKPAD|TOUCHPAD|(^|_)IPD(_|$)/i, tap: true },
    touchid: { name: 'Touch ID', net: /TOUCH_?ID|MESA/i, tap: true },
    lid: { name: 'Capteur d’ouverture', net: /(^|_)LID(_|$)|(^|_)LAS(_|\d|$)|HALL/i, tap: true },
    button: { name: 'Bouton d’allumage', net: /ON_?OFF(_|$)|PWR_?BTN|POWER_?BUTTON|ON_?KEY/i, tap: true },
    plugs: { name: 'Toutes les prises' },
  };
  // Leurs lignes passent par trop de prises pour en désigner une.
  const NOPLUG = ['standby', 'main', 'core', 'rom', 'plugs'];

  /* say : ce que l'utilisateur lit. words : ce qui le reconnaît dans une description, sans accents.
   * look : circuits dans l'ordre, avec la raison. stop : étape de la mise en route où ça s'arrête. */
  const SYMPTOMS = {
    restore: {
      say: 'La restauration plante à l’installation du système', words: /restaur|dfu|reviv|reactiv|exclamation|configurator|installe? (l.?|le |du )?(os|systeme|macos)|40(13|14|05|41|42)/g, stop: 'copy', chain: 'restore',
      when: 'pendant la restauration, avant qu’elle s’arrête',
      look: [
        ['storage', 'C’est l’étape où le système s’écrit dans la mémoire de stockage. Premier suspect.'],
        ['ram', 'Les données passent par la mémoire vive avant d’être écrites.'],
        ['main', 'Une alimentation qui s’effondre quand la carte travaille arrête aussi la copie.'],
        ['rom', 'Le micrologiciel y est écrit pendant la restauration.'],
      ],
      end: 'Toutes les alimentations vérifiées sont bonnes. Reste ce que le multimètre ne voit pas : la mémoire de stockage elle-même ou ses soudures. Le journal de restauration peut le confirmer.',
      known: 'Un cas publié ressemble au tien : MacBook Pro 14 M1 Pro, erreur 4041. Une alimentation de la NAND était en court-circuit, et la carte est repartie après le remplacement de toutes les NAND. Un seul cas, sur un autre modèle : c’est une piste, pas une preuve.',
    },
    dead: {
      say: 'Aucun signe de vie', words: /signe de vie|mort|s.?allume (pas|plus)|demarre (pas|plus)|rien ne se passe|ne reagit/g, stop: 'input', chain: 'boot',
      look: [['input', 'Sans courant à l’entrée, rien ne peut démarrer.'], ['standby', 'Ces lignes doivent être là dès que la carte est branchée.'], ['main', 'Elles arrivent au démarrage.'], ['core', 'Le processeur ne part pas sans elles.']],
      end: 'Les alimentations vérifiées sont bonnes. Cherche du côté du bouton de démarrage, des signaux de mise en route et de la mémoire de démarrage.',
    },
    loop: {
      say: 'Redémarre en boucle ou s’éteint tout seul', words: /boucle|redemarr|s.?eteint|coupe|kernel|panic/g, stop: 'main', chain: 'boot',
      look: [['main', 'Une alimentation instable provoque des redémarrages.'], ['core', 'Le processeur coupe tout si l’une manque.'], ['ram', 'Une erreur de mémoire redémarre la machine.'], ['sensor', 'Un capteur absent peut faire redémarrer un Mac au bout de quelques minutes.'], ['storage', 'Un stockage qui décroche provoque aussi des redémarrages.']],
      end: 'Les alimentations vérifiées sont bonnes. Un journal de plantage dirait quelle puce ne répond plus.',
    },
    nodfu: {
      say: 'N’est pas reconnu en USB ou en DFU', words: /(pas|plus) (reconnu|detecte)|n.?entre (pas|plus)|sans dfu/g, stop: 'usb', chain: 'boot',
      look: [['input', 'Vérifie d’abord que la carte est alimentée.'], ['standby', 'Les puces USB vivent sur ces lignes.'], ['usb', 'Le port et ses puces de contrôle.'], ['rom', 'Le processeur lit ici ses premières instructions.']],
      end: 'Les alimentations vérifiées sont bonnes. Reste le port lui-même, son câble et la puce qui le contrôle.',
    },
    display: {
      say: 'S’allume, mais pas d’image', words: /(pas|sans|plus) (d.?)?(image|affichage)|ecran noir|n.?affiche/g, stop: 'display', chain: 'boot',
      look: [['display', 'L’écran et sa liaison.'], ['light', 'Une image sans lumière ressemble à un écran noir.'], ['main', 'L’image dépend de ces lignes.']],
      end: 'Les alimentations vérifiées sont bonnes. Essaie un autre écran et une autre nappe avant de toucher aux puces.',
    },
    light: {
      say: 'Image très sombre, sans rétroéclairage', words: /retro|sombre|lumiere|backlight/g, stop: 'display', chain: 'boot',
      look: [['light', 'Le circuit qui fabrique la lumière.'], ['display', 'Il attend parfois un signal de l’écran.']],
      end: 'Le circuit de lumière semble alimenté. Vérifie la nappe et les diodes de l’écran.',
    },
    charge: {
      say: 'Ne charge pas', need: 'charge', words: /charge (pas|plus)|chargeur|batterie/g, stop: 'input', chain: 'boot',
      look: [['input', 'Le courant doit entrer avant de charger.'], ['usb', 'La puce du port négocie la tension.'], ['charge', 'Le circuit de charge et la batterie.']],
      end: 'Les alimentations vérifiées sont bonnes. Essaie une autre batterie.',
    },
    usb: { say: 'Un port USB ne marche pas', words: /port|usb/g, stop: 'usb', chain: 'boot', look: [['usb', 'Le port, sa protection et sa puce.']], end: 'Le circuit est alimenté. Regarde le connecteur de près, puis les lignes de données.' },
    storage: { say: 'Le stockage n’est pas vu', words: /disque|ssd|stockage|nand|dossier/g, stop: 'storage', chain: 'boot', look: [['storage', 'La mémoire de stockage et ses alimentations.'], ['main', 'Elles viennent de ces lignes.']], end: 'Le stockage est bien alimenté : la puce elle-même ou ses soudures sont suspectes.' },
    fan: { say: 'Ventilateur à fond ou surchauffe', words: /ventil|chauff|chaud/g, stop: 'main', chain: 'boot', look: [['sensor', 'Un capteur muet met les ventilateurs à fond.'], ['fan', 'Le ventilateur et sa commande.'], ['main', 'Une ligne en court-circuit partiel chauffe.']], end: 'Rien d’anormal sur ces lignes. Cherche ce qui chauffe avec une caméra thermique.' },
    wifi: { say: 'Plus de Wi-Fi ou de Bluetooth', words: /wi.?fi|bluetooth/g, stop: 'main', chain: 'boot', look: [['wifi', 'Le module et ses alimentations.']], end: 'Le module est alimenté. Vérifie les antennes et leurs prises, puis le module.' },
    lan: { say: 'Plus de réseau par câble', words: /ethernet|reseau|cable rj/g, stop: 'main', chain: 'boot', look: [['lan', 'La puce réseau et ses alimentations.']], end: 'La puce réseau est alimentée. Vérifie la prise et le câble.' },
    audio: { say: 'Plus de son', words: /(^| )son( |$)|haut.?parleur|audio|micro/g, stop: 'main', chain: 'boot', look: [['audio', 'L’amplificateur et ses alimentations.'], ['mic', 'Le micro arrive par sa propre nappe.']], end: 'Le circuit du son est alimenté. Mesure les haut-parleurs : quelques ohms chacun.' },
    camera: { say: 'Plus de caméra', words: /camera|webcam/g, stop: 'main', chain: 'boot', look: [['camera', 'La caméra et ses alimentations.']], end: 'La caméra est alimentée. Vérifie sa nappe, puis essaie un autre module.' },
    keys: { say: 'Clavier, trackpad ou Touch ID muet', words: /clavier|trackpad|touches|pave tactile|touch.?id|empreinte/g, stop: 'main', chain: 'boot', look: [['kbd', 'Le clavier arrive par cette nappe.'], ['tpad', 'Le trackpad arrive par cette nappe.'], ['touchid', 'Le bouton Touch ID arrive par cette nappe.']], end: 'La prise et ses lignes sont bonnes. Essaie un autre clavier, un autre trackpad ou une autre nappe.' },
    button: { say: 'Le bouton d’allumage ne fait rien', words: /bouton/g, stop: 'standby', chain: 'boot', look: [['button', 'Carte branchée, cette ligne est le plus souvent haute au repos et tombe à 0 V quand tu appuies.']], end: 'La prise et la ligne du bouton sont bonnes. Essaie un autre bouton.' },
    lid: { say: 'Se met en veille tout seul, capot ouvert', words: /veille|capot|capteur d.?(angle|ouverture)|aimant/g, stop: 'main', chain: 'boot', look: [['lid', 'Ce capteur dit à la machine si l’écran est ouvert.']], end: 'La prise et la ligne du capteur sont bonnes. Essaie un autre capteur.' },
    plugs: { say: 'Une nappe mal remise', words: /nappe|rebranch|remont/g, stop: 'main', chain: 'boot', look: [['plugs', 'Une seule nappe mal mise suffit à bloquer la machine.']], end: 'Toutes les prises sont bonnes : la panne est ailleurs.' },
    short: { say: 'Un court-circuit à localiser', words: /court.?circuit|jus|fumee|brul/g, stop: 'input', chain: 'boot', only: 'o', look: [['input', 'Un court-circuit à l’entrée bloque tout.'], ['standby', 'Puis les lignes toujours présentes.'], ['main', 'Puis celles du démarrage.'], ['storage', 'Puis les circuits un par un.'], ['ram', ''], ['usb', ''], ['display', ''], ['audio', '']], end: 'Aucun court-circuit sur les lignes vérifiées.' },
  };

  // Les étapes d'une mise en route, et d'une restauration. Chacune dépend de circuits de la carte.
  const CHAINS = {
    boot: [
      ['input', 'Le courant entre dans la carte', ['input']],
      ['standby', 'Les alimentations de veille arrivent', ['standby']],
      ['main', 'Les alimentations principales démarrent', ['main']],
      ['core', 'Le processeur est alimenté', ['core']],
      ['rom', 'Il lit la mémoire de démarrage', ['rom']],
      ['ram', 'La mémoire vive répond', ['ram']],
      ['usb', 'Les ports USB s’activent', ['usb']],
      ['storage', 'Le système se charge depuis le stockage', ['storage']],
      ['display', 'L’image s’affiche', ['display', 'light']],
    ],
    restore: [
      ['input', 'La carte est alimentée', ['input', 'standby']],
      ['usb', 'L’autre ordinateur la voit en DFU', ['usb']],
      ['load', 'Le programme de restauration est envoyé en mémoire vive', ['ram', 'core']],
      ['wait', 'La carte attend sa mémoire de stockage', ['storage']],
      ['format', 'Le stockage est effacé et partagé', ['storage']],
      ['copy', 'Le système est copié sur le stockage', ['storage', 'ram']],
      ['check', 'La copie est relue et vérifiée', ['storage', 'ram']],
      ['firmware', 'Les micrologiciels sont écrits', ['rom', 'storage']],
      ['end', 'La carte redémarre', ['main']],
    ],
  };

  const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, '\'').toLowerCase();

  // Les pannes que la description évoque, de la plus probable à la moins.
  function understand(text) {
    const t = plain(text);
    return Object.entries(SYMPTOMS).map(([key, s]) => [key, new Set(t.match(s.words) || []).size]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }

  // ------------------------------------------------------------- circuits

  const isU = (p) => SondeBoard.family(p) === 'u' && !p.absent;
  // KiCad met le nom de la feuille devant celui de la ligne : /WiFi et HDMI/TX0. Seule la fin compte.
  const nameOf = (n) => (n.name[0] === '/' ? n.name.slice(n.name.lastIndexOf('/') + 1) : n.name);

  // Ce que porte chaque prise : { circuit: nombre de lignes }, d'après leurs noms.
  function plugs(bench) {
    if (bench.plugs) return bench.plugs;
    bench.plugs = bench.board.parts.filter((p) => SondeBoard.family(p) === 'j' && !p.absent && p.pins.length > 1).map((part) => {
      const nets = [...new Set(part.pins.map((p) => p.net).filter((n) => !'gndnc'.includes(n.kind)))];
      const hits = {};
      for (const [key, c] of Object.entries(CIRCUITS)) if (c.net) hits[key] = nets.filter((n) => c.net.test(nameOf(n))).length;
      return { part, nets, hits };
    }).filter((x) => x.nets.length);
    return bench.plugs;
  }
  const share = (x, key) => x.hits[key] / x.nets.length;
  const carries = (x, key) => x.hits[key] > 0 && (share(x, key) >= 0.3 || x.hits[key] >= 3 || !!CIRCUITS[key].tap);
  // À quoi sert une prise, en clair. Vide quand ses lignes ne le disent pas.
  function serves(bench, part) {
    if (bench.input && bench.input.plug === part) return CIRCUITS.input.name;
    const x = plugs(bench).find((y) => y.part === part);
    if (!x) return '';
    const keys = Object.keys(x.hits).filter((k) => !NOPLUG.includes(k) && carries(x, k) && (!CIRCUITS[k].tap || share(x, k) >= 0.3)).sort((a, b) => x.hits[b] - x.hits[a]);
    return keys.slice(0, 2).map((k) => CIRCUITS[k].name).join(', ');
  }
  function circuit(bench, key) {
    if (!bench.found) bench.found = new Map();
    if (bench.found.has(key)) return bench.found.get(key);
    const { name, net: re, tap } = CIRCUITS[key];
    const { board, levels, root, ground } = bench;
    const L = (n) => levels.get(root(n)) || {};
    const chips = [];
    let nets = [];
    const power = board.nets.filter((n) => n.kind === 'pwr' && root(n) !== ground);
    if (key === 'input') {
      const at = bench.input;
      if (at) {
        nets.push(at.net);
        if (at.plug) chips.push(at.plug);
        // Tout ce qui porte la même tension que l'entrée, à travers un fusible ou un interrupteur.
        const v = L(at.net).v;
        nets.push(...power.filter((n) => v && L(n).v && Math.abs(L(n).v - v) < v * 0.05 && L(n).v > 4 && !Object.values(CIRCUITS).some((c) => c.net && c.net.test(n.name))));
      }
    } else if (key === 'standby') nets = power.filter((n) => L(n).when === 'plug' && !(L(n).v > 8) && !same(bench, n, 'input'));
    else if (key === 'main') {
      const known = power.filter((n) => L(n).v && n.rule !== 'core' && !Object.values(CIRCUITS).some((c) => c.net && c.net.test(n.name)) && L(n).v <= 8 && L(n).when !== 'plug' && !/BST|BOOST|VLDO/i.test(n.name));
      nets = known.filter((n) => L(n).when === 'on');
      if (nets.length < 3) nets = known;
    } else if (re) {
      const seen = [];
      for (const part of board.parts) {
        if (part.absent || part.pins.length < 4 || !'uj'.includes(SondeBoard.family(part))) continue;
        const own = part.pins.filter((p) => !'gndnc'.includes(p.net.kind));
        const hits = own.filter((p) => re.test(nameOf(p.net))).length;
        if (hits >= Math.max(2, own.length * 0.3)) seen.push([part, hits * (isU(part) ? 2 : 1)]);
      }
      chips.push(...seen.sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0]));
      if (key === 'core') {
        nets = power.filter((n) => n.rule === 'core' || re.test(nameOf(n)));
        chips.length = 0;
        const big = board.parts.filter(isU).sort((a, b) => b.pins.length - a.pins.length)[0];
        if (big) chips.push(big);
      } else {
        nets = power.filter((n) => re.test(nameOf(n)));
        for (const c of chips) if (isU(c)) nets.push(...c.pins.map((p) => p.net).filter((n) => n.kind === 'pwr' && root(n) !== ground));
      }
    }
    // Une seule mesure par groupe de lignes réunies : la plus fournie porte le nom, c'est la
    // plus facile à trouver sur la carte.
    const rails = new Map();
    const biggest = (r) => bench.groups.get(r).filter((n) => n.kind === 'pwr' && (n.pins.length >= 12 || !/SNS|SENSE/i.test(n.name))).sort((a, b) => b.pins.length - a.pins.length)[0];
    for (const n of nets) {
      const r = root(n);
      if (/DISCH|_SNS$|SENSE/i.test(n.name)) continue;
      const now = rails.get(r);
      const own = !!re && re.test(nameOf(n));
      if (now) now.own = now.own || own; else rails.set(r, { net: biggest(r) || n, own });
    }
    const size = (x) => x.net.pins.length;
    let all = [...rails.values()].sort((a, b) => b.own - a.own || size(b) - size(a));
    // Les principales se suivent de la plus haute tension à la plus basse, comme au démarrage.
    if (key === 'main') all = all.filter((x) => size(x) >= 12).concat(all.filter((x) => size(x) < 12)).slice(0, 12).sort((a, b) => L(b.net).v - L(a.net).v || size(b) - size(a));
    const list = all.map((x) => x.net);
    const made = { key, name, chips, rails: list.slice(0, key === 'input' ? 3 : 6), more: Math.max(0, list.length - 6) };
    if (key === 'input' && bench.input) made.rails.sort((a, b) => (b === bench.input.net) - (a === bench.input.net));
    // Les prises à regarder, celle qui sert le plus à ce circuit d'abord.
    made.plugs = key === 'plugs' ? plugs(bench).map((x) => x.part)
      : key === 'input' ? [bench.input && bench.input.plug].filter(Boolean)
        : NOPLUG.includes(key) ? [] : plugs(bench).filter((x) => carries(x, key)).sort((a, b) => share(b, key) - share(a, key)).slice(0, 4).map((x) => x.part);
    // Ses fils, quand la pièce au bout de la nappe n'a pas d'alimentation à son nom.
    made.taps = tap ? [...new Set(made.plugs.flatMap((p) => p.pins.map((q) => q.net)))].filter((n) => n.kind === 'sig' && re.test(nameOf(n)) && !/^TP_|^NC_/i.test(nameOf(n))).slice(0, 4) : [];
    if (tap && !made.plugs.length) Object.assign(made, { chips: [], rails: [], more: 0 });
    // Mémoire vive posée dans le boîtier du processeur (puces Apple) : c'est lui qui reçoit ses lignes.
    if (key === 'ram' && !chips.length) {
      const eats = (p) => p.pins.filter((q) => made.rails.some((n) => root(n) === root(q.net))).length;
      const top = board.parts.filter((p) => isU(p) && p.pins.length > 200).map((p) => [p, eats(p)]).sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] >= 8) { chips.push(top[0]); made.inside = true; }
    }
    bench.found.set(key, made);
    return made;
  }
  const same = (bench, n, key) => circuit(bench, key).rails.some((r) => bench.root(r) === bench.root(n));
  const exists = (bench, key) => { const c = circuit(bench, key); return key === 'charge' ? c.rails.length > 0 && c.chips.length > 0 : c.rails.length + c.plugs.length + c.taps.length > 0; };

  // Les pannes qui ont un sens sur cette carte.
  const possible = (bench) => Object.keys(SYMPTOMS).filter((k) => (!SYMPTOMS[k].need || exists(bench, SYMPTOMS[k].need)) && SYMPTOMS[k].look.some(([c]) => !['input', 'standby', 'main'].includes(c) || k === 'dead' || k === 'short' || k === 'loop' ? exists(bench, c) : false));

  // -------------------------------------------------------------- mesures

  const stepOf = (bench, mode, net, extra) => {
    const L = bench.levels.get(bench.root(net)) || {};
    const power = mode === 'v' ? (L.when === 'plug' ? 'plug' : 'on') : 'off';
    return { id: [mode, net.name, power].join('|'), mode, net, power, ...extra };
  };
  const readOf = (bench, step, done) => {
    const text = done[step.id];
    if (text === undefined) return { state: 'todo' };
    if (text === 'skip') return { state: 'skip', text: 'Passée' };
    if (step.mode === 'look') return text === 'bad' ? { state: 'bad', reads: 'plug', text: 'Défaut trouvé' } : { state: 'ok', text: 'Rien d’anormal' };
    const want = SondeBench.expect(bench, { mode: step.mode, red: step.net, black: groundOf(bench), power: step.power });
    const m = SondeBoard.readValue(text, step.mode);
    const v = SondeBench.verdict(step.mode, m, want, step.net.rule);
    // Une ligne « peut-être éteinte » compte comme absente quand c'est elle qu'on cherche.
    return { ...v, state: v.state || 'none', m };
  };
  const groundOf = (bench) => bench.ground;

  // Ce qui tire une ligne à la masse quand elle est en court-circuit.
  function suspects(bench, net) {
    const nets = bench.groups.get(bench.root(net)) || [net];
    const parts = [...new Set(nets.flatMap((n) => n.pins).map((p) => p.part).filter((p) => p && !p.absent))];
    const made = new Set(SondeBench.sources(bench, net).map((s) => s.part));
    const caps = parts.filter((p) => SondeBoard.family(p) === 'c');
    const chips = parts.filter((p) => isU(p) && !made.has(p)).sort((a, b) => a.pins.length - b.pins.length);
    return { caps, chips, made: [...made], diodes: parts.filter((p) => SondeBoard.family(p) === 'd') };
  }

  // L'alimentation dont part une ligne : ce que reçoit la puce qui la fabrique.
  function upstream(bench, net) {
    const mine = (bench.levels.get(bench.root(net)) || {}).v || 0;
    for (const { part, text } of SondeBench.sources(bench, net)) {
      if (!/fabrique|interrupteur/.test(text)) continue;
      const count = new Map();
      for (const p of part.pins) {
        const r = bench.root(p.net);
        const L = bench.levels.get(r);
        if (p.net.kind !== 'pwr' || r === bench.root(net) || r === bench.ground || !L || !(L.v > mine || (/interrupteur/.test(text) && L.v >= mine * 0.98))) continue;
        const e = count.get(r) || { net: p.net, n: 0 };
        e.n++;
        if (p.net.pins.length > e.net.pins.length) e.net = p.net;
        count.set(r, e);
      }
      const best = [...count.values()].sort((a, b) => b.n - a.n)[0];
      // Une grosse puce d'alimentation obéit à des réglages internes, pas à un fil.
      const orders = part.pins.length > 60 ? [] : [...new Set(part.pins.map((p) => p.net).filter((n) => n.kind === 'sig' && /(^|_)(EN|ENABLE|PWR_EN|ON|PWREN)(_|\d|$)/i.test(n.name)))];
      return { chip: part, input: best ? best.net : null, orders };
    }
    return null;
  }

  /* Où en est le diagnostic. done : { mesure: texte tapé }. Rend les circuits avec leurs mesures,
   * la prochaine à faire, et la conclusion quand il y en a une. first : circuits à voir d'abord ;
   * told : ce qui les désigne. */
  function examine(bench, key, done, first, told = 'Désigné par le journal.') {
    const s = SYMPTOMS[key];
    let look = s.look.filter(([c]) => exists(bench, c));
    if (first && first.length) {
      const lead = first.filter((c) => exists(bench, c)).map((c) => look.find((x) => x[0] === c) || [c, told]);
      look = [...lead, ...look.filter((x) => !lead.some((y) => y[0] === x[0]))];
    }
    const out = [];
    const used = new Set();
    let next = null;
    let end = null;
    for (const [c, why] of look) {
      const it = circuit(bench, c);
      const rails = it.rails.filter((n) => !used.has(bench.root(n)));
      for (const n of rails) used.add(bench.root(n));
      const steps = [];
      if (it.plugs.length && s.only !== 'o') steps.push({ id: 'look|' + c, mode: 'look', parts: it.plugs, power: 'off', net: null });
      steps.push(...it.taps.map((n) => stepOf(bench, 'd', n)), ...rails.map((n) => stepOf(bench, 'o', n)));
      if (s.only !== 'o') steps.push(...rails.map((n) => stepOf(bench, 'v', n)));
      const rows = steps.map((step) => ({ step, read: readOf(bench, step, done) }));
      const box = { circuit: it, why, rows };
      if (!rows.length) continue;
      out.push(box);
      if (end || next) continue;
      if (rows[0].read.reads === 'plug') { end = { kind: 'plug', parts: it.plugs, box }; continue; }
      const short = rows.find((r) => r.read.reads === 'short' && r.read.state === 'bad') || rows.find((r) => r.read.reads === 'short' && r.read.state === 'warn');
      if (short) { end = { kind: 'short', net: short.step.net, sure: short.read.state === 'bad', box, ...suspects(bench, short.step.net) }; continue; }
      const cut = rows.find((r) => r.step.mode === 'd' && r.read.reads === 'open');
      if (cut) { end = { kind: 'cut', net: cut.step.net, parts: it.plugs, box }; continue; }
      const dead = rows.find((r) => r.step.mode === 'v' && ['dead', 'off'].includes(r.read.reads));
      if (dead) {
        // Remonte vers ce qui alimente la ligne absente, cinq fois au plus.
        let net = dead.step.net;
        const trail = [net];
        for (let i = 0; i < 5; i++) {
          const up = upstream(bench, net);
          if (!up || !up.input || trail.includes(up.input)) { end = { kind: 'dead', net, trail, low: dead.read.reads === 'off', box, chip: up && up.chip, orders: up ? up.orders : [], fused: fuses(bench, net) }; break; }
          const step = stepOf(bench, 'v', up.input, { up: true, chip: up.chip });
          const read = readOf(bench, step, done);
          if (!rows.some((r) => r.step.id === step.id)) rows.push({ step, read });
          if (read.state === 'todo') { next = { box, step }; break; }
          if (read.reads === 'dead') { net = up.input; trail.push(net); continue; }
          end = { kind: 'dead', net, trail, low: dead.read.reads === 'off', box, chip: up.chip, input: up.input, orders: up.orders, fused: [] };
          break;
        }
        continue;
      }
      const todo = rows.find((r) => r.read.state === 'todo');
      if (todo) next = { box, step: todo.step };
    }
    if (!end && !next) {
      const reads = out.flatMap((b) => b.rows).map((r) => r.read.state);
      const passed = reads.filter((x) => x === 'skip').length;
      const none = passed === reads.length;
      end = { kind: 'clear', none, text: none ? 'Aucune mesure n’a été notée : rien ne permet de conclure.' : s.end + (passed ? ` ${passed > 1 ? passed + ' mesures ont été passées' : 'Une mesure a été passée'} : elles peuvent cacher la panne.`.replace('Une mesure a été passée : elles peuvent', 'Une mesure a été passée : elle peut') : '') };
    }
    return { symptom: s, boxes: out, next, end };
  }
  const fuses = (bench, net) => SondeBench.sources(bench, net).filter((x) => /fusible|transistor|interrupteur/.test(x.text)).map((x) => x.part);

  // Les étapes jusqu'à l'arrêt. at : étape fautive, donnée par un journal ou par la panne.
  function replay(bench, key, at) {
    const s = SYMPTOMS[key];
    const stop = at || s.stop;
    const list = CHAINS[s.chain].map(([id, text, circuits]) => ({ id, text, circuits: circuits.filter((c) => exists(bench, c)) }));
    const i = list.findIndex((x) => x.id === stop);
    return list.map((x, n) => ({ ...x, state: i < 0 || n < i ? 'ok' : n === i ? 'stop' : 'never' }));
  }

  return { CIRCUITS, SYMPTOMS, CHAINS, serves, understand, circuit, possible, examine, replay, suspects, upstream, plain };
})();
