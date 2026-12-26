/* Les écritures des fabricants. Chacun résume une pièce à sa façon dans le schéma :
 *   0.1U_0402_16V7K     0.1U/10V_4      SCD1U16V2KX-3GP     C0.1u16X0402
 *   0.1U/4/X7R/16V/K    100nF/16V/0402  4K7R2J-2-GP         *10K_4 (non montée)
 * read() en tire valeur, boîtier, tension, type et montage. Rien n'est cru sur parole :
 * plan.js écarte ensuite tout boîtier que l'écart réel des broches contredit.
 */
var SondeNotation = (function () {
  'use strict';

  // Majuscules, une seule écriture de µ et de Ω, point décimal.
  const clean = (t) => t.replace(/[µμ]/g, 'u').replace(/[ΩΩ]/g, 'OHM').replace(/(\d),(\d)/g, '$1.$2').toUpperCase();
  const show = (n, unit) => String(+(+n).toPrecision(6)).replace('.', ',') + ' ' + unit;
  const UNITS = { c: { P: 'pF', N: 'nF', U: 'µF', M: 'mF' }, r: { '': 'Ω', R: 'Ω', E: 'Ω', K: 'kΩ', M: 'MΩ' }, l: { U: 'µH', N: 'nH', M: 'mH' } };

  // Une grandeur seule : « 0.1UF », « 4k7 », « 2u2 », « 10 mΩ », « 600OHM ». loose : l'unité peut
  // manquer aux bobines (« 4.7U »), quand le reste du texte prouve de quoi il s'agit.
  function quantity(kind, raw, loose) {
    const t = clean(raw);
    let m;
    if (kind === 'c') {
      if ((m = /^(\d+(?:\.\d+)?|\.\d+)([PNUM])F?$/.exec(t))) return show(m[1], UNITS.c[m[2]]);
      if ((m = /^(\d+)([PNU])(\d+)F?$/.exec(t))) return show(m[1] + '.' + m[3], UNITS.c[m[2]]);
    }
    if (kind === 'r') {
      if ((m = /^(\d+(?:\.\d+)?|\.\d+)m(?:Ω|Ω|[oO][hH][mM][sS]?)?$/.exec(raw.replace(/(\d),(\d)/g, '$1.$2')))) return show(m[1], 'mΩ');
      // Tout en majuscules, « 5MOHM » peut vouloir dire milliohms : l'écriture est gardée telle quelle.
      if ((m = /^(\d+(?:\.\d+)?|\.\d+)MOHMS?$/.exec(t))) return raw === t ? show(m[1], 'MOHM') : show(m[1], 'MΩ');
      if ((m = /^(\d+(?:\.\d+)?|\.\d+)([RKME]?)(?:OHMS?)?$/.exec(t))) return show(m[1], UNITS.r[m[2]]);
      if ((m = /^(\d+)([RKM])(\d+)$/.exec(t))) return show(m[1] + '.' + m[3], UNITS.r[m[2]]);
    }
    if (kind === 'l') {
      if ((m = /^(\d+(?:\.\d+)?|\.\d+)([UNM])H(?:-.*)?$/.exec(t))) return show(m[1], UNITS.l[m[2]]);
      if ((m = /^(\d+(?:\.\d+)?)-?OHM(?:-.*)?$/.exec(t))) return show(m[1], 'Ω');
      if ((m = /^(\d+)([UN])(\d+)H?$/.exec(t))) return show(m[1] + '.' + m[3], UNITS.l[m[2]]);
      if (loose && (m = /^(\d+(?:\.\d+)?|\.\d+)([UN])$/.exec(t))) return show(m[1], UNITS.l[m[2]]);
    }
    return '';
  }

  const EIA = '01005|0201|0402|0603|0805|0806|1008|1206|1210|1812|2010|2512|2816|7343|3528|3216|6032';
  const DIGIT = { 2: '0201', 4: '0402', 6: '0603', 8: '0805', 10: '1210', 12: '1206' }; // « _4 », « /4/ »
  const WISTRON = { 1: '0201', 2: '0402', 3: '0603', 5: '0805', 6: '1206' }; // « 16V2K », « R2J »
  const MASS = { pF: 1e-6, nF: 1e-3, 'µF': 1, mF: 1e3 };
  const microfarads = (v) => { const [n, u] = v.split(' '); return n.replace(',', '.') * (MASS[u] || 0); };
  // « D1 » vaut 0,1 et « 4D7 » vaut 4,7 : le D tient lieu de virgule.
  const dotted = (s) => Number(s.replace('D', '.'));

  // Marques collées à la valeur. Un nom suivi de @ (« UMA@ ») dit la version qui porte la pièce.
  function strip(t) {
    let m;
    if ((m = /^(NA|NC|NM|NU|DNP|DNI|DNF)\((.+)\)$/.exec(t))) return { off: m[1], t: m[2] };
    if ((m = /^([*@]|X_|DNP[_/-]|NC[_/-]|NM[_/-]|DUMMY[_/-]|\((?:NA|NC|NM|DNP|DNI|NU)\))(.+)$/.exec(t))) return { off: m[1], t: m[2] };
    if ((m = /^(.+?)(@|[_/-](?:X|NC|NM|DNP|DNI|DUMMY|DY|OPEN)|\((?:NC|NM|DNP|DNI|NU|X)\))$/.exec(t))) return { off: m[2], t: m[1] };
    if ((m = /^([A-Z0-9]+)@(.+)$/.exec(t))) return { option: m[1], t: m[2] };
    return { t };
  }

  /* kind : 'c', 'r' ou 'l'. Rend null, ou { value, volt, codes, type, off, option, glued }.
   * glued : le texte dit plus que la valeur, il ne peut donc pas être un numéro ou un nom. */
  function read(kind, raw) {
    if (raw.length > 60) return null;
    const { t, off, option } = strip(clean(raw));
    const out = { value: '', volt: '', codes: [], type: '', off: off || '', option: option || '', glued: !!(off || option) };
    let m;
    if (kind === 'c' && (m = /^S([CTE])(D?\d+(?:D\d+)?)(KP|[UPN])(\d+(?:D\d+)?)(K?V)(\d(?=[A-Z]))?([A-Z]?)/.exec(t))) {
      const n = dotted(m[2]);
      out.value = m[3] === 'KP' ? show(n, 'nF') : show(n, UNITS.c[m[3]]);
      out.volt = volts(m[4].replace('D', '.'), m[5]);
      if (m[6]) out.codes.push(WISTRON[m[6]]);
      else if (m[1] !== 'C' && /[A-DV]/.test(m[7])) out.codes.push('CASE-' + m[7]);
      out.type = m[1] === 'C' ? '' : 'POLY';
      out.glued = true;
      return out;
    }
    if (kind === 'r' && (m = /^(D?\d+(?:D\d+)?|\d+(?=[KM]\d))([KM]?)(\d*)R([12356])([BDFGJ])(?:[A-Z]?-|[A-Z]?$)/.exec(t))) {
      out.value = show(m[3] ? m[1] + '.' + m[3] : dotted(m[1]), UNITS.r[m[2]]);
      out.codes.push(WISTRON[m[4]]);
      out.glued = true;
      return out;
    }
    if (kind === 'c' && (m = /^C?(\d+(?:\.\d+)?)([UNP])(\d+(?:\.\d+)?)[XYN]([5-8](?=[012]\d{3}))?([012]\d{3})(?!\d)/.exec(t))) {
      return Object.assign(out, { value: show(m[1], UNITS.c[m[2]]), volt: volts(m[3], 'V'), codes: [m[5]], glued: true });
    }
    if (kind === 'r' && (m = /^(\d+(?:\.\d+)?)([KM]?)R(?:\d+(?:\.\d+)?%)?([012]\d{3})(?!\d)/.exec(t))) {
      return Object.assign(out, { value: show(m[1], UNITS.r[m[2]]), codes: [m[3]], glued: true });
    }
    if (/^\d\/\d+W/.test(t)) return null; // « 1/16W » : une puissance
    if (kind === 'l') {
      // Perle de ferrite « FB0603/600R/200MA », et référence suivie de sa description entre
      // parenthèses : « SWPA3015S1R5NT(1.5UH/2.30A) ».
      if ((m = new RegExp('^FB[_-]?(' + EIA + ')[_/](\\d+(?:\\.\\d+)?)(?:R|OHM)?(?=[_/]|$)').exec(t))) return Object.assign(out, { value: show(m[2], 'Ω'), codes: [m[1]], glued: true });
      if ((m = /^[A-Z][A-Z0-9.-]{4,}\((\d[^()]*)\)$/.exec(t)) && read(kind, m[1])) return Object.assign(out, read(kind, m[1]), { off: out.off, glued: true });
    }
    const [first, ...rest] = t.split(/[_/~]+/);
    out.value = quantity(kind, rest.length || off || option ? first : raw, rest.length > 0);
    if (!out.value) return null;
    rest.forEach((f, i) => {
      if ((m = /^(\d+(?:\.\d+)?)(K?V)(?:\d?[A-Z]{1,2})?$/.exec(f))) out.volt = out.volt || volts(m[1], m[2]);
      else if ((m = new RegExp('^(?:SM)?[CRL]?(' + EIA + ')(?:LF|[A-Z]?)$').exec(f))) out.codes.push(m[1]);
      else if (DIGIT[f] && !out.codes.length) out.codes.push(DIGIT[f]);
      else if (kind === 'c' && i < 2 && /^[A-DVX]\d?$/.test(f) && microfarads(out.value) >= 4.7) { out.codes.push('CASE-' + f); out.type = out.type || 'TANT'; }
      else if (/^(X[5678][RST]|Y5V|C0G|COG|NP0|NPO|TANT|POLY)$/.test(f)) out.type = f;
      else if (kind === 'l' && (m = /^\d+(?:\.\d+)?X\d+(?:\.\d+)?(?=X|MM|$)/.exec(f))) out.codes.push(m[0] + 'MM');
      else if (!/^(\d+(\.\d+)?%|\d+(\.\d+)?A|[BDFGJKMZ]|\d)$/.test(f)) return;
      out.glued = true;
    });
    return out;
  }
  const volts = (n, unit) => String(n).replace('.', ',') + (unit === 'KV' ? ' kV' : ' V');

  // Le texte, à lui seul, décrit-il une pièce ? Rend les familles possibles.
  const kinds = (raw) => (/\d/.test(raw) ? ['c', 'r', 'l'].filter((k) => (read(k, raw) || {}).glued) : []);

  // Marques écrites à part. Les sûres se lisent en toutes lettres ; les autres veulent aussi
  // dire autre chose, et ne comptent que si tout le schéma les emploie ainsi.
  const OFF = /^\(?(NO[_ -]?(STUFF|STUFFED|POP|LOAD|MOUNT)|DNP|DNI|DNS|DNF|DNM|NC_?PART|@NOSTUFF|UNSTUFFED|UNMOUNTED|NOT[_ ](MOUNTED|INSTALLED|POPULATED|FITTED|USED)|DO[_ ]NOT[_ ](STUFF|POPULATE|INSTALL|FIT|MOUNT))\)?$/;
  const MAYBE = /^(NA|N\/A|DY|@|\*|\/X|NM|N\.M\.?|\((NA|NC|NM|NU|X)\)|OPEN|EMPTY|DUMMY|_DY|XDY)$/;
  const OPTION = /^(?!APN:)([A-Z][A-Z0-9_]*:[A-Z0-9_]+|@?[A-Z0-9][A-Z0-9_]*@)$/;

  return { clean, quantity, read, kinds, OFF, MAYBE, OPTION };
})();
