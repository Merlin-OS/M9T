/* Les réparations. Les valeurs, les références, les corrections et les notes appartiennent au
 * modèle de carte : elles servent à toutes les machines. Les mesures et le diagnostic
 * appartiennent à une seule machine : ils changent avec la réparation en cours.
 * Contient aussi la sauvegarde complète et la fiche à remettre. Aucun accès à l'interface. */
var SondeFolder = (function () {
  'use strict';

  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const text = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const modes = () => Object.keys(SondeBoard.MODES);
  const newId = (now) => 'r' + now.getTime().toString(36);
  const day = (now) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  // ------------------------------------------------- une réparation à la fois

  // Ce qui a été relevé sur la machine en cours.
  function taken(data) {
    const nets = {};
    for (const [name, d] of Object.entries(data.nets || {})) {
      const m = {};
      for (const mode of modes()) if (d[mode] && d[mode].m) m[mode] = d[mode].m;
      if (Object.keys(m).length) nets[name] = m;
    }
    return { nets, fault: data.fault && data.fault.key ? data.fault : null, bench: data.bench || {} };
  }
  const measured = (nets) => Object.values(nets || {}).reduce((n, m) => n + Object.keys(m).length, 0);
  const busy = (data) => {
    const t = taken(data);
    return measured(t.nets) > 0 || !!(t.fault && t.fault.key) || Object.values(t.bench).some(Boolean) || !!(data.job && (data.job.note || data.job.name));
  };
  function job(data, now) {
    if (!data.job) data.job = { id: newId(now), name: '', note: '', date: day(now) };
    return data.job;
  }

  // Range la réparation en cours, puis vide les mesures. Rien n'est perdu.
  function archive(data, now) {
    if (busy(data)) {
      const { id, name, note, date } = job(data, now);
      (data.jobs || (data.jobs = [])).push(Object.assign({ id, name, note, date }, taken(data)));
    }
    for (const [name, d] of Object.entries(data.nets)) {
      for (const mode of modes()) {
        if (!d[mode]) continue;
        if (d[mode].r) d[mode] = { m: '', r: d[mode].r }; else delete d[mode];
      }
      if (!Object.keys(d).length) delete data.nets[name];
    }
    delete data.fault;
    delete data.bench;
    delete data.job;
  }
  function start(data, now) {
    archive(data, now);
    // Deux réparations ouvertes dans la même milliseconde gardent chacune leur nom.
    let id = newId(now);
    while ((data.jobs || []).some((j) => j.id === id)) id += 'b';
    data.job = { id, name: '', note: '', date: day(now) };
  }
  function resume(data, id, now) {
    const back = (data.jobs || []).find((j) => j.id === id);
    if (!back) return false;
    archive(data, now);
    data.jobs = data.jobs.filter((j) => j !== back);
    data.job = { id: back.id, name: back.name, note: back.note, date: back.date };
    if (back.fault) data.fault = back.fault;
    data.bench = back.bench || {};
    for (const [name, m] of Object.entries(back.nets)) {
      const d = data.nets[name] || (data.nets[name] = {});
      for (const [mode, v] of Object.entries(m)) d[mode] = { m: v, r: (d[mode] && d[mode].r) || '' };
    }
    return true;
  }
  const drop = (data, id) => { data.jobs = (data.jobs || []).filter((j) => j.id !== id); };
  // Une machine saine, ou réparée : ses mesures deviennent les références du modèle.
  function reference(data, id) {
    const from = (data.jobs || []).find((j) => j.id === id);
    let n = 0;
    for (const [name, m] of Object.entries(from ? from.nets : {})) {
      const d = data.nets[name] || (data.nets[name] = {});
      for (const [mode, v] of Object.entries(m)) { d[mode] = { m: (d[mode] && d[mode].m) || '', r: v }; n++; }
    }
    return n;
  }

  // --------------------------------------------------- relire un fichier

  /* Les données d'une carte venues d'ailleurs : seulement ce que M9T connaît, dans la forme
   * attendue. Le reste est laissé de côté sans bruit. */
  function readFault(f) {
    if (!isObject(f) || !own(SondeDoctor.SYMPTOMS, text(f.key, 40))) return null;
    const done = {};
    if (isObject(f.done)) for (const [k, v] of Object.entries(f.done)) if (typeof v === 'string' && k !== '__proto__') done[k.slice(0, 200)] = v.slice(0, 60);
    return { key: f.key, text: text(f.text), done, first: null, log: null };
  }
  function strings(o, max = 60) {
    const out = {};
    if (isObject(o)) for (const [k, v] of Object.entries(o)) if (typeof v === 'string' && v && k !== '__proto__') out[k.slice(0, 200)] = v.slice(0, max);
    return out;
  }
  function readJob(j) {
    if (!isObject(j) || !/^[\w-]{1,40}$/.test(text(j.id, 60))) return null;
    const nets = {};
    if (isObject(j.nets)) {
      for (const [name, m] of Object.entries(j.nets)) {
        if (!isObject(m) || name === '__proto__') continue;
        const keep = {};
        for (const mode of modes()) if (text(m[mode], 60)) keep[mode] = text(m[mode], 60);
        if (Object.keys(keep).length) nets[name] = keep;
      }
    }
    return { id: j.id, name: text(j.name, 200), note: text(j.note), date: /^\d{4}-\d\d-\d\d$/.test(text(j.date, 20)) ? j.date : '', nets, fault: readFault(j.fault), bench: strings(j.bench) };
  }
  function readData(from) {
    if (!isObject(from) || from.app !== 'sonde') return null;
    const data = { app: 'sonde', version: 1, file: text(from.file, 300), parts: {}, nets: {} };
    for (const [name, p] of Object.entries(isObject(from.parts) ? from.parts : {})) {
      if (!isObject(p) || name === '__proto__') continue;
      const fix = p.fix && SondePlan.readFix(p.fix);
      const keep = Object.assign({}, text(p.value) && { value: text(p.value) }, text(p.note) && { note: text(p.note) }, fix && { fix });
      if (Object.keys(keep).length) data.parts[name] = keep;
    }
    for (const [name, n] of Object.entries(isObject(from.nets) ? from.nets : {})) {
      if (!isObject(n) || name === '__proto__') continue;
      const keep = text(n.note) ? { note: text(n.note) } : {};
      for (const mode of modes()) if (isObject(n[mode]) && (text(n[mode].m, 60) || text(n[mode].r, 60))) keep[mode] = { m: text(n[mode].m, 60), r: text(n[mode].r, 60) };
      if (Object.keys(keep).length) data.nets[name] = keep;
    }
    if (Array.isArray(from.stars)) data.stars = from.stars.filter((s) => isObject(s) && ['part', 'net'].includes(s.kind) && text(s.name)).map((s) => ({ kind: s.kind, name: text(s.name, 300) }));
    if (Array.isArray(from.spots)) data.spots = from.spots.filter((s) => isObject(s) && Number.isFinite(s.x) && Number.isFinite(s.y) && 'TBO'.includes(s.side || 'T')).map((s) => Object.assign({}, { x: s.x, y: s.y, side: s.side || 'T', text: text(s.text), layout: text(s.layout, 80) }));
    if (isObject(from.layout)) {
      const { flat, swap, unit, turn } = from.layout;
      data.layout = Object.assign({}, typeof flat === 'boolean' && { flat }, typeof swap === 'boolean' && { swap }, typeof turn === 'boolean' && { turn }, text(unit, 20) && { unit: text(unit, 20) });
    }
    const fault = readFault(from.fault);
    if (fault) data.fault = fault;
    if (isObject(from.bench)) data.bench = strings(from.bench);
    const now = readJob(Object.assign({}, from.job));
    if (now) data.job = { id: now.id, name: now.name, note: now.note, date: now.date };
    if (Array.isArray(from.jobs)) data.jobs = from.jobs.map(readJob).filter(Boolean);
    return data;
  }

  // ------------------------------------------------- la sauvegarde complète

  function pack(boards, cases, now) {
    return { app: 'm9t', kind: 'sauvegarde', version: 1, date: day(now), boards, cases };
  }
  function unpack(from) {
    if (!isObject(from) || from.app !== 'm9t' || from.kind !== 'sauvegarde' || !isObject(from.boards)) return null;
    const boards = {};
    for (const [id, d] of Object.entries(from.boards)) {
      const data = /^[\w-]{4,80}$/.test(id) && id !== '__proto__' && readData(d);
      if (data) boards[id] = data;
    }
    return { date: text(from.date, 20), boards, cases: (Array.isArray(from.cases) ? from.cases : []).map(SondeMachine.readCase).filter(Boolean) };
  }

  /* Réunit ce qui est sur l'ordinateur et ce que dit la sauvegarde. Ce qui est ici n'est jamais
   * remplacé : une réparation différente s'ajoute à la liste. */
  function merge(here, saved, now) {
    if (!here) return saved;
    const out = Object.assign({}, here, { parts: {}, nets: {} });
    for (const name of new Set([...Object.keys(saved.parts), ...Object.keys(here.parts || {})])) out.parts[name] = Object.assign({}, saved.parts[name], (here.parts || {})[name]);
    for (const name of new Set([...Object.keys(saved.nets), ...Object.keys(here.nets || {})])) {
      const [a, b] = [(here.nets || {})[name] || {}, saved.nets[name] || {}];
      const d = a.note || b.note ? { note: a.note || b.note } : {};
      for (const mode of modes()) {
        const e = { m: (a[mode] && a[mode].m) || '', r: (a[mode] && a[mode].r) || (b[mode] && b[mode].r) || '' };
        if (e.m || e.r) d[mode] = e;
      }
      if (Object.keys(d).length) out.nets[name] = d;
    }
    for (const k of ['stars', 'spots', 'layout']) if ((!out[k] || !Object.keys(out[k]).length) && saved[k]) out[k] = saved[k];
    const flat = (o) => Object.entries(o || {}).map(([k, v]) => [k, v && typeof v === 'object' ? flat(v) : v]).sort((x, y) => (x[0] < y[0] ? -1 : 1));
    const alike = (a, b) => JSON.stringify([flat(a.nets), a.name, a.note, a.fault && [a.fault.key, flat(a.fault.done)]]) === JSON.stringify([flat(b.nets), b.name, b.note, b.fault && [b.fault.key, flat(b.fault.done)]]);
    const mine = [...(here.jobs || [])];
    if (busy(here)) mine.push(Object.assign({}, job(here, now), taken(here)));
    const theirs = [...(saved.jobs || [])];
    if (busy(saved)) theirs.push(Object.assign({}, job(saved, now), taken(saved)));
    const jobs = [...(here.jobs || [])];
    for (const j of theirs) {
      if (mine.some((x) => alike(x, j))) continue;
      let { id } = j;
      while (mine.some((x) => x.id === id) || jobs.some((x) => x.id === id)) id += 'b';
      jobs.push(Object.assign({}, j, { id }));
    }
    if (here.job) out.job = here.job;
    if (jobs.length) out.jobs = jobs;
    return out;
  }

  // --------------------------------------------------- la fiche à remettre

  const safe = (v) => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /* Une page seule, sans rien à charger : elle s'ouvre partout et s'imprime sur du papier A4. */
  function sheet(f) {
    const line = (label, value) => (value ? `<tr><th>${safe(label)}</th><td>${safe(value).replace(/\n/g, '<br>')}</td></tr>` : '');
    const table = (title, head, rows) => (rows.length ? `<h2>${safe(title)}</h2><table class="list"><thead><tr>${head.map((x) => `<th>${safe(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${safe(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '');
    return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>${safe('Fiche de réparation ' + (f.name || f.title))}</title>
<style>
body{max-width:180mm;margin:12mm auto;padding:0 5mm;color:#1c1c1c;background:#fff;font:10.5pt/1.45 "Segoe UI",-apple-system,Helvetica,Arial,sans-serif}
h1{margin:0 0 4mm;font-size:17pt;font-weight:600}h2{margin:7mm 0 2mm;font-size:11.5pt;font-weight:600}
table{width:100%;border-collapse:collapse}th,td{padding:1.3mm 2mm 1.3mm 0;border-bottom:1px solid #d5d5d2;text-align:left;vertical-align:top}
th{width:42mm;color:#5c5c5a;font-weight:400}.list th{width:auto}img{display:block;width:100%;margin-top:5mm;border:1px solid #d5d5d2}
p{margin:0 0 2mm}tr,img{break-inside:avoid}footer{margin-top:9mm;color:#5c5c5a;font-size:9pt}
@page{size:A4;margin:14mm}@media print{body{margin:0;padding:0;max-width:none}}
</style></head><body>
<h1>Fiche de réparation</h1>
<table>${line('Client ou numéro', f.name)}${line('Date', f.date)}${line('Machine', f.title)}${line('Carte', f.board)}${line('Panne', f.symptom)}</table>
${f.end && f.end.length ? `<h2>Diagnostic</h2>${f.end.map((x) => `<p>${safe(x)}</p>`).join('')}` : ''}
${f.note ? `<h2>Ce qui a été fait</h2><p>${safe(f.note).replace(/\n/g, '<br>')}</p>` : ''}
${table('Mesures', ['Ligne', 'Mesure', 'Relevé', 'Référence', 'Avis'], f.rows || [])}
${table('Notes', ['Où', 'Note'], f.notes || [])}
${/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(f.image || '') ? `<img src="${f.image}" alt="La carte">` : ''}
<footer>Fiche faite avec M9T.</footer>
</body></html>
`;
  }

  return { taken, measured, busy, job, start, resume, drop, reference, readData, pack, unpack, merge, sheet, day };
})();
