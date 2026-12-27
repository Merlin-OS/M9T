/* Lit un journal de restauration (idevicerestore, Apple Configurator, Finder) ou de plantage
 * (.ips, .panic) et dit à quelle étape la carte s'est arrêtée. Aucun accès à l'interface.
 * Un journal désigne une étape ou une puce qui ne répond plus. Il ne prouve pas la pièce. */
const SondeJournal = (() => {
  // Étapes annoncées par la carte pendant une restauration, avec leur numéro.
  const STEPS = {
    11: ['format', 'Partage du stockage'], 12: ['format', 'Création des volumes'], 13: ['copy', 'Copie du système'], 14: ['check', 'Vérification de la copie'], 15: ['check', 'Vérification des volumes'],
    16: ['check', 'Montage des volumes'], 17: ['firmware', 'Réparation de /var'], 18: ['firmware', 'Écriture des micrologiciels'], 19: ['firmware', 'Mise à jour du modem'], 20: ['end', 'Choix du démarrage'], 21: ['end', 'Redémarrage'],
    25: ['end', 'Réglages de démarrage'], 28: ['wait', 'Attente de la NAND'], 29: ['firmware', 'Démontage des volumes'], 32: ['firmware', 'Fin de la mise à jour de la NAND'], 35: ['firmware', 'Écriture du micrologiciel en mémoire'],
    36: ['format', 'Demande des données d’usine'], 38: ['load', 'Contrôle de la tension de batterie'], 42: ['format', 'Effacement du stockage'], 44: ['load', 'Recherche d’anciens journaux'], 46: ['firmware', 'Effacement de la NVRAM'],
    50: ['format', 'Création des clés du système'], 51: ['firmware', 'Micrologiciel infrarouge'], 52: ['copy', 'Taille du volume système'], 53: ['firmware', 'Collecte des résultats'], 54: ['firmware', 'Puce NFC'], 55: ['firmware', 'Puce NFC'],
    57: ['firmware', 'Certification de la Secure Enclave'], 58: ['format', 'Micrologiciel de la NAND'], 59: ['firmware', 'Élément sécurisé'], 60: ['firmware', 'Micrologiciel Savage'], 61: ['firmware', 'Description du matériel'], 62: ['firmware', 'Micrologiciel Savage'],
    64: ['firmware', 'Micrologiciel Yonkers'], 65: ['firmware', 'Micrologiciel Rose'], 66: ['firmware', 'Micrologiciel Veridian'], 67: ['format', 'Volume protégé'], 68: ['format', 'Taille du volume principal'], 69: ['copy', 'Volume de récupération'],
    70: ['copy', 'Fichiers de récupération'], 71: ['copy', 'Image de récupération'], 74: ['firmware', 'Données EAN'], 77: ['check', 'Scellement du volume système'], 81: ['firmware', 'Micrologiciel de l’écran'],
  };
  // Les mêmes étapes, reconnues à leur texte quand le numéro manque.
  const WORDS = [
    [/restore finished|restore complete|DONE\b/i, 'end'], [/creating partition map|creating filesystem|wiping storage|partition_nand/i, 'format'], [/waiting for (nand|storage)|wait_for_storage/i, 'wait'],
    [/verifying restore|sealing system volume|digest mismatch|check(ing)? filesystem/i, 'check'], [/restor(e|ing)[ _](image|apfs)|asr|filesystem image|apfs_image|installing recovery os|personalizeddmg|sending filesystem/i, 'copy'],
    [/flashing firmware|load_sep|update_baseband|updating (baseband|se firmware)|firmware data to flash|sep firmware/i, 'firmware'], [/sending (iB[SE]\w|ramdisk|kernelcache|devicetree)|restore mode|ibec|ibss|bootchain/i, 'load'],
    [/dfu mode|recovery mode|found device|usb (connection|device)/i, 'usb'],
  ];
  const ORDER = ['input', 'usb', 'load', 'wait', 'format', 'copy', 'check', 'firmware', 'end'];

  // Codes de fin envoyés par la carte.
  const STATUS = { 6: 'panne du stockage', 14: 'échec de la restauration', 27: 'volumes impossibles à monter', 50: 'micrologiciel de la Secure Enclave non chargé', 51: 'micrologiciel de la Secure Enclave non chargé', 53: 'données d’usine introuvables', 1015: 'échec du modem' };
  /* Codes d'erreur de l'autre ordinateur. Apple classe les premiers parmi les pannes matérielles
   * possibles (support.apple.com/108308). Les autres viennent surtout du câble ou de l'ordinateur. */
  const HARD = [1, 3, 11, 12, 13, 16, 20, 21, 23, 26, 27, 28, 29, 34, 35, 36, 37, 40, 56, 1002, 1004, 1011, 1012, 1014, 1667, 1669];
  const LINK = [9, 4005, 4013, 4014];
  const CASES = { 4041: 'Un cas publié : MacBook Pro 14 M1 Pro, alimentation de la NAND en court-circuit, réparé en changeant toutes les NAND.', 4042: 'Un cas publié où la NAND était suspecte, sans réparation confirmée.' };

  // Ce qu'un plantage de système désigne. Indices, dans l'ordre où ils comptent.
  const PANIC = [
    [/missing sensor|thermalmonitord|sensor\(?s?\)? missing/i, ['sensor'], 'Un capteur ne répond plus.', 'sensor'],
    [/\bANS\d?\b|nvme|AppleStorage|nand|apfs_|disk\ds\d.*(i\/o|error)/i, ['storage'], 'Le stockage ne répond plus.', 'storage'],
    [/\bDCP\b|DCPEXT|display ?pipe|backlight/i, ['display', 'light'], 'Le contrôleur d’écran a planté.', 'display'],
    [/\bAGX|\bGPU\b|gfx/i, ['core'], 'La partie graphique du processeur a planté.', 'gpu'],
    [/wlan|\bbcm\w*|bluetooth|wifi/i, ['wifi'], 'La puce Wi-Fi ou Bluetooth ne répond plus.', 'wifi'],
    [/apcie|pcie .*(link|timeout|error)/i, ['lan', 'wifi', 'usb'], 'Une puce reliée au processeur en PCIe ne répond plus.', 'pcie'],
    [/\bSMC\b|\bPMU\b|pmgr/i, ['main', 'standby'], 'Le gestionnaire d’alimentation est en cause.', 'power'],
    [/\bdram\b|memory (error|corruption)|\becc\b|\bamcc\b|\bdcs\b/i, ['ram'], 'Une erreur de mémoire vive est signalée.', 'ram'],
    [/usb|tbt|thunderbolt|\batc\b/i, ['usb'], 'Un contrôleur USB a planté.', 'usb'],
    [/\bSEP\b/i, ['main'], 'La Secure Enclave a planté.', 'sep'],
  ];
  /* Ce que disent les noms de capteurs. iPhone : PRS0 et TG0B d'après iFixit (« iPhone Kernel
   * Panics »). Mac : la deuxième lettre donne la zone, une convention d'Apple jamais publiée. */
  const SENSORS = [
    [/^PRS\d/i, 'le baromètre, sur la nappe de charge des iPhone'], [/^TG0[BV]/i, 'la batterie, sur les iPhone'], [/^TB\d/, 'la batterie, sur les Mac'],
    [/^TW\d/, 'la zone du Wi-Fi, sur les Mac'], [/^TH\d/, 'la zone du stockage, sur les Mac'], [/^TA\d/, 'l’air ambiant, sur les Mac'],
  ];
  function sensorsOf(text) {
    const m = /missing sensors?(?:\(s\))?\W{0,4}((?:[A-Za-z][A-Za-z0-9]{2,7}(?:[ ,]+|\b)){1,8})/i.exec(text);
    const names = m ? (m[1].match(/[A-Za-z][A-Za-z0-9]{2,7}/g) || []).filter((x) => /\d/.test(x)) : [];
    return names.map((name) => { const known = SENSORS.find(([re]) => re.test(name)); return `Capteur absent : ${name}` + (known ? `, le plus souvent ${known[1]}.` : '. M9T ne connaît pas ce nom.'); });
  }

  function read(text) {
    const lines = String(text).split(/\r\n|\r|\n/).slice(0, 200000);
    const rows = [];
    const add = (n, line, more) => { const last = rows[rows.length - 1]; if (!last || last.text !== more.text || last.kind !== more.kind) rows.push({ n: n + 1, line: line.trim().slice(0, 240), ...more }); };
    // ------------------------------------------------ plantage du système
    const whole = lines.join('\n');
    const panic = /"?panicString"?\s*[:=]|panic\(cpu|"bug_type"\s*:\s*"210"/i.test(whole);
    if (panic) {
      const at = whole.search(/panicString|panic\(cpu/i);
      const core = whole.slice(at, at + 4000).replace(/\\n/g, '\n');
      const head = core.split('\n').find((l) => /panic\(/i.test(l)) || core.split('\n')[0];
      const found = PANIC.filter(([re]) => re.test(core.slice(0, 1500)));
      const kinds = [...new Set(found.flatMap((x) => x[1]))].slice(0, 3);
      return { kind: 'panic', symptom: 'loop', rows: found.slice(0, 3).map((x) => ({ n: 0, text: x[2], line: '', kind: 'hint' })), quote: head.replace(/^.*?panicString"?\s*[:=]\s*"?/, '').trim().slice(0, 220), first: kinds, stop: null, tags: found.length ? found.slice(0, 2).map((x) => x[3]) : ['rien'], more: sensorsOf(core),
        say: found.length ? found[0][2] : 'Ce journal est bien un plantage du système, mais il ne désigne aucune puce que M9T reconnaisse.' };
    }
    // ------------------------------------------------ restauration
    let far = -1;
    let last = null;
    let status = null;
    let code = null;
    let done = false;
    let percent = null;
    lines.forEach((line, i) => {
      if (!line.trim()) return;
      let m;
      let step = null;
      if ((m = /^(?:.*?:\s*)?([A-Z][\w' /.-]{5,60}) \((\d{1,3})\)\s*$/.exec(line)) || (m = /operation\D{0,12}()(\d{1,3})\b/i.exec(line))) step = STEPS[m[2]] ? { stage: STEPS[m[2]][0], text: STEPS[m[2]][1], op: +m[2] } : null;
      if (!step) { const w = WORDS.find(([re]) => re.test(line)); if (w && !/error|fail|unable/i.test(line)) step = { stage: w[1], text: '' }; }
      if (step) {
        if (step.text) add(i, line, { kind: 'step', text: step.text, stage: step.stage });
        last = step;
        far = Math.max(far, ORDER.indexOf(step.stage));
      }
      if ((m = /(\d{1,3}(?:\.\d+)?) ?%/.exec(line)) && +m[1] <= 100) percent = +m[1];
      if (/restore finished|status:? *0\b.*finish/i.test(line)) done = true;
      if ((m = /(?:exit status|status(?: code)?|got status)\D{0,6}(\d{1,5}|0x[0-9a-f]+)/i.exec(line)) && +m[1] !== 0) status = +m[1];
      if ((m = /AMR(?:estore)?Error\w*\D{0,8}(\d{1,5})/i.exec(line)) || (m = /\berr(?:or|eur)?(?: code)?\s*[:=(]?\s*(-?\d{1,5})\b/i.exec(line))) code = Math.abs(+m[1]);
      if (/digest mismatch/i.test(line)) add(i, line, { kind: 'bad', text: 'Ce qui est relu ne correspond pas à ce qui a été écrit.', stage: 'check' });
      else if (/^\s*(error|erreur)\b|\bERROR:|fatal|unable to|failed|crashed, backtrace/i.test(line)) add(i, line, { kind: 'bad', text: '', stage: last && last.stage });
    });
    if (far < 0 && status === null && code === null) return { kind: '', rows: [], first: [], stop: null, say: 'M9T ne reconnaît pas ce journal. Il lui faut un journal de restauration ou de plantage, en texte.' };
    const stop = done ? 'end' : last ? last.stage : null;
    const mismatch = rows.some((r) => /relu/.test(r.text));
    const first = { wait: ['storage'], format: ['storage'], copy: ['storage', 'ram'], check: ['storage', 'ram'], firmware: ['rom', 'storage'], load: ['ram', 'core'], usb: ['usb', 'standby'] }[stop] || [];
    const more = [];
    if (status !== null && STATUS[status]) more.push(`Code de fin ${status} : ${STATUS[status]}.`);
    if (code !== null && HARD.includes(code)) more.push(`Erreur ${code} : Apple la range parmi celles qui peuvent venir du matériel.`);
    else if (code !== null && LINK.includes(code)) more.push(`Erreur ${code} : vérifie d’abord le câble et le port, elle vient souvent de la liaison USB.`);
    else if (code !== null && CASES[code]) more.push(`Erreur ${code}. ${CASES[code]}`);
    else if (code !== null) more.push(`Erreur ${code} : Apple n’en publie pas le sens.`);
    const shown = rows.filter((r) => r.kind === 'step' || r.text).concat(rows.filter((r) => r.kind === 'bad' && !r.text).slice(-3)).sort((a, b) => a.n - b.n);
    const at = last && last.text ? ` « ${last.text} »` : '';
    return {
      kind: 'restore', symptom: 'restore', rows: shown.slice(-40), stop, first, tags: { wait: ['r-stock'], format: ['r-stock'], copy: ['r-stock'], check: ['r-stock'], load: ['r-debut'], firmware: ['r-micro'], usb: ['r-usb'], input: ['r-usb'] }[stop] || [], status, code, percent,
      say: done ? 'La restauration s’est terminée sans erreur.' : mismatch ? 'La copie est allée au bout, mais la relecture ne correspond pas. Le stockage ou la mémoire vive a mal gardé les données.' : stop ? `La carte s’est arrêtée à l’étape${at || ' « ' + { usb: 'liaison USB', load: 'envoi du programme de restauration', wait: 'attente du stockage', format: 'préparation du stockage', copy: 'copie du système', check: 'vérification', firmware: 'micrologiciels', end: 'redémarrage' }[stop] + ' »'}${percent !== null && percent < 100 && stop === 'copy' ? `, vers ${Math.round(percent)} %` : ''}.` : 'Le journal donne un code, mais pas l’étape.',
      more,
    };
  }
  return { read, STEPS, HARD, LINK };
})();
