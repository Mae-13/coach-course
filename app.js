import * as D from './data.js';
import * as C from './coach.js';
import * as I from './intervals.js';

const APP_VERSION = '2027-01-01.2';
const $view = document.getElementById('view');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const st = () => D.get();
let ui = {}; // état d'écran éphémère

function toast(msg, undo) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('on'); t.classList.toggle('undo', !!undo);
  toast.undo = undo || null;
  if (undo) { const bt = document.createElement('button'); bt.className = 'undo-btn'; bt.textContent = 'Annuler'; bt.onclick = () => { const u = toast.undo; toast.undo = null; t.classList.remove('on', 'undo'); if (u) u(); }; t.append(' ', bt); }
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.classList.remove('on', 'undo'); toast.undo = null; }, undo ? 6000 : 3200);
}
// Suppression d'une séance (01/01/2027, demande de Maé) : « Annuler » pendant 6 s remet le jour comme avant.
async function delWithUndo(day, mutate, msg) {
  const k = D.ymd(homeMon()), prev = structuredClone((weekCfg(homeMon()).over || {})[day]);
  await changeDays(mutate, [day], msg);
  toast(msg, async () => {
    if (D.ymd(homeMon()) !== k) return;
    await changeDays((over) => { if (prev === undefined) delete over[day]; else over[day] = prev; }, [day], 'Séance remise');
    render();
  });
}

// ---------- calculs partagés ----------
function currentP() {
  const e = D.est10k();
  return isFinite(e) ? e : st().goals.pace10 + 30;
}
function weekCfg(mon) {
  const k = D.ymd(mon), w = st().plan.weeks;
  if (w[k]) return w[k];
  // Pas encore réglée : jours choisis par les règles (pas deux jours d'affilée, 1re course dimanche ou lundi…).
  // La veille de la semaine (samedi) : séance dure ou longue faite, ou prévue si elle est à venir.
  const eve = D.ymd(D.addDays(mon, -1)), c = ctx(), dn = c.done[eve];
  // Toute course la veille (pas seulement dure) : pas de course le dimanche, pour éviter deux jours d'affilée.
  let prevBig = !!dn;
  if (!dn && eve >= c.today && k > D.ymd(D.monday())) prevBig = week(D.addDays(mon, -7)).sessions.some((x) => x.date === eve);
  return { days: C.pickDays(st(), mon, prevBig), quality: 0, long: 0, validated: false };
}
function extrasKm(mon) {
  const a = D.ymd(mon), b = D.ymd(D.addDays(mon, 7));
  return st().extras.filter((e) => e.date >= a && e.date < b).reduce((s, e) => s + (e.km || 0), 0);
}
function ensureStart() {
  if (!st().plan.start) D.update((s) => { s.plan.start = D.ymd(D.monday()); });
}
function ctx() {
  const runs = D.cleanRuns(), P = currentP();
  // Courses faites, jour par jour : km et « dure » (nom de fractionné, ou allure plus vive que le seuil).
  const done = {};
  for (const r of runs) {
    const k = r.start.slice(0, 10), o = done[k] || (done[k] = { km: 0, hard: false, trainer: true });
    o.km += r.distC / 1000;
    if (!r.trainer) o.trainer = false; // jour « tapis » seulement si toutes les courses du jour sont sur tapis
    if (!r.trainer && (D.HARD_NAME.test(r.name || '') || (r.distC >= 3000 && isFinite(P) && r.moving / r.distC * 1000 < P * 1.02))) o.hard = true;
  }
  // Ce qui était prévu ce jour-là au moment de courir (pas un nouveau calcul du plan).
  const plog = st().planLog || {};
  for (const [k, o] of Object.entries(done)) if (plog[k]) { o.planned = plog[k].kind; if (plog[k].kind === 'quality' && !o.trainer) o.hard = true; }
  // Corrections faites à la main sur une journée courue (type, km).
  for (const [k, f] of Object.entries(D.fixes(runs))) {
    const o = done[k] || (done[k] = { km: 0, hard: false });
    if (f.kind) o.trainer = false;
    if (f.km != null) o.km = f.km;
    if (f.kind) { o.hard = f.kind === 'quality'; o.long = f.kind === 'long'; }
  }
  return { done, P: currentP(), pain: D.recentPain(), painLog: D.painLog(), fatigue: D.recentFatigue(), longest30: D.longest30(runs), avg4: D.avg4(runs), doneDates: new Set([...runs.map((r) => r.start.slice(0, 10)), ...Object.keys(st().dayFix || {})]), today: D.ymd(new Date()) };
}
function week(mon = D.monday(), cfg) {
  ensureStart();
  const c = ctx();
  // Semaine suivante (prévisionnelle) : on tient compte des séances dures encore prévues la semaine en cours.
  if (D.ymd(mon) > D.ymd(D.monday())) {
    c.prev = {};
    const pw = week(D.addDays(mon, -7)).sessions, eve = D.ymd(D.addDays(mon, -1));
    for (const x of pw) if (x.kind !== 'easy' && (x.date > c.today || (x.date === c.today && !c.done[x.date]))) c.prev[x.date] = { long: x.kind === 'long' };
    c.prevRun = pw.some((x) => x.date === eve) || !!c.done[eve];
  }
  const wk = C.buildWeek(st(), mon, cfg || weekCfg(mon), c, extrasKm(mon));
  // Mémorise la séance prévue tant que le jour n'est pas couru : une fois faite, on affiche
  // ce qui était prévu à ce moment-là, pas un nouveau calcul (douleur notée après, etc.).
  if (!cfg) {
    const log = st().planLog || {}, upd = {};
    for (const x of wk.sessions) if ((x.date > c.today || (x.date === c.today && !c.done[x.date])) && (!log[x.date] || log[x.date].title !== x.title || JSON.stringify(log[x.date].zone) !== JSON.stringify(zoneOf(x)))) upd[x.date] = { title: x.title, km: x.km, kind: x.kind, zone: zoneOf(x), lzone: longZone(x) };
    if (Object.keys(upd).length) D.update((s) => { s.planLog = { ...(s.planLog || {}), ...upd }; });
  }
  // Jour couru : la séance affichée est celle qui était prévue ce matin-là.
  const plog = st().planLog || {};
  for (const x of wk.sessions) if (c.done[x.date] && x.date <= c.today && plog[x.date] && !x.mine) Object.assign(x, { title: plog[x.date].title, kind: plog[x.date].kind });
  return wk;
}
const kindColor = (s) => C.COLORS[s.kind === 'quality' ? (s.type >= 4 ? 'goal' : 'work') : s.kind];
function shapeBars(s) {
  const bars = [];
  for (const x of s.steps) {
    const n = Math.min(x.reps || 1, 16);
    const h = x.kind === 'rec' ? 30 : x.kind === 'warm' || x.kind === 'cool' || x.kind === 'easy' || x.kind === 'long' ? 45 : 100;
    const w = x.kind === 'warm' || x.kind === 'cool' ? 3 : x.kind === 'easy' || x.kind === 'long' ? 12 : 1;
    for (let i = 0; i < n; i++) bars.push({ h, w, c: C.COLORS[x.kind] || '#ccc' });
  }
  // entrelace travail / récup pour les fractionnés
  const work = s.steps.find((x) => x.reps && x.kind !== 'rec'), rec = s.steps.find((x) => x.kind === 'rec');
  if (work && rec) {
    const out = [{ h: 45, w: 3, c: C.COLORS.warm }];
    const n = Math.min(work.reps, 16);
    for (let i = 0; i < n; i++) { out.push({ h: 100, w: 1, c: C.COLORS[work.kind] }); if (i < n - 1) out.push({ h: 30, w: 1, c: C.COLORS.rec }); }
    out.push({ h: 45, w: 3, c: C.COLORS.cool });
    return out;
  }
  return bars;
}
const shapeHtml = (s) => '<div class="shape">' + shapeBars(s).map((b) => `<div style="flex:${b.w};height:${b.h}%;background:${b.c}"></div>`).join('') + '</div>';
const tagClass = (s) => s.kind === 'quality' ? 'pill hard' : s.kind === 'long' ? 'pill lake' : 'pill';
const sentMark = (s) => st().sent[s.key] ? ' ⌚' : '';

// Jauge en anneau : km faits sur l'objectif, km restants au centre.
function ring(done, goal, { dark = false, size = 104, label = 'faits' } = {}) {
  const r = 42, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, done / goal));
  const ok = done >= goal - 0.5, track = 'var(--ringtrack)';
  const col = ok ? 'var(--ringok)' : 'var(--ringcol)', ink = dark ? 'var(--onforest)' : 'var(--ink)';
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 100 100" role="img" aria-label="${D.fmtKm(done * 1000)} km ${label} sur ${goal}">
    <circle cx="50" cy="50" r="${r}" fill="none" style="stroke:${track}" stroke-width="9"/>
    <circle class="ringfg" cx="50" cy="50" r="${r}" fill="none" style="stroke:${col}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 50 50)"/>
    <text x="50" y="50" text-anchor="middle" font-family="Archivo,sans-serif" font-weight="800" font-size="24" fill="${ink}">${D.fmtKm(done * 1000, done < 10 ? 1 : 0)}</text>
    <text x="50" y="67" text-anchor="middle" font-size="11" fill="${dark ? 'var(--sub)' : 'var(--muted,#6B7069)'}">/ ${goal} km</text></svg>`;
}
const FOCUS = { '30/30': 'la vitesse, avec du 30/30', 'Côtes': 'la force, avec des côtes', '1 min et 400 m': 'la vitesse, sur 1 min et 400 m', 'Seuil': 'le seuil : tenir une allure soutenue longtemps', 'Allure 10 km': 'ton allure objectif sur 10 km', 'Allure 20 km': 'ton allure objectif sur 20 km' };
const blockText = (pr) => `En ce moment, on travaille ${FOCUS[pr.block] || pr.blockLabel.toLowerCase()}.`;
const blockWeek = (pr) => `Semaine ${pr.lvl + 1} sur 4 de ce bloc${pr.light ? ' : semaine plus légère pour récupérer' : ''}.`;

// ---------- paliers ----------
function palHtml() {
  const ms = D.milestones(), cur = ms.findIndex((m) => !m.done);
  return `<div class="card pal">${ms.map((m, i) => {
    const st8 = m.done ? 'done' : i === cur || (m.final && m.ready) ? 'cur' : 'next';
    const ref = m.via === 'run' ? m.best : m.pred, gap = ref != null ? Math.max(0, Math.round(ref - m.pace)) : null;
    const sub = m.done ? 'Atteint le ' + D.shortDate(D.parseYmd(m.done)) + (m.via === 'run' ? ' en course' : '')
      : m.final ? (m.ready ? 'Tu es prête : tente ton 10 km !' : '')
      : i === cur ? (m.via === 'run' ? `À valider en course${m.best != null ? ` · ton meilleur : ${D.fmtPace(m.best)}/km` : ''}` : (m.pred != null ? `Prédiction : ${D.fmtPace(m.pred)}/km · encore ${gap} s` : '')) : '';
    return `<div class="palrow ${st8}"><span class="palico">${m.done ? '✓' : m.final ? '🏁' : i + 1}</span><span style="flex:1"><b>${esc(m.label)}</b>${sub ? `<span class="d">${esc(sub)}</span>` : ''}${i === cur && ref != null ? `<span class="palbar"><i style="width:${Math.max(6, Math.min(100, 100 - (gap / 60) * 100))}%"></i></span>` : ''}</span></div>`;
  }).join('')}</div>`;
}
// Palier tout juste atteint : confettis et message en grand (une seule fois par palier).
function checkPaliers() {
  if (document.querySelector('.celebrate')) return;
  const seen = st().celebrated || {}, ms = D.milestones().filter((m) => m.done && !seen[m.id]);
  if (!ms.length) return;
  const recent = ms.filter((m) => m.done >= D.ymd(D.addDays(new Date(), -14)));
  D.update((s) => { s.celebrated = { ...(s.celebrated || {}) }; for (const m of ms) s.celebrated[m.id] = m.done; });
  const m = recent[recent.length - 1];
  if (m) celebrate(m);
}
function celebrate(m) {
  const el = document.createElement('div');
  el.className = 'celebrate';
  el.innerHTML = `<canvas></canvas><div class="celcard"><span class="pill lake" style="align-self:center">Palier atteint</span><h2>${esc(m.label)}</h2><p>${esc(m.msg)}</p><button class="btn" data-act="cel-close">Continuer</button></div>`;
  document.body.appendChild(el);
  el.addEventListener('click', (e) => { if (e.target.closest('[data-act=cel-close]')) el.remove(); });
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = el.querySelector('canvas'), cx = cv.getContext('2d'), W = cv.width = innerWidth, H = cv.height = innerHeight;
  const cols = ['#2EC4F0', '#3DDC97', '#FF7A2F', '#FFB547', '#EAF3F7'];
  const ps = Array.from({ length: 140 }, () => ({ x: Math.random() * W, y: -20 - Math.random() * H * 0.6, vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3, r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, w: 6 + Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
  const t0 = performance.now();
  (function frame(t) {
    if (!el.isConnected) return;
    cx.clearRect(0, 0, W, H);
    for (const p of ps) { p.x += p.vx; p.y += p.vy; p.r += p.vr; cx.save(); cx.translate(p.x, p.y); cx.rotate(p.r); cx.fillStyle = p.c; cx.fillRect(-p.w / 2, -p.w / 4, p.w, p.w / 2); cx.restore(); }
    if (t - t0 < 4500) requestAnimationFrame(frame); else cx.clearRect(0, 0, W, H);
  })(t0);
}

// ---------- écrans ----------
function dayEditor(wk, day) {
  const pr = wk.pr, cur = wk.sessions.find((x) => x.day === day);
  const opt = (t, i, title, sub, on) => `<button class="opt" data-act="set-day" data-d="${day}" data-t="${t}" data-v="${i}" aria-pressed="${on}"><span class="radio"></span><span style="flex:1"><span class="t">${esc(title)}</span><span class="d">${esc(sub)}</span></span></button>`;
  const same = (o) => cur && cur.title === o.title;
  const mine = st().customs || [];
  return `<div class="card" style="gap:8px"><b>Quelle séance ce jour-là ?</b>
    <span class="label" style="margin:0">Mes séances</span>
    ${mine.map((c, i) => { const x = C.custom(c, pr.pc); return `<div class="row" style="gap:6px">${opt('c', i, c.name, D.fmtDur(x.secs) + ' · ' + D.fmtKm(x.km * 1000) + ' km', cur && cur.type === 'custom' && cur.title === c.name).replace('class="opt"', 'class="opt" style="flex:1"')}<button class="mini" data-act="cw-edit" data-i="${i}" aria-label="Modifier ${esc(c.name)}">✎</button><button class="mini" data-act="cw-del" data-i="${i}" aria-label="Supprimer ${esc(c.name)}">🗑</button></div>`; }).join('')}
    ${ui.cw ? customForm(pr) : `<button class="btn ghost small" data-act="cw-new" data-d="${day}">+ Créer ma séance</button>`}
    <span class="label" style="margin:0">Fractionné du coach</span>
    ${pr.qual.map((o, i) => opt('q', i, o.title, D.fmtDur(o.secs) + ' · ' + D.fmtKm(o.km * 1000) + ' km' + (o.rec ? ' · conseillé' : ''), same(o))).join('')}
    <span class="label" style="margin:0">Sortie longue</span>
    ${pr.longs.map((o, i) => opt('l', i, o.title, D.fmtDur(o.secs) + (o.rec ? ' · conseillé' : ''), same(o))).join('')}
    <span class="label" style="margin:0">Footing</span>
    ${(() => { // Footing sur mesure : distance au km près, lignes droites en option (envoyées sur la montre).
      const km = ui.ezKm ?? (cur && cur.kind === 'easy' ? Math.round(cur.km) : 8), sOn = ui.ezS ?? !!(cur && cur.kind === 'easy' && /lignes droites/.test(cur.title));
      return `<div class="card" style="background:var(--card2);gap:10px;padding:12px"><div class="between"><button class="mini" data-act="ez-km" data-v="-1" aria-label="1 km de moins">−</button><b style="font-size:18px">Footing ${km} km</b><button class="mini" data-act="ez-km" data-v="1" aria-label="1 km de plus">+</button></div>
        <button class="opt" data-act="ez-s" aria-pressed="${sOn}" style="background:var(--card)"><span class="radio"></span><span class="t" style="flex:1">+ 5 lignes droites</span></button>
        <button class="btn small" data-act="set-day" data-d="${day}" data-t="e" data-v="${km}" data-s="${sOn ? 1 : 0}">Choisir ce footing</button></div>`; })()}
    ${opt('r', 0, 'Repos', 'Pas de course ce jour-là', !cur)}
    <span class="muted small">Les autres jours ne bougent pas. Pour tout recalculer (jours, volume), passe par Planifier.</span></div>`;
}

// Formulaire « Créer ma séance » : échauffement, N × effort à une allure, récup, retour au calme.
function customForm(pr) {
  const c = ui.cw;
  const num = (id, label, v, step = 1) => `<label class="field">${label}<input id="${id}" type="number" inputmode="decimal" min="0" step="${step}" value="${esc(String(v ?? ''))}"></label>`;
  const sel = (id, label, v, opts) => `<label class="field">${label}<select id="${id}">${Object.entries(opts).map(([k, t]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const prev = C.custom(c, pr.pc);
  return `<div class="card" style="gap:10px;background:#F2F5EF">
    <label class="field">Nom<input id="cw-name" value="${esc(c.name || '')}" placeholder="Ex. 6 × 400 m au parc"></label>
    <div class="grid2">${num('cw-warm', 'Échauffement (min)', c.warm)}${num('cw-cool', 'Retour au calme (min)', c.cool)}</div>
    <div class="grid2">${num('cw-reps', 'Répétitions', c.reps)}${num('cw-val', 'Effort', c.val, 'any')}</div>
    <div class="grid2">${sel('cw-unit', 'Unité', c.unit, { min: 'minutes', s: 'secondes', m: 'mètres', km: 'km' })}${sel('cw-pace', 'Allure', c.pace, C.CUSTOM_PACES)}</div>
    ${num('cw-rec', 'Récup entre les répétitions (s)', c.rec)}
    <span class="muted small">Aperçu : ${esc(prev.steps.map((x) => x.t).join(' · '))} — ${D.fmtDur(prev.secs)}, ${D.fmtKm(prev.km * 1000)} km. Les allures se calent sur ta forme et partent sur ta montre.</span>
    <div class="grid2"><button class="btn ghost small" data-act="cw-cancel">Annuler</button><button class="btn small" data-act="cw-save">Enregistrer</button></div></div>`;
}
function readCw() {
  const g = (id) => document.getElementById(id)?.value;
  const n = (id) => { const v = parseFloat(String(g(id) || '').replace(',', '.')); return isFinite(v) && v >= 0 ? v : 0; };
  Object.assign(ui.cw, { name: (g('cw-name') || '').trim(), warm: n('cw-warm'), cool: n('cw-cool'), reps: Math.max(1, Math.round(n('cw-reps'))), val: n('cw-val') || 1, unit: g('cw-unit'), pace: g('cw-pace'), rec: n('cw-rec') });
}

// Détail des km comptés cette semaine : chaque course, sa source, et les doublons écartés.
function kmDetail(mon, runs) {
  const a = D.ymd(mon), b = D.ymd(D.addDays(mon, 7)), inW = (r) => r.start.slice(0, 10) >= a && r.start.slice(0, 10) < b;
  const kept = new Map(runs.filter(inW).map((r) => [r.id, r]));
  const all = D.runs().filter(inW);
  const { factor } = D.calibration();
  const src = (r) => r.device === 'phone' ? 'téléphone' : 'Garmin';
  const line = (r) => { const k = kept.get(r.id);
    return `<div class="kmrow ${k ? '' : 'off'}"><span>${esc(D.dayLabel(D.parseYmd(r.start.slice(0, 10))))}</span><span style="flex:1">${esc(r.name || 'Course')} <span class="sub">· ${src(r)}${r.trainer ? ', tapis' : ''}</span></span><b>${k ? D.fmtKm(k.distC) + ' km' : 'doublon'}</b></div>`
      + (k && r.device === 'phone' && factor > 1.001 ? `<div class="kmrow sub" style="padding-top:0">mesuré ${D.fmtKm(r.distance)} km par le téléphone, ramené à l’échelle Garmin (−${Math.round((1 - 1 / factor) * 100)} %)</div>` : '');
  };
  const ex = st().extras.filter((e) => e.date >= a && e.date < b && e.km);
  return `<div class="kmdetail"><b>Ce qui compte cette semaine</b>
    ${all.map(line).join('') || '<span class="sub">Aucune course trouvée pour l’instant.</span>'}
    ${Object.entries(D.fixes()).filter(([k, f]) => k >= a && k < b && f.km != null).map(([k, f]) => `<div class="kmrow"><span>${esc(D.dayLabel(D.parseYmd(k)))}</span><span style="flex:1">Total corrigé par toi <span class="sub">· remplace les courses de ce jour</span></span><b>${D.fmtKm(f.km * 1000)} km</b></div>`).join('')}
    ${ex.map((e) => `<div class="kmrow"><span>${esc(D.dayLabel(D.parseYmd(e.date)))}</span><span style="flex:1">${esc(e.type)} <span class="sub">· ajoutée par toi</span></span><b>${D.fmtKm(e.km * 1000)} km</b></div>`).join('')}
    <span class="sub">Une course qui manque ? ${st().icu ? `Dernière synchro intervals.icu : ${st().lastSync ? esc(new Date(st().lastSync).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })) : 'jamais'}.` : 'Relie intervals.icu dans Données.'}</span>
    ${st().icu ? '<button class="btn small" data-act="sync-now">Synchroniser maintenant</button>' : ''}</div>`;
}

// Messages du coach comme des notifications : balayer vers la gauche (ou ×) pour les effacer.
// Une note effacée ne revient pas cette semaine, sauf si son texte change.
const noteKey = (mon, n) => D.ymd(mon) + '|' + n;
function notesHtml(notes, mon) {
  const gone = st().dismissed || {};
  return notes.filter((n) => !/^Il manque/.test(n) && !gone[noteKey(mon, n)]).map((n) => `<div class="note swipe ${/Douleur|chargée|Attention/.test(n) ? 'warn' : 'info'}" data-note="${esc(noteKey(mon, n))}"><span style="flex:1">${esc(n)}</span><button class="nx" data-act="dismiss" aria-label="Effacer ce message">×</button></div>`).join('');
}
function dismissNote(el) {
  const k = el.dataset.note;
  el.style.transition = 'transform .2s, opacity .2s'; el.style.transform = 'translateX(-110%)'; el.style.opacity = '0';
  setTimeout(() => { D.update((s) => { s.dismissed = s.dismissed || {}; s.dismissed[k] = true;
    const lim = D.ymd(D.addDays(D.monday(), -28)); for (const x of Object.keys(s.dismissed)) if (x.slice(0, 10) < lim) delete s.dismissed[x]; }); render(); }, 200);
}
let sw = null;
$view.addEventListener('pointerdown', (e) => { const el = e.target.closest('.note.swipe'); if (el && !e.target.closest('button')) sw = { el, x: e.clientX, y: e.clientY, on: false }; });
$view.addEventListener('pointermove', (e) => {
  if (!sw) return;
  const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (!sw.on) { if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; } if (Math.abs(dx) < 10) return; sw.on = true; }
  sw.el.style.transition = 'none'; sw.el.style.transform = `translateX(${Math.min(0, dx)}px)`; sw.el.style.opacity = String(Math.max(0.3, 1 + Math.min(0, dx) / 300));
});
const endSwipe = (e) => {
  if (!sw) return; const s0 = sw; sw = null;
  if (!s0.on) return;
  if (e.type === 'pointerup' && e.clientX - s0.x < -80) dismissNote(s0.el);
  else { s0.el.style.transition = 'transform .2s, opacity .2s'; s0.el.style.transform = ''; s0.el.style.opacity = ''; }
};
$view.addEventListener('pointerup', endSwipe);
$view.addEventListener('pointercancel', endSwipe);

// Zone d'allure de la partie tranquille d'une sortie longue (celle envoyée sur la montre, ±5 %).
function longZone(s) {
  const w = (s.steps || []).find((x) => x.kind === 'long' && x.pace);
  return w ? [Math.round(w.pace * 0.95), Math.round(w.pace * 1.05)] : null;
}
// Bilan d'une sortie longue : allure et FC km par km, avec la zone visée le jour J.
function longHtml(date, dd, planned) {
  const run = dd.runs.find((r) => String(r.id).startsWith('icu:'));
  if (!run) return '';
  const sp = (st().splits || {})[run.id];
  if (!sp) {
    if (st().icu && !ui.splitLoad?.[run.id]) { ui.splitLoad = { ...(ui.splitLoad || {}), [run.id]: true }; I.kmSplits(run.id).then(() => render()).catch(() => {}); }
    return st().icu ? '<span class="muted small">Chargement du bilan…</span>' : '';
  }
  const full = sp.filter((x) => !x.part && x.secs > 0);
  if (full.length < 3) return '';
  const pace = full.map((x) => x.secs / x.dist * 1000), hr = full.map((x) => x.hr);
  const lz = ((st().planLog || {})[date] || {}).lzone || (planned && planned.kind === 'long' ? longZone(planned) : null) || (() => { const P = currentP(); return [Math.round(P * 1.15 * 0.95), Math.round(P * 1.15 * 1.05)]; })();
  const [lo, hi] = lz, ceil = D.easyCeil(), hard = Math.round(D.hrMax().value * 0.85);
  const f = (v) => D.fmtPace(v);
  const tot = full.reduce((t, x) => t + x.secs, 0), dist = full.reduce((t, x) => t + x.dist, 0);
  const hrs = hr.filter(Boolean), avgHr = hrs.length ? Math.round(hrs.reduce((a, b) => a + b) / hrs.length) : null;
  const step = 15, mn = Math.floor(Math.min(...pace, lo) / step) * step - step, mx = Math.ceil(Math.max(...pace, hi) / step) * step;
  const H = (v) => Math.max(4, Math.round((mx - v) / (mx - mn) * 100));
  const ticks = []; for (let v = mn + step; v <= mx; v += step) ticks.push(v);
  const inZ = pace.filter((p) => p >= lo && p <= hi).length;
  const bars = pace.map((p) => `<div class="b" style="height:${H(p)}%;background:${zcol(p, lo, hi)}"></div>`).join('');
  const xs = full.map((x) => `<span>${x.km}</span>`).join('');
  let hrHtml = '';
  if (hrs.length >= 3) {
    const hMin = Math.floor(Math.min(...hrs, ceil) / 10) * 10 - 10, hMax = Math.ceil(Math.max(...hrs, ceil) / 10) * 10;
    const Y = (v) => 70 - (v - hMin) / (hMax - hMin) * 70;
    const pts = hr.map((v, i) => v ? `${((i + 0.5) / hr.length * 300).toFixed(1)},${Y(v).toFixed(1)}` : '').filter(Boolean).join(' ');
    const hT = []; for (let v = hMin; v <= hMax; v += 10) hT.push(v);
    const z0 = Math.round(hrs.filter((v) => v < ceil).length / hrs.length * 100), z2 = Math.round(hrs.filter((v) => v >= hard).length / hrs.length * 100), z1 = 100 - z0 - z2;
    const third = Math.max(1, Math.floor(hr.length / 3)), a = hr.slice(0, third).filter(Boolean), c = hr.slice(-third).filter(Boolean);
    const drift = a.length && c.length ? Math.round(c.reduce((x, y) => x + y) / c.length - a.reduce((x, y) => x + y) / a.length) : 0;
    const pa = pace.slice(0, third), pc_ = pace.slice(-third), pDiff = pc_.reduce((x, y) => x + y) / pc_.length - pa.reduce((x, y) => x + y) / pa.length;
    const driftTxt = drift >= 5 && pDiff > -10 ? `FC +${drift} bpm entre le début et la fin à allure stable : ${drift >= 10 ? 'de la dérive, signe de fatigue ou de chaleur' : 'un peu de dérive, normal sur une longue'}.` : drift >= 5 ? `FC +${drift} bpm sur la fin, mais tu as accéléré : c'est logique.` : 'FC stable du début à la fin : belle endurance.';
    hrHtml = `<div class="between" style="margin-top:4px"><b class="small">Fréquence cardiaque</b><span class="pill ${z0 >= 70 ? '' : 'hard'}">${z0} % sous ${ceil}</span></div>
      <div class="chart"><div class="yax">${hT.map((v) => `<span style="top:${Y(v) / 70 * 100}%">${v}</span>`).join('')}</div>
      <svg class="hrline" viewBox="0 0 300 70" preserveAspectRatio="none">${hT.map((v) => `<line x1="0" x2="300" y1="${Y(v)}" y2="${Y(v)}" stroke="rgba(0,0,0,.06)"/>`).join('')}<rect x="0" y="${Y(ceil)}" width="300" height="${70 - Y(ceil)}" fill="rgba(123,198,164,.22)"/><line x1="0" x2="300" y1="${Y(ceil)}" y2="${Y(ceil)}" stroke="#1E4D3B" stroke-dasharray="4 3"/><polyline points="${pts}" fill="none" stroke="#C2410C" stroke-width="2.5" stroke-linejoin="round"/></svg>
      <div class="xax">${xs}</div></div>
      <span class="muted small" style="text-align:center">km · bpm · pointillé : ta limite facile ${ceil} bpm</span>
      <div class="zones"><div style="width:${z0}%;background:#7BC6A4"></div><div style="width:${z1}%;background:#E2A13B"></div><div style="width:${z2}%;background:#FF6B4A"></div></div>
      <div class="zl"><span><i style="background:#7BC6A4"></i>facile &lt;${ceil} · ${z0} %</span><span><i style="background:#E2A13B"></i>soutenu · ${z1} %</span><span><i style="background:#FF6B4A"></i>dur · ${z2} %</span></div>
      <span class="muted small">${driftTxt}</span>`;
  }
  return `<div class="lz"><div class="sum"><div><b>${f(tot / dist * 1000)}/km</b>allure moyenne</div><div><b>${avgHr ? avgHr + ' bpm' : '–'}</b>FC moyenne</div></div>
    <div class="between"><b class="small">Allure km par km</b><span class="pill ${inZ / pace.length >= 0.7 ? '' : 'hard'}">${inZ}/${pace.length} km dans la zone</span></div>
    <div class="chart"><div class="yax">${ticks.map((v) => `<span style="top:${100 - H(v)}%">${f(v)}</span>`).join('')}</div>
    <div class="kmbars">${ticks.map((v) => `<div class="grid" style="top:${100 - H(v)}%"></div>`).join('')}<div class="band" style="top:${100 - H(lo)}%;bottom:${H(hi)}%"></div>${bars}</div>
    <div class="xax">${xs}</div></div>
    <span class="muted small" style="text-align:center">km · zone visée ${f(lo)}–${f(hi)}/km</span>${hrHtml}</div>`;
}

// Clé du ressenti déjà noté pour ce jour (quelle que soit la façon dont il a été noté), sinon null.
function fbOn(date) { return Object.entries(st().feedback).find(([, v]) => v && v.date === date)?.[0] || null; }
// Couleur d'une barre par rapport à la zone : vert dedans, orange un peu à côté (≤ 4 %), rouge au-delà.
function zcol(p, lo, hi) { const off = p < lo ? (lo - p) / lo : p > hi ? (p - hi) / hi : 0; return off === 0 ? 'var(--zok)' : off <= 0.04 ? 'var(--zmid)' : 'var(--zbad)'; }
// Zone d'allure visée sur les fractions (la même que celle envoyée sur la montre).
function zoneOf(s) {
  const w = (s.steps || []).find((x) => ['work', 'tempo', 'goal'].includes(x.kind) && x.pace);
  if (!w) return null;
  const tol = w.kind === 'goal' ? 0.015 : 0.03;
  return [Math.round(w.pace * (1 - (C.shortRep(w) ? C.SHORT_TOL[0] : tol))), Math.round(w.pace * (1 + (C.shortRep(w) ? C.SHORT_TOL[1] : tol))), w.t, w.dist != null ? null : w.secs || null, w.dist ?? null, Math.round(w.pace)];
}
// Objectif 30/30 en vigueur à une date (historique de ses choix), 0 si inconnu.
function q30At(date) { const h = (st().q30hist || []).filter((x) => x.d <= date); return h.length ? h[h.length - 1].v : 0; }
// Allure de chaque fraction, comparée à la zone visée.
function fracHtml(date, dd, planned) {
  // Plusieurs enregistrements ce jour-là (ex. fractionné puis récup ajoutée) : on prend le fractionné,
  // c'est-à-dire celui au nom de séance dure, sinon le plus long.
  const icu = dd.runs.filter((r) => String(r.id).startsWith('icu:') && !r.trainer);
  if (!icu.length) return `<div class="fracs"><b>Mes fractions</b><span class="muted small">${dd.runs.length ? 'Cette course vient de ton téléphone (export Strava), pas de la montre : pas de détail des fractions.' : 'Aucune course enregistrée par la montre ce jour-là.'}${st().icu ? '' : ' Relie intervals.icu dans Données.'}</span></div>`;
  let zone = ((st().planLog || {})[date] || {}).zone || (planned ? zoneOf(planned) : null);
  const byLen = (x, ref) => ref.dist ? Math.abs(x.dist - ref.dist) <= ref.dist * 0.2 : Math.abs(x.secs - ref.secs) <= ref.secs * 0.25;
  const zref = zone && (zone[3] || zone[4]) ? { secs: zone[3], dist: zone[4] } : null;
  // Plusieurs enregistrements ce jour-là (échauffement enregistré à part, séance relancée, récup…) :
  // on charge les circuits de chacun et on garde celui qui contient le plus de fractions.
  const allF = st().fractions || {};
  const todo = icu.filter((r) => !allF[r.id] || allF[r.id].v !== 5); // v5 : circuits + trace seconde par seconde
  if (todo.length) {
    for (const r of todo) if (st().icu && !ui.fracLoad?.[r.id]) {
      ui.fracLoad = { ...(ui.fracLoad || {}), [r.id]: true };
      I.fractions(r.id).then(() => render()).catch((err) => { ui.fracErr = { ...(ui.fracErr || {}), [r.id]: err.message }; render(); });
    }
    const err = todo.map((r) => (ui.fracErr || {})[r.id]).find(Boolean);
    if (err) return `<div class="fracs"><b>Mes fractions</b><span class="muted small">Impossible de les récupérer : ${esc(err)}</span><button class="mini" data-act="frac-reload" data-id="${esc(todo[0].id)}">Réessayer</button></div>`;
    return st().icu ? '<span class="muted small">Chargement de tes fractions…</span>' : '';
  }
  // Score : fractions de la bonne durée ET à peu près à l'allure visée (un échauffement lancé avec la
  // séance a aussi des circuits de 30 s, mais au trot). Sans zone : la série la plus rapide l'emporte.
  const lim = zone && zone[1] ? zone[1] * 1.12 : (currentP() || 400) * 1.08;
  const fast = (x) => x.secs / x.dist * 1000 <= lim;
  // Liste utilisée : les passages rapides de la trace s'il y en a au moins 3 de la durée prévue
  // (± 50 %), sinon les circuits.
  const segOk = (x, ref) => ref.dist ? Math.abs(x.dist - ref.dist) <= ref.dist * 0.5 : Math.abs(x.secs - ref.secs) <= ref.secs * 0.5;
  // Circuits de la montre d'abord : quand elle a bien coupé chaque fraction (au moins 6 circuits de la
  // durée prévue à 3 s près, à allure d'effort), ce sont les chiffres Garmin, les plus réguliers. La trace GPS
  // seconde par seconde ne sert que si la séance a été lancée sans circuits (ex. relancée en route).
  // Séance « N × 30 s / 30 s » courue avec la montre : les étapes durent exactement le temps prévu.
  // intervals.icu ne renvoie pas toujours les vrais circuits (il redécoupe selon la vitesse : 21 à 40 s
  // le 29/12) ; on lit alors la trace sur la grille exacte des étapes, comme la montre.
  const plan = (r) => { const m = /(\d+)\s*[×x]\s*(\d+)\s*s\b(?:.*?(\d+)\s*s\s*(?:de\s*)?(?:trot|récup))?/i.exec((((st().planLog || {})[date] || {}).title || '') + ' ' + (r.name || '')); return m ? { n: +m[1], w: +m[2], rec: +(m[3] || m[2]) } : null; };
  const watchLaps = (F, pl) => { const sh = (F.list || []).filter((x) => x.secs < 3 * pl.w + 10); const ok = sh.filter((x) => Math.abs(x.secs - pl.w) <= 2 || Math.abs(x.secs - pl.rec) <= 2); return sh.length && ok.length >= sh.length * 0.8; };
  const gridOf = (F, pl) => {
    const d = F.d1, L = F.list || [];
    if (!d || d.length < 60) return null;
    let t = 0, i = 0;
    while (i < L.length && L[i].secs >= 3 * pl.w + 10) { t += L[i].secs; i++; } // échauffement (fin par Lap)
    if (!i || i === L.length) return null;
    const per = pl.w + pl.rec, at = (x) => d[Math.max(0, Math.min(d.length - 1, x))];
    // Calage fin (± 12 s) : la grille où les efforts sont les plus rapides par rapport aux trots.
    let best = t, bs = -Infinity;
    for (let o = -12; o <= 12; o++) { let sc = 0; for (let k = 0; k < pl.n; k++) { const a = t + o + k * per; sc += (at(a + pl.w) - at(a)) - (at(a + per) - at(a + pl.w)); } if (sc > bs) { bs = sc; best = t + o; } }
    if (best + pl.n * per > d.length + 5) return null;
    return Array.from({ length: pl.n }, (_, k) => { const a = best + k * per; return { secs: pl.w, dist: at(a + pl.w) - at(a), type: 'WORK' }; }).filter((x) => x.dist > 0);
  };
  const listOf = (r) => { const F = allF[r.id], pl = zref && zref.secs && !zref.dist ? plan(r) : null;
    if (pl && pl.w === zref.secs && !watchLaps(F, pl)) { const g = gridOf(F, pl); if (g && g.length >= 3) return { list: g, seg: true, grid: true }; }
    if (zref && (F.list || []).filter((x) => (zref.dist ? byLen(x, zref) : Math.abs(x.secs - zref.secs) <= 3) && x.secs / x.dist * 1000 <= lim).length >= 6 && (!pl || watchLaps(F, pl))) return { list: F.list, seg: false }; const sg = F.d1 && F.d1.length > 30 ? D.fastSegments(F.d1.map((_, i) => i), F.d1, zref && zref.secs && !zref.dist ? zref.secs : 0) : []; if (sg.length >= 3) { const ref = zref || { secs: sg.slice().sort((a, b) => a.secs - b.secs)[sg.length >> 1].secs }; const m = sg.filter((x) => segOk(x, ref)); if (m.length >= 3) return { list: m.map((x) => ({ ...x, secs: ref.secs && !ref.dist ? x.secs : x.secs })), seg: true }; } return { list: F.list, seg: false }; };
  const repsOf = (r) => { const L = listOf(r); if (L.seg) return L.list; const l = L.list; if (!l.length) return []; const ref = zref || { secs: l.map((x) => ({ x, n: l.filter((y) => byLen(y, { secs: x.secs })).length })).sort((a, b) => b.n - a.n)[0].x.secs }; return l.filter((x) => byLen(x, ref)); };
  const nReps = (r) => repsOf(r).filter(fast).length;
  const medP = (r) => { const p = repsOf(r).map((x) => x.secs / x.dist * 1000).sort((a, b) => a - b); return p.length ? p[p.length >> 1] : 1e9; };
  const hard = (r) => (D.HARD_NAME.test(r.name || '') ? 1 : 0);
  const run = icu.slice().sort((a, b) => nReps(b) - nReps(a) || medP(a) - medP(b) || hard(b) - hard(a) || b.speed - a.speed)[0];
  const LR = listOf(run), f = { ...allF[run.id], list: LR.list };
  if (!f.list.length) return `<div class="fracs"><b>Mes fractions</b><span class="muted small">intervals.icu n’a pas trouvé de fractions dans cette course (pas de circuits enregistrés par la montre).</span><button class="mini" data-act="frac-reload" data-id="${esc(run.id)}">Réessayer</button></div>`;
  // Seulement les vraies fractions : celles de la durée (ou distance) prévue, ou à défaut le groupe
  // de durées le plus fréquent. Échauffement, trot et récup sont écartés.
  let ref = zone && (zone[3] || zone[4]) ? { secs: zone[3], dist: zone[4] } : null;
  if (!ref) { const best = f.list.map((x) => ({ x, n: f.list.filter((y) => byLen(y, { secs: x.secs })).length })).sort((a, b) => b.n - a.n)[0]; ref = { secs: best.x.secs }; }
  const cand = LR.seg ? f.list : f.list.filter((x) => byLen(x, ref));
  // D'abord les circuits qu'intervals.icu classe en effort ; ceux classés autrement ne reviennent
  // que s'ils sont aussi rapides que les fractions (ex. 6e et 8e fractions classées « récup »).
  const isWork = (x) => !x.type || x.type === 'WORK';
  let reps = cand.some(isWork) ? cand.filter(isWork) : cand;
  // Mode « Intervalles » de la montre : le trot peut avoir la même durée que l'effort. On sépare
  // les deux groupes par l'allure (le plus grand écart) et on ne garde que les rapides.
  if (reps.length > 2 && !LR.grid) {
    // Deux groupes par l'allure (k-moyennes à 2 groupes), on garde le plus rapide s'ils sont bien distincts.
    const pz = (x) => x.secs / x.dist * 1000, ps = reps.map(pz);
    let c1 = Math.min(...ps), c2 = Math.max(...ps);
    for (let it = 0; it < 20; it++) {
      const a = ps.filter((p) => Math.abs(p - c1) <= Math.abs(p - c2)), b = ps.filter((p) => Math.abs(p - c1) > Math.abs(p - c2));
      if (!a.length || !b.length) break;
      c1 = a.reduce((t, p) => t + p, 0) / a.length; c2 = b.reduce((t, p) => t + p, 0) / b.length;
    }
    if (c2 - c1 > c1 * 0.2) reps = reps.filter((x) => Math.abs(pz(x) - c1) <= Math.abs(pz(x) - c2));
  }
  if (reps.length && reps.length < cand.length) {
    const pz = (x) => x.secs / x.dist * 1000, slow = Math.max(...reps.map(pz));
    const mean = reps.reduce((t, x) => t + pz(x), 0) / reps.length, trot = Math.max(...cand.filter((x) => !isWork(x)).map(pz));
    reps = cand.filter((x) => reps.includes(x) || (!isWork(x) && (pz(x) <= slow * 1.02 || pz(x) - mean < trot - pz(x))));
  }
  if (!reps.length) return '';
  // Pas de séance envoyée ce jour-là : on reprend l'allure que le coach donnerait aujourd'hui pour ce format.
  let guessed = false;
  if (!zone && currentP()) {
    const pc = C.paces(currentP(), st().goals.pace10, st().goals.pace20, q30At(date) || st().goals.q30);
    const len = ref.dist ? ref.dist / pc.i1 * 1000 : ref.secs;
    const pz = len <= 45 ? pc.vma : len <= 150 ? pc.i1 : len <= 360 ? pc.p1k : pc.seuil;
    zone = [Math.round(pz * (len <= 60 ? 1 - C.SHORT_TOL[0] : 0.97)), Math.round(pz * (len <= 60 ? 1 + C.SHORT_TOL[1] : 1.03)), '', null, null, Math.round(pz)]; guessed = true;
  }
  // Zones mémorisées avant l'élargissement des fractions courtes : même marge côté rapide.
  if (zone && !guessed && ref.secs && ref.secs <= 60 && zone[5]) zone = [Math.round(zone[5] * (1 - C.SHORT_TOL[0])), Math.round(zone[5] * (1 + C.SHORT_TOL[1])), ...zone.slice(2)];
  // 30/30 : toujours l'objectif en vigueur le jour de la séance (pas celui d'aujourd'hui).
  const qa = q30At(date);
  if (zone && qa && !ref.dist && ref.secs && ref.secs <= 45) zone = [Math.round(qa * (1 - C.SHORT_TOL[0])), Math.round(qa * (1 + C.SHORT_TOL[1])), zone[2], zone[3], zone[4], qa];
  const pace = reps.map((x) => x.secs / x.dist * 1000);
  const srt = [...pace].sort((a, b) => a - b), med = srt.length % 2 ? srt[(srt.length - 1) / 2] : (srt[srt.length / 2 - 1] + srt[srt.length / 2]) / 2;
  const sd = Math.sqrt(pace.reduce((t, p) => t + (p - med) ** 2, 0) / pace.length);
  const [lo, hi] = zone || [null, null], target = zone ? (zone[5] || Math.round((zone[0] + zone[1]) / 2)) : null;
  const all = [...pace, ...(zone ? [lo, hi] : [])], span = Math.max(...all) - Math.min(...all);
  const step = span <= 45 ? 15 : span <= 90 ? 30 : 60;
  const mn = Math.floor(Math.min(...all) / step) * step - step, mx = Math.ceil(Math.max(...all) / step) * step;
  const H = (v) => Math.max(4, Math.round((mx - v) / (mx - mn) * 100));
  const ticks = []; for (let v = mn + step; v <= mx; v += step) ticks.push(v);
  const inZ = zone ? pace.filter((p) => p >= lo && p <= hi).length : 0;
  // Résultat d'un 30/30 retenu pour faire évoluer l'objectif (proposé à Maé, jamais appliqué seul).
  if (zone && !guessed && !ref.dist && ref.secs && ref.secs <= 45 && reps.length >= 6) {
    const r = { med: Math.round(med), target: Math.round(target), n: reps.length }, old = (st().q30res || {})[date];
    if (!old || old.med !== r.med || old.target !== r.target || old.n !== r.n) D.update((s) => { s.q30res = { ...(s.q30res || {}), [date]: r }; });
  }
  const lenTxt = ref.dist ? (ref.dist >= 1000 ? D.fmtKm(ref.dist) + ' km' : Math.round(ref.dist) + ' m') : Math.round(ref.secs) + ' s';
  return `<div class="lz"><div class="sum"><div><b>${D.fmtPace(med)}/km</b>${zone ? `objectif : ${D.fmtPace(target)}` : 'ta médiane'}</div><div><b>± ${Math.round(sd)} s</b>régularité</div></div>
    <div class="between"><b class="small">Tes ${reps.length} × ${lenTxt}</b>${zone ? `<span class="pill ${inZ / reps.length >= 0.7 ? '' : 'hard'}">${inZ}/${reps.length} dans la zone</span>` : ''}</div>
    <div class="chart"><div class="yax">${ticks.map((v) => `<span style="top:${100 - H(v)}%">${D.fmtPace(v)}</span>`).join('')}</div>
    <div class="kmbars" style="height:110px">${ticks.map((v) => `<div class="grid" style="top:${100 - H(v)}%"></div>`).join('')}${zone ? `<div class="band" style="top:${100 - H(lo)}%;bottom:${H(hi)}%"></div>` : ''}
    ${pace.map((p) => `<div class="b" style="height:${H(p)}%;background:${zone ? zcol(p, lo, hi) : 'var(--bar)'}"></div>`).join('')}</div>
    <div class="xax">${pace.map((_, i) => `<span>${i + 1}</span>`).join('')}</div></div>
    <button class="mini" style="align-self:flex-end" data-act="frac-reload" data-id="${esc(run.id)}">Actualiser</button></div>`;
}

// Évolution de l'objectif 30/30 d'après les 2 derniers 30/30 courus depuis la dernière décision.
// Toujours une petite marche (5 ou 10 s), jamais plus vite que ta dernière médiane, et seulement
// proposée : rien ne change sans « Accepter ».
function q30Prop() {
  const cur = Math.round(st().goals.q30 || 0);
  if (!cur) return null;
  const res = Object.entries(st().q30res || {}).filter(([d]) => d > (st().q30dec || '')).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-2);
  if (res.length < 2) return null;
  const last = res[1][1].med;
  let to = null;
  if (res.every(([, r]) => r.med <= r.target - 5)) to = Math.max(cur - (last <= cur - 10 ? 10 : 5), Math.ceil(last / 5) * 5);
  else if (res.every(([, r]) => r.med >= r.target * (1 + C.SHORT_TOL[1]) + 3)) to = cur + 5;
  if (to == null || to === cur || (to < cur && last > cur)) return null;
  return { from: cur, to, upTo: res[1][0], meds: res.map(([, r]) => r.med) };
}
// Niveau 10 km stable (01/01/2027) : nouveau niveau PROPOSÉ, jamais appliqué seul, au plus une fois par 7 jours.
// Plus rapide : une course continue récente (ou un test) donne une estimation plus rapide d'au moins 5 s/km
// (marche de 10 s/km au plus). Plus lent : aucune course depuis 21 jours (+10 s/km).
function ensureLevel() {
  if (st().level && st().level.hist && st().level.hist.length) return;
  const r = D.rawPredictions();
  if (r) D.update((s) => { s.level = { hist: [{ d: D.ymd(new Date()), P: Math.round(r.targets[10000].pace * 10) / 10 }] }; });
}
function levelProp() {
  const L = st().level, cur = D.levelAt();
  if (!L || cur == null) return null;
  const today = D.ymd(new Date()), last = L.dec || L.hist[L.hist.length - 1].d;
  if (D.ymd(D.addDays(D.parseYmd(last), 7)) > today) return null;
  const runs = D.cleanRuns(), raw = D.rawPredictions(new Date(), runs);
  if (raw && raw.used.some((a) => a.start.slice(0, 10) > last)) {
    const rp = raw.targets[10000].pace;
    if (rp <= cur - 5) return { from: cur, to: Math.round(Math.max(rp, cur - 10)), why: 'D’après ta course du ' + (() => { const d = raw.used.map((a) => a.start.slice(0, 10)).filter((x) => x > last).sort().pop(); return d.slice(8, 10) + '/' + d.slice(5, 7); })() };
  }
  const lastRun = runs.filter((r) => !r.trainer).map((r) => r.start.slice(0, 10)).sort().pop();
  if (lastRun && D.ymd(D.addDays(D.parseYmd(lastRun), 21)) <= today) return { from: cur, to: Math.round(cur + 10), why: 'Pas de course depuis 3 semaines' };
  return null;
}
function levelPropHtml() {
  const p = levelProp();
  if (!p) return '';
  return `<div class="card" id="levelprop" style="gap:10px"><div class="between"><b>📈 Niveau 10 km</b><span class="big" style="font-size:20px">${D.fmtPace(p.from)} → ${D.fmtPace(p.to)}</span></div>
    <span class="muted small">${esc(p.why)}</span>
    <div class="row" style="gap:8px"><button class="btn" style="flex:1" data-act="lvl-ok">Accepter</button><button class="btn ghost" style="flex:1" data-act="lvl-no">Refuser</button></div></div>`;
}
function q30PropHtml() {
  const p = q30Prop();
  if (!p) return '';
  return `<div class="card" id="q30prop" style="gap:10px"><div class="between"><b>🎯 Objectif 30/30</b><span class="big" style="font-size:20px">${D.fmtPace(p.from)} → ${D.fmtPace(p.to)}</span></div>
    <span class="muted small">Tes 2 derniers 30/30 : ${p.meds.map((m) => D.fmtPace(m)).join(' et ')}/km</span>
    <div class="row" style="gap:8px"><button class="btn" style="flex:1" data-act="q30-ok">Accepter</button><button class="btn ghost" style="flex:1" data-act="q30-no">Refuser</button></div></div>`;
}

// Titre de la séance telle qu'elle était prévue avant d'être courue (sinon rien plutôt qu'un faux titre).
function planTitle(date, planned) {
  const log = (st().planLog || {})[date];
  if (log) return log.title;
  const sent = planned && Object.values(st().sent).find((v) => v.date === date && v.title);
  return sent ? sent.title : planned && planned.kind !== 'long' ? planned.title : '';
}
// Journée courue : ce qui a été fait, modifiable (type de séance et km).
function doneCard(date, dd, planned) {
  const auto = dd.runs.some((r) => D.HARD_NAME.test(r.name || '')) ? 'quality' : dd.km >= 12 ? 'long' : null;
  const kind = dd.kind || auto || (planned ? planned.kind : null) || ((st().planLog || {})[date] || {}).kind || null;
  const label = kind ? D.KIND_LABEL[kind] : 'Course';
  const col = kind ? kindColor({ kind }) : '#7BC6A4';
  return `<div class="card" style="gap:8px"><div class="between"><span class="pill" style="background:${col};color:#10241B">${esc(label)}</span><span class="muted small">Fait ✓</span></div>
    <div class="big">${D.fmtKm(dd.km * 1000, 2)} km</div>
    ${kind === 'quality' || dd.runs.some((r) => D.HARD_NAME.test(r.name || '')) ? fracHtml(date, dd, planned) : kind === 'long' ? longHtml(date, dd, planned) : ''}
    <button style="align-self:flex-end;padding:4px 8px;background:none;border:0;font-size:24px;line-height:1;color:var(--forest);cursor:pointer" data-act="fix-open" aria-pressed="${!!ui.fix}" aria-label="Modifier cette course">✎</button></div>`;
}
function fixEditor(date, dd) {
  const f = ui.fixDraft || (ui.fixDraft = { kind: dd.kind || '', km: String(Math.round(dd.km * 10) / 10).replace('.', ',') });
  const chip = (k, t) => `<button data-act="fix-kind" data-v="${k}" aria-pressed="${f.kind === k}">${t}</button>`;
  return `<div class="card" style="gap:10px"><b>C’était quoi, cette sortie ?</b>
    <div class="chips">${chip('quality', 'Fractionné')}${chip('long', 'Sortie longue')}${chip('easy', 'Footing')}</div>
    <label class="field">Distance totale du jour (km)<input id="fix-km" inputmode="decimal" value="${esc(f.km)}"></label>
    <span class="muted small">Si tu as fait plusieurs enregistrements (échauffement, puis une reprise), mets le total. Le coach ajuste la semaine.</span>
    <button class="btn" data-act="fix-save">Enregistrer</button>
    ${dd.fixed ? '<button class="btn ghost small" data-act="fix-reset">Revenir aux données enregistrées</button>' : ''}</div>`;
}

function moveChooser(wk, sel, mon, today, runs) {
  const chips = [0, 1, 2, 3, 4, 5, 6].filter((i) => i !== sel).map((i) => {
    const k = D.ymd(D.addDays(mon, i));
    if (k < today || D.runsOn(k, runs).length) return '';
    const o = wk.sessions.find((x) => x.day === i);
    return `<button class="opt" data-act="move-to" data-from="${sel}" data-to="${i}"><span class="bar" style="background:${o ? kindColor(o) : 'transparent'};width:4px;align-self:stretch;border-radius:4px"></span><span style="flex:1"><span class="t">${esc(D.dayN(i))} ${D.addDays(mon, i).getDate()}</span><span class="d">${o ? 'Échanger avec : ' + esc(o.title) : 'Jour libre'}</span></span></button>`;
  }).join('');
  return `<div class="card" style="gap:8px"><b>Vers quel jour ?</b>${chips || '<span class="muted">Plus de jour libre cette semaine.</span>'}</div>`;
}

// Semaine affichée sur l'accueil : celle en cours, ou la suivante (balayage / flèches).
const homeMon = () => D.addDays(D.monday(), 7 * (ui.wOff || 0));
function viewSemaine() {
  const mon = homeMon(), today = D.ymd(new Date());
  const wk = week(mon), runs = D.cleanRuns();
  const kmDone = D.weekKm(mon, runs) / 1000;
  const todayIdx = Math.round((D.parseYmd(today) - mon) / 864e5);
  const sel = ui.sel ?? (ui.wOff ? 0 : todayIdx);
  const selDate = D.ymd(D.addDays(mon, sel));
  const dayHtml = [0, 1, 2, 3, 4, 5, 6].map((i) => { const l = D.dayL(i);
    const d = D.addDays(mon, i), k = D.ymd(d);
    const s = wk.sessions.find((x) => x.day === i);
    const done = D.runsOn(k, runs).length;
    const fut = k >= today;
    const ex = st().extras.some((e) => e.date === k);
    return `<button class="day ${i === sel ? 'today' : ''} ${k === today ? 'now' : ''}" data-act="sel-day" data-i="${i}" data-has="${s && fut && !done ? 1 : 0}" data-ok="${fut && !done ? 1 : 0}" aria-pressed="${i === sel}" aria-label="${esc(D.dayN(i))} ${d.getDate()}"><span>${l}</span><b>${d.getDate()}</b><span class="dots"><span class="dot" style="background:${done ? '#F2F5EF' : s ? kindColor(s) : 'transparent'};${done ? 'outline:2px solid #7BC6A4' : ''}${!done && !s && ex ? ';display:none' : ''}"></span>${ex ? `<span class="dot" style="background:${C.COLORS.extra}"></span>` : ''}</span></button>`;
  }).join('');
  const selS = wk.sessions.find((x) => x.day === sel);
  const selDone = selDate <= today ? D.dayDone(selDate, runs) : null;
  const next = wk.sessions.filter((x) => x.date >= today && x.day !== sel);
  const past = wk.sessions.filter((x) => x.date < today && x.day !== sel);
  const extras = st().extras.filter((e) => e.date >= D.ymd(mon) && e.date < D.ymd(D.addDays(mon, 7)));
  const card = (s) => {
    const done = D.runsOn(s.date, runs)[0];
    return `<a class="card" href="#seance/${s.key}">
      <div class="between"><span class="${tagClass(s)}">${esc(s.tag)}</span><span class="muted small">${D.fmtDur(s.secs)} · ${D.fmtKm(s.km * 1000)} km</span></div>
      <div class="big">${esc(s.title)}</div>${shapeHtml(s)}
      <div class="between small"><span class="muted">${done ? 'Fait : ' + D.fmtKm(done.distC) + ' km à ' + D.fmtPace(done.moving / done.distC * 1000) + '/km' : ''}</span><b style="color:var(--forest)">Voir ›</b></div></a>`;
  };
  const row = (s) => {
    const done = D.runsOn(s.date, runs)[0];
    return `<button class="sess ${done ? 'done' : ''}" data-act="go-day" data-i="${s.day}"><span class="when">${esc(D.dayN(s.day).slice(0, 3))} ${D.parseYmd(s.date).getDate()}</span><span class="bar" style="background:${kindColor(s)}"></span><span style="flex:1"><span class="t" style="display:block">${esc(done ? planTitle(s.date, s) || s.title : s.title)}${done ? ' ✓' : sentMark(s)}</span><span class="d">${done ? D.fmtKm(done.distC) + ' km faits' : D.fmtKm(s.km * 1000) + ' km · ' + D.fmtPace(s.steps[0].pace) + '/km'}</span></span><span class="chev" aria-hidden="true">›</span></button>`;
  };
  const exDay = (e) => Math.round((D.parseYmd(e.date) - mon) / 864e5);
  const exRow = (e) => `<button class="sess" data-act="go-day" data-i="${exDay(e)}"><span class="when">${esc(D.dayNameOf(D.parseYmd(e.date)).slice(0, 3))} ${D.parseYmd(e.date).getDate()}</span><span class="bar" style="background:${C.COLORS.extra}"></span><span style="flex:1"><span class="t" style="display:block">${esc(e.type)}</span><span class="d">${e.km ? D.fmtKm(e.km * 1000) + ' km · ' : ''}ajoutée par toi</span></span><span class="chev" aria-hidden="true">›</span></button>`;
  const kmTot = kmDone;
const g = st().goals, goalTxt = g.phase === 2 ? '20 km à ' + D.fmtPace(g.pace20) : '10 km à ' + D.fmtPace(g.pace10);
  const left = Math.max(0, g.minKm - kmTot);
  return `<section class="hero">
      <div class="between"><h1>Ma semaine</h1><a class="goalbtn" href="#plan" aria-label="Mon objectif : ${esc(goalTxt)} par km"><span aria-hidden="true">🎯</span><b>${esc(goalTxt)}</b><span aria-hidden="true">›</span></a></div>
      <div class="row" style="gap:16px;align-items:center"><button class="ringbtn" data-act="km-detail" aria-expanded="${!!ui.kmDetail}" aria-label="Voir le détail des km">${ring(ui.wOff > 0 ? wk.km : kmTot, g.minKm, { dark: true })}</button>
        <div style="flex:1;display:flex;flex-direction:column;gap:4px">${ui.wOff > 0 ? `<b style="font-size:17px">${D.fmtKm(wk.km * 1000)} km prévus</b>` : ui.wOff < 0 ? `<b style="font-size:17px">${D.fmtKm(kmTot * 1000)} km faits${kmTot >= g.minKm - 0.05 ? ', bravo' : ''}</b>` : `<b style="font-size:17px">${left > 0.05 ? 'Encore ' + D.fmtKm(left * 1000) + ' km' : 'Objectif de la semaine atteint'}</b>
${left > 0.05 ? '' : `<span class="sub">${D.fmtKm(kmTot * 1000)} km faits, bravo</span>`}`}
          <a class="sub" href="#plan" style="text-decoration:none;margin-top:4px">${esc(blockText(wk.pr))} ${esc(blockWeek(wk.pr))} ›</a></div></div>
      ${ui.kmDetail && !ui.wOff ? kmDetail(mon, runs) : ''}
      <div class="wkhead"><button data-act="wk-go" data-v="${(ui.wOff || 0) - 1}" ${(ui.wOff || 0) <= -4 ? 'disabled' : ''} aria-label="Semaine d’avant">‹</button><span><b>${ui.wOff > 0 ? 'Semaine prochaine' : ui.wOff === -1 ? 'Semaine dernière' : ui.wOff < 0 ? 'Il y a ' + -ui.wOff + ' semaines' : 'Cette semaine'}</b> · ${D.addDays(mon, 0).getDate()}–${D.addDays(mon, 6).getDate()} ${D.addDays(mon, 6).toLocaleDateString('fr-FR', { month: 'short' })}</span><button data-act="wk-go" data-v="${(ui.wOff || 0) + 1}" ${(ui.wOff || 0) >= 1 ? 'disabled' : ''} aria-label="Semaine d’après">›</button></div>
      <div class="week">${dayHtml}</div>
    </section>
    <section class="pad">
      ${ui.wOff ? '' : q30PropHtml() + levelPropHtml()}
      ${notesHtml(wk.notes, mon)}
      ${!st().icu ? `<div class="note info">Relie intervals.icu dans l’onglet <a href="#donnees">Données</a> : tes courses Garmin arrivent seules et tes séances partent sur la montre.</div>` : ''}
      <div class="between"><span class="label">${selDate === today ? 'Aujourd’hui · ' : ''}${esc(D.dayLabel(D.addDays(mon, sel)))}</span>${(selS && selDate >= today && !D.runsOn(selDate, runs).length) || selDone ? '' : `<button class="pill lake" style="border:0;cursor:pointer" data-act="edit-day">${ui.editDay ? 'Fermer' : 'Ajouter une séance'}</button>`}</div>
      ${selDone ? doneCard(selDate, selDone, selS) : selS ? card(selS) : `<div class="card" style="align-items:center;padding:22px 16px"><span style="font-size:20px;font-weight:600;color:var(--forest)">Aujourd’hui repos 😉</span></div>`}
      ${selDone && ui.fix ? fixEditor(selDate, selDone) : ''}
      ${extras.filter((e) => e.date === selDate).map((e) => `<div class="sess"><span class="bar" style="background:${C.COLORS.extra}"></span><span style="flex:1"><span class="t" style="display:block">${esc(e.type)}</span><span class="d">${e.km ? D.fmtKm(e.km * 1000) + ' km · ' : ''}ajoutée par toi</span></span><button class="act del" style="padding:8px 10px" data-act="del-extra" data-i="${st().extras.indexOf(e)}">🗑 Supprimer</button></div>`).join('')}
      ${selS && selDate >= today && !D.runsOn(selDate, runs).length ? `<div class="acts"><button class="act" data-act="move-start" aria-pressed="${!!ui.moving}">⇄ Déplacer</button><button class="act" data-act="edit-day" aria-pressed="${!!ui.editDay}">✎ Changer</button><button class="act del" data-act="del-day" data-d="${sel}">🗑 Supprimer</button></div>` : ''}
      ${ui.moving && selS ? moveChooser(wk, sel, mon, today, runs) : ''}
      ${ui.editDay ? dayEditor(wk, sel) : ''}
      ${selDate <= today && D.runsOn(selDate, runs).length ? (fbOn(selDate) ? `<a class="muted small" style="text-align:center" href="#ressenti/${esc(fbOn(selDate))}">Ressenti noté ✓</a>` : `<a class="btn" href="#ressenti/date:${selDate}">Noter mon ressenti</a>`) : ''}
      ${(() => { const todo = wk.sessions.filter((x) => x.date >= today && !D.runsOn(x.date, runs).length);
        const unsent = st().icu ? todo.filter((x) => !st().sent[x.key]).length : 0;
        const valid = weekCfg(mon).validated;
        if (!todo.length || (valid && !unsent)) return '';
        return `<button class="btn" data-act="send-week">${st().icu ? (valid ? 'Envoyer ' + unsent + ' séance(s) sur ma montre' : 'Valider ma semaine et l’envoyer sur ma montre') : 'Valider ma semaine'}</button>`; })()}
      <div class="between" style="margin-top:4px"><span class="label">Le reste de la semaine</span><span class="row" style="gap:14px"><a href="#planifier" style="font-weight:700;color:var(--forest);padding:8px 0;text-decoration:none">Planifier</a><a href="#ajouter" style="font-weight:700;color:var(--btn);padding:8px 0;text-decoration:none">+ Ajouter</a></span></div>
      ${[...next.map((x) => [x.date, 0, row(x)]), ...extras.filter((e) => e.date >= today && e.date !== selDate).map((e) => [e.date, 1, exRow(e)])].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1])).map((x) => x[2]).join('')}
      ${(() => { const pe = extras.filter((e) => e.date < today && e.date !== selDate); const items = [...past.map((x) => [x.date, 0, row(x)]), ...pe.map((e) => [e.date, 1, exRow(e)])].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1])); return items.length ? `<div class="label">Plus tôt cette semaine</div>${items.map((x) => x[2]).join('')}` : ''; })()}
    </section>`;
}

function findSession(key) {
  const date = key.split(':')[0];
  const mon = D.monday(D.parseYmd(date));
  return week(mon).sessions.find((s) => s.key === key);
}

function viewSeance(key) {
  const s = findSession(key);
  if (!s) return `<section class="top"><a class="back" href="#semaine">‹ Ma semaine</a><h1>Séance introuvable</h1></section>`;
  const z = D.zones();
  const done = D.runsOn(s.date, D.cleanRuns())[0];
  const hrHint = s.kind === 'quality' ? `FC visée ${z[2].lo}–${z[3].hi} bpm` : `FC visée sous ${D.easyCeil()} bpm`;
  return `<section class="hero"><a class="back" href="#semaine">‹ Ma semaine</a>
      <span class="${tagClass(s)}">${esc(s.tag)} · ${esc(D.dayLabel(D.parseYmd(s.date)))}</span>
      <h1>${esc(s.title)}</h1>
      <div class="grid2" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div><div class="big">${D.fmtKm(s.km * 1000)} km</div><div class="sub">distance</div></div><div><div class="big">${D.fmtDur(s.secs)}</div><div class="sub">durée</div></div><div><div class="big" style="font-size:18px">${esc(hrHint.replace('FC visée ', ''))}</div><div class="sub">FC visée</div></div></div>
    </section>
    <section class="pad">
      <div class="label">Déroulé</div>
      ${s.steps.map((x) => `<div class="step"><span class="bar" style="background:${C.COLORS[x.kind]}"></span><span style="flex:1"><span class="t" style="display:block;font-weight:600">${esc(x.t)}</span><span class="muted small">${esc(x.d)}</span></span><span class="p">${x.kind === 'hill' ? 'fort' : D.fmtPace(x.pace)}</span></div>`).join('')}
      <div class="note">Pourquoi celle-ci : ${esc(s.why)} Si une douleur atteint 3/5, passe en trot et note-le.</div>
      ${st().icu ? `<button class="btn" data-act="send-one" data-key="${esc(key)}">${st().sent[key] ? 'Renvoyer sur ma montre' : 'Envoyer sur ma montre'}</button>${st().sent[key] ? '<span class="muted small">Envoyée ✓ Elle apparaît dans Garmin Connect, puis sur la montre à la prochaine synchro (Entraînement > Exercices programmés).</span>' : ''}`
        : `<button class="btn" data-act="copy-garmin" data-key="${esc(key)}">Copier pour Garmin Connect</button><span class="muted small">Relie intervals.icu (onglet Données) pour l’envoyer directement sur ta montre.</span>`}
      ${(() => { const k = done ? 'act:' + done.id : key; return st().feedback[k] ? `<a class="muted small" style="text-align:center" href="#ressenti/${esc(k)}">Ressenti noté ✓</a>` : `<a class="btn ghost" href="#ressenti/${esc(k)}">${done ? 'Noter mon ressenti' : 'J’ai terminé, noter mon ressenti'}</a>`; })()}
      <details><summary class="muted">Voir la séance en texte</summary><pre class="copy">${esc(st().icu ? C.icuText(s) : C.garminText(s))}</pre></details>
    </section>`;
}

function viewRessenti(key) {
  const isAct = key.startsWith('act:');
  let act = isAct ? D.cleanRuns().find((a) => a.id === key.slice(4)) : null;
  let date = act ? act.start.slice(0, 10) : key.replace(/^date:/, '').split(':')[0];
  if (!act && key.startsWith('date:')) act = D.runsOn(date)[0] || null;
  const fbKey = act ? 'act:' + act.id : key;
  const f = ui.fb || (ui.fb = { ...(st().feedback[fbKey] || { fatigue: 2, pain: 0, effort: 3, note: '' }) });
  const scale = (k, title, hint, hot) => `<div class="between"><b>${title}</b><span class="muted small">${hint}</span></div>
      <div class="scale">${[0, 1, 2, 3, 4, 5].map((v) => `<button data-act="scale" data-k="${k}" data-v="${v}" class="${v >= hot ? 'hot' : ''}" aria-pressed="${f[k] === v}" aria-label="${title} ${v}">${v}</button>`).join('')}</div>`;
  return `<section class="top"><a class="back" href="#semaine">‹ Retour</a><h1>Comment ça s’est passé ?</h1>
      ${act ? `<div class="chips"><span class="pill">${D.fmtKm(act.distC)} km</span><span class="pill">${D.fmtPace(act.moving / act.distC * 1000)}/km</span>${act.avgHr ? `<span class="pill">FC moy. ${Math.round(act.avgHr)}</span>` : ''}</div>` : ''}</section>
    <section class="pad">
      ${!act ? `<div class="grid2"><label class="field">Distance (km)<input id="f-km" inputmode="decimal" value="${esc(f.km ?? '')}"></label><label class="field">Durée (min)<input id="f-min" inputmode="numeric" value="${esc(f.min ?? '')}"></label></div><span class="muted small">Pas de course trouvée ce jour-là : saisis-la ici, ou synchronise dans Données.</span>` : ''}
      ${scale('fatigue', 'Fatigue', '0 = en forme · 5 = vidée', 4)}
      ${scale('pain', 'Douleur', '0 = rien · 5 = forte', 3)}
      ${scale('effort', 'Difficulté', '0 = facile · 5 = max', 5)}
      <label class="field"><b style="color:var(--ink);font-size:16px">Une remarque ?</b><textarea id="f-note" rows="3" placeholder="Ex. dernière fraction difficile, un peu tendue au km 5">${esc(f.note || '')}</textarea></label>
      ${f.pain >= 3 ? `<div class="note warn">Douleur à ${f.pain}/5 : la prochaine sortie longue sera raccourcie. Si la douleur est vive, irradie dans la jambe ou s’accompagne de fourmillements, arrête la course et consulte.</div>` : ''}
      <button class="btn" data-act="save-fb" data-key="${esc(fbKey)}" data-date="${esc(date)}" data-manual="${act ? '' : '1'}" data-kind="${esc((key.match(/^\d{4}-\d\d-\d\d:(\w+)$/) || [])[1] || '')}">Enregistrer</button>
    </section>`;
}

function viewPlanifier() {
  const last = D.addDays(D.monday(), 6);
  const target = ui.planMon || (ui.planMon = D.ymd(new Date()) === D.ymd(last) ? D.addDays(D.monday(), 7) : D.monday());
  const cfg = ui.cfg || (ui.cfg = structuredClone(weekCfg(target)));
  const wk = week(target, cfg);
  const qDay = wk.sessions.find((s) => s.kind === 'quality'), lDay = wk.sessions.find((s) => s.kind === 'long');
  const opts = (list, field, cur) => list.map((o, i) => `<button class="opt" data-act="pick" data-f="${field}" data-v="${i}" aria-pressed="${cur === i}"><span class="radio"></span><span style="flex:1"><span class="t">${esc(o.title)}</span><span class="d">${D.fmtDur(o.secs)} · ${D.fmtKm(o.km * 1000)} km · ${esc(o.tag)}</span></span>${o.rec ? '<span class="pill lake">Conseillé</span>' : ''}</button>`).join('');
  const today = D.ymd(new Date());
  const runs = D.cleanRuns();
  const doneKm = (k) => D.runsOn(k, runs).reduce((t, r) => t + r.distC, 0) / 1000;
  const kmPlan = D.weekKm(target, runs) / 1000 + wk.sessions.filter((x) => x.date >= today && !doneKm(x.date)).reduce((t, x) => t + x.km, 0);
  const okPlan = kmPlan >= st().goals.minKm - 0.5;
  const plan = [0, 1, 2, 3, 4, 5, 6].map((i) => {
    const x0 = wk.sessions.find((s) => s.day === i), k = D.ymd(D.addDays(target, i)), dk = doneKm(k);
    if (dk && k <= today) return `<div class="pday"><span class="when">${esc(D.dayN(i).slice(0, 3))} ${D.addDays(target, i).getDate()}</span><span class="bar" style="background:#7BC6A4"></span><span style="flex:1"><b>Fait ✓</b><span class="d">${D.fmtKm(dk * 1000)} km</span></span></div>`;
    const x = x0;
    return `<div class="pday ${x ? '' : 'off'}"><span class="when">${esc(D.dayN(i).slice(0, 3))} ${D.addDays(target, i).getDate()}</span><span class="bar" style="background:${x ? kindColor(x) : 'transparent'}"></span><span style="flex:1">${x ? `<b>${esc(x.title)}</b><span class="d">${D.fmtKm(x.km * 1000)} km${x.mine ? ' · choisi par toi' : ''}</span>` : `<span class="d">${k < today ? 'passé' : 'repos'}</span>`}</span></div>`;
  }).join('');
  return `<section class="top"><a class="back" href="#semaine">‹ Ma semaine</a><h1>Planifier ma semaine</h1>
      <span class="muted">Semaine du ${esc(D.shortDate(target).replace(/\.$/, ''))}. En 3 étapes, le coach fait le reste.</span></section>
    <section class="pad">
      <div class="pstep"><span class="num">1</span><span><b>Quand peux-tu courir ?</b><span class="d">Touche les jours où tu es dispo. Le coach y range ses séances. <a href="#objectifs" style="color:var(--forest);font-weight:600">Jours jamais dispo ›</a></span></span></div>
      <div class="days">${[0, 1, 2, 3, 4, 5, 6].map((i) => (st().goals.unavail || []).includes(D.wd(i)) ? `<button disabled style="opacity:.35;text-decoration:line-through" aria-label="${esc(D.dayN(i))} : jamais dispo"><span>${D.dayL(i)}</span><small>${D.addDays(target, i).getDate()}</small></button>` : `<button data-act="day" data-i="${i}" aria-pressed="${cfg.days[i]}"><span>${D.dayL(i)}</span><small>${D.addDays(target, i).getDate()}</small></button>`).join('')}</div>
      ${qDay || lDay ? `<div class="pstep"><span class="num">2</span><span><b>Choisis ${qDay && lDay ? 'tes deux séances clés' : 'ta séance clé'}</b><span class="d">Le reste de la semaine, ce sont des footings faciles.</span></span></div>` : ''}
      ${qDay ? `<div class="label" style="margin:0">Fractionné · ${esc(D.dayN(qDay.day).toLowerCase())}</div>${opts(wk.pr.qual, 'quality', cfg.quality)}` : ''}
      ${lDay ? `<div class="label" style="margin:0">Sortie longue · ${esc(D.dayN(lDay.day).toLowerCase())}</div>${opts(wk.pr.longs, 'long', cfg.long)}` : ''}
      <div class="pstep"><span class="num">${qDay || lDay ? 3 : 2}</span><span><b>Ta semaine</b><span class="d">Vérifie, puis valide. Tu pourras encore déplacer chaque séance depuis l’accueil.</span></span></div>
      <div class="card" style="gap:6px"><div class="row" style="gap:14px;align-items:center">${ring(kmPlan, st().goals.minKm, { size: 76, label: 'faits et prévus' })}<span class="small">${okPlan ? '<b>Avec ce plan, ton minimum est atteint.</b>' : '<b>Avec ce plan, il manque ' + D.fmtKm((st().goals.minKm - kmPlan) * 1000, 0) + ' km.</b> Ajoute un jour ou choisis une option plus longue.'} <span class="muted">Km déjà faits compris.</span></span></div>${plan}</div>
      ${notesHtml(wk.notes, target)}
      <button class="btn" data-act="save-plan">${st().icu ? 'Valider et envoyer sur ma montre' : 'Valider ma semaine'}</button>
    </section>`;
}

function viewAjouter() {
  const types = st().addTypes;
  const f = ui.add || (ui.add = { type: types[0]?.name || '', date: D.ymd(new Date()), km: '' });
  const t = types.find((x) => x.name === f.type);
  return `<section class="top"><a class="back" href="#semaine">‹ Annuler</a><h1>Ajouter une séance</h1>
      <div class="chips">${types.map((x, i) => `<span class="row" style="gap:0"><button data-act="add-type" data-v="${esc(x.name)}" aria-pressed="${f.type === x.name}">${esc(x.name)}</button>${ui.manage ? `<button class="x" data-act="del-type" data-i="${i}" aria-label="Supprimer le type ${esc(x.name)}">×</button>` : ''}</span>`).join('')}
        <button data-act="manage" aria-pressed="${!!ui.manage}">${ui.manage ? 'Terminé' : 'Modifier'}</button></div>
      ${ui.manage ? `<div class="row" style="gap:6px"><input id="nt-name" placeholder="Nouveau type (ex. Vélo)" style="flex:1;min-height:42px;border-radius:12px;border:1px solid #D9D8CF;padding:0 12px;font:inherit"><label class="small row" style="gap:4px"><input type="checkbox" id="nt-km" checked> km</label><button class="btn small" data-act="new-type" style="width:auto;padding:0 14px">Ajouter</button></div>` : ''}</section>
    <section class="pad">
      ${t ? `<div class="grid2"><label class="field">Date<input id="a-date" type="date" value="${esc(f.date)}"></label>
      ${t.km ? `<label class="field">Distance (km)<input id="a-km" inputmode="decimal" placeholder="2,5" value="${esc(f.km)}"></label>` : '<span></span>'}</div>
      <div class="note info"><b>C’est du bonus.</b> ${t.km ? 'Les km comptent dans ton volume de la semaine, mais ne remplacent aucune séance du coach.' : 'Notée pour mémoire, sans km.'}</div>
      <button class="btn" data-act="save-add">Enregistrer la séance</button>` : '<div class="note info">Crée un type de séance avec « Modifier ».</div>'}
    </section>`;
}

function viewObjectifs() {
  const g = st().goals;
  const stp = (k, label, sub, v, d) => `<div class="card" style="flex-direction:row;align-items:center"><span style="flex:1"><b style="display:block">${label}</b><span class="muted small">${sub}</span></span><span class="stepper"><button data-act="goal" data-k="${k}" data-d="${-d}" aria-label="Diminuer">−</button><b>${v}</b><button data-act="goal" data-k="${k}" data-d="${d}" aria-label="Augmenter">+</button></span></div>`;
  const P = D.est10k();
  return `<section class="top"><a class="back" href="#semaine">‹ Ma semaine</a><h1>Mes objectifs</h1><span class="muted">Modifiables à tout moment : le plan s’adapte.</span></section>
    <section class="pad">
      <div class="label">Mon but</div>
      <div class="hero" style="border-radius:18px;padding:16px">
        <b>Allure sur 10 km</b>
        <div class="stepper" style="justify-content:space-between"><button data-act="goal" data-k="pace10" data-d="5" aria-label="Plus lent">−</button><span class="huge" style="font-size:40px">${D.fmtPace(g.pace10)}/km</span><button data-act="goal" data-k="pace10" data-d="-5" aria-label="Plus rapide">+</button></div>
        <span class="sub">Aujourd’hui ${isFinite(P) ? D.fmtPace(P) + '/km' : 'à calculer'} · pas de date imposée</span>
      </div>
      <div class="label">Mes minimums</div>
      ${stp('minKm', 'Volume par semaine', 'Minimum que je me fixe', g.minKm + ' km', 2)}
      ${stp('longKm', 'Sortie longue max', 'Garder ma capacité', g.longKm + ' km', 1)}
      ${stp('q30', 'Objectif 30/30', g.q30 ? 'Choisi par toi' : 'Calculé selon ta forme', D.fmtPace(g.q30 || C.paces(currentP(), g.pace10, g.pace20).vma) + '/km', -5)}
      ${stp('runsPerWeek', 'Sorties par semaine', 'Hors tapis chez le kiné', g.runsPerWeek, 1)}
      ${stp('easyHr', 'FC max en footing', 'Plafond des sorties faciles', D.easyCeil() + ' bpm', 1)}
      <div class="card"><b>Jours où je ne peux jamais courir</b><div class="chips">${[0, 1, 2, 3, 4, 5, 6].map((i) => { const js = D.wd(i); return `<button data-act="unavail" data-v="${js}" aria-pressed="${(g.unavail || []).includes(js)}">${esc(D.dayN(i))}</button>`; }).join('')}</div>
        <span class="muted small">Le coach ne placera jamais de séance ces jours-là. Pour une indispo ponctuelle, touche le jour sur l’accueil puis « Supprimer », ou décoche-le dans Planifier.</span></div>
      ${stp('age', 'Âge', 'Pour estimer la FC si besoin', g.age + ' ans', 1)}
      <div class="card"><b>Ma semaine commence le</b><div class="chips"><button data-act="ws" data-v="0" aria-pressed="${(g.weekStart ?? 0) === 0}">Dimanche (comme Garmin)</button><button data-act="ws" data-v="1" aria-pressed="${g.weekStart === 1}">Lundi (comme Strava)</button></div></div>
      <div class="muted small">Si tu passes sous un minimum, l’appli te le signale. Si la douleur monte, la sécurité passe avant le volume.</div>
    </section>`;
}

function viewProgres() {
  const runs = D.cleanRuns(), g = st().goals, mon = D.monday();
  const pred = D.predictions(new Date(), runs);
  const dist = g.phase === 2 ? 20000 : 10000;
  const weeks = [...Array(10)].map((_, i) => D.addDays(mon, -7 * (9 - i)));
  // Semaine en cours : estimée à aujourd'hui (comme les prédictions), pas à samedi.
  const est = weeks.map((m) => { const e = D.addDays(m, 6), p = D.predictions(e > new Date() ? new Date() : e, runs); return p ? p.targets[dist].pace : NaN; });
  const cur = pred ? pred.targets[dist].pace : NaN;
  const first = est.find((x) => isFinite(x));
  const gp = g.phase === 2 ? g.pace20 : g.pace10;
  const eta = D.goalEta(gp, dist, pred);
  const valid = est.filter(isFinite);
  const maxS = Math.max(...valid, gp + 60), minS = Math.min(...valid, gp) - 10;
  const kms = weeks.map((m) => D.weekKm(m, runs) / 1000);
  const kmMax = Math.max(...kms, g.minKm) * 1.1;
  const painW = weeks.map((m) => { const a = D.ymd(m), b = D.ymd(D.addDays(m, 7)); const v = Object.values(st().feedback).filter((f) => f.date >= a && f.date < b).map((f) => f.pain || 0); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; });
  const names = { 5000: '5 km', 10000: '10 km', 20000: '20 km', 21097: 'Semi' };
  const dd = (d) => esc(D.shortDate(D.parseYmd(d.start.slice(0, 10))));
  const recs = D.records(runs);
  const when = (w) => esc(D.addDays(new Date(), w * 7).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }));
  const etaTxt = !eta ? 'Pas encore assez de courses pour estimer.' : eta.reached ? 'D’après tes courses, ton objectif de ' + D.fmtPace(gp) + '/km est à ta portée : place au test !'
    : 'Objectif ' + D.fmtPace(gp) + '/km : atteignable entre ' + when(eta.wMin) + ' et ' + when(eta.wMax) + ' (dans ' + eta.wMin + ' à ' + eta.wMax + ' semaines), si tu progresses au rythme habituel.';
  return `<section class="hero">
      <span class="sub">Ton allure sur ${dist / 1000} km si tu courais à fond aujourd’hui</span>
      <div class="row" style="align-items:baseline"><span class="huge">${D.fmtPace(cur)}</span><span>/km</span></div>
      <span class="sub">${etaTxt}</span>
    </section>
    <section class="pad">
      <div class="card" style="gap:10px"><b>Mes records</b>
        <div class="medals">${[5000, 10000, 20000].map((T, i) => { const r = recs[T]; return `<div class="medal m${i}"><span class="disc"><span>${T / 1000}</span><small>km</small></span>
          <b class="tm">${r ? D.fmtTime(r.time) : '–'}</b><span class="pc">${r ? D.fmtPace(r.pace) + '/km' : '&nbsp;'}</span><span class="dt">${r ? esc(D.parseYmd(r.run.start.slice(0, 10)).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })) : '&nbsp;'}</span></div>`; }).join('')}</div>
        <span class="muted small" style="text-align:right">*échelle Garmin</span></div>
      ${pred ? `<div class="card"><b>Prédictions</b>
        <div class="pred">${D.TARGETS.map((D_) => { const t = pred.targets[D_]; return `<span>${names[D_]}</span><b>${D.fmtTime(t.cons)}</b><span class="muted">${D.fmtPace(t.pace)}/km</span>`; }).join('')}</div>
        <span class="muted small" style="white-space:nowrap">Réf. : ${D.fmtKm(pred.from.distC, 0)} km à ${D.fmtPace(pred.from.moving / pred.from.distC * 1000)}/km</span>
        <span class="muted small" style="text-align:right">*méthodes Daniels (VDOT) et Riegel</span></div>` : '<div class="note info">Pas encore assez de courses : relie intervals.icu ou importe ton historique dans Données.</div>'}
      <div class="card"><b>Ton allure ${dist / 1000} km estimée, semaine après semaine</b>
        <div class="bars">${est.map((e, i) => `<div class="col"><span>${D.fmtPace(e)}</span><div style="height:${isFinite(e) ? Math.round(15 + (maxS - e) / (maxS - minS) * 85) : 0}%;background:${i === est.length - 1 ? 'var(--hard)' : 'var(--forest)'}"></div><small class="dl">${esc(weeks[i].getDate() + '/' + (weeks[i].getMonth() + 1))}</small></div>`).join('')}</div>
        <span class="muted small">Chaque barre = une semaine (date du dimanche), de la plus ancienne à gauche à cette semaine en orange. Plus la barre est haute, plus tu es rapide. Une course compte à 100 % pendant un mois, puis de moins en moins : sans course rapide récente, la courbe descend doucement. Un test ou un fractionné réussi la fait remonter.</span></div>
      <div class="card"><b>Kilomètres par semaine</b>
        <div class="bars" style="height:100px;position:relative">${kms.map((k) => `<div class="col"><span>${Math.round(k)}</span><div style="height:${Math.round(k / kmMax * 100)}%;background:${k >= g.minKm ? 'var(--lake)' : 'var(--lakelt)'}"></div></div>`).join('')}
        <div style="position:absolute;left:0;right:0;bottom:${g.minKm / kmMax * 100}%;border-top:2px dashed var(--btn)"></div></div>
        <span class="muted small">Ligne orange : ton minimum de ${g.minKm} km.</span></div>
      <div class="grid2">
        <div class="kpi"><b>${D.fmtKm(D.weekKm(mon, runs))} km</b><span>cette semaine</span></div>
        <div class="kpi"><b>${D.longest30(runs).toFixed(1).replace('.', ',')} km</b><span>plus longue (30 j)</span></div>
        <div class="kpi"><b>${pred ? pred.vdot.toFixed(1).replace('.', ',') : '–'}</b><span>VDOT (forme)</span></div>
        <div class="kpi"><b>${eta && !eta.reached ? eta.need.toFixed(1).replace('.', ',') : '✓'}</b><span>VDOT visé</span></div>
      </div>
      ${(() => {
        const ez = D.easyRuns(runs, 56), ceil = D.easyCeil();
        if (!ez.length) return '<div class="card"><b>FC de mes sorties faciles</b><span class="muted small">Pas encore de sortie facile avec la montre ces 8 dernières semaines.</span></div>';
        const ok = ez.filter((r) => r.easyOk).length, avg = Math.round(ez.reduce((t, r) => t + r.avgHr, 0) / ez.length);
        return `<div class="card"><div class="between"><b>FC de mes sorties faciles</b><span class="pill ${ok / ez.length >= 0.7 ? '' : 'hard'}">${ok}/${ez.length} sous ${ceil}</span></div>
          <span class="small">Moyenne sur 8 semaines : <b>${avg} bpm</b></span><span class="muted small">Vise moins de ${ceil} bpm</span>
          ${ez.slice(-6).reverse().map((r) => `<div class="list-row"><span class="muted">${esc(D.shortDate(D.parseYmd(r.start.slice(0, 10))))} · ${D.fmtKm(r.distC)} km · ${D.fmtPace(r.moving / r.distC * 1000)}/km</span><b style="color:${r.easyOk ? 'var(--forest)' : 'var(--warnink)'}">${Math.round(r.avgHr)} bpm ${r.easyOk ? '✓' : '↑'}</b></div>`).join('')}
          <a class="muted small" href="#objectifs">Régler mon plafond facile ›</a></div>`;
      })()}
      <div class="card"><b>Douleur (moyenne par semaine)</b>
        <div class="row" style="align-items:flex-end;height:40px;gap:6px">${painW.map((p) => `<div style="flex:1;height:${p == null ? 4 : 10 + p * 18}%;background:${p == null ? '#E2E1D8' : p >= 3 ? 'var(--hard)' : 'var(--easy)'};border-radius:4px"></div>`).join('')}</div></div>
    </section>`;
}

function viewPlan() {
  ensureStart();
  const g = st().goals, phase = C.PHASES[g.phase || 1], mon = D.monday();
  const wk = week(mon);
  const w = wk.pr.w, cur = Math.floor(w / 4) % 4;
  const pred = D.predictions(new Date(), D.cleanRuns());
  const eta10 = D.goalEta(g.pace10, 10000, pred);
  const blockStart = (i) => D.addDays(D.parseYmd(g.phase === 2 && st().plan.phase2Start ? st().plan.phase2Start : st().plan.start), (Math.floor(w / 16) * 16 + i * 4) * 7);
  return `<section class="top"><h1>Mon plan</h1><span class="muted">Objectif : 10 km à ${D.fmtPace(g.pace10)}/km</span><a class="pill lake" href="#objectifs">Mes objectifs et mes jours dispo ›</a></section>
    <section class="pad">
      <div class="label">Mes paliers</div>
      ${palHtml()}
      <div class="label">Mes blocs d’entraînement</div>
      <div class="tl">${phase.labels.map((l, i) => `<div class="${i === cur ? 'on' : i < cur ? 'past' : ''}"><b>${esc(l)}</b><br>${esc(D.shortDate(blockStart(i)))}</div>`).join('')}</div>
      <div class="card"><b>Cette semaine : ${esc(wk.pr.blockLabel)}, semaine ${wk.pr.lvl + 1}/4</b>
        <span class="muted small">${wk.pr.light ? 'Semaine légère pour assimiler.' : 'Les 3 premières semaines montent en charge, la 4e est plus légère.'} Séance clé conseillée : ${esc(wk.pr.qual[0].title)}.</span>
        <a class="btn ghost small" href="#planifier">Choisir mes séances</a></div>
      <div class="label">Les règles de ton coach</div>
      <div class="card"><ul class="rules" style="padding-left:18px;margin:0">
        <li><b>Une seule séance dure par semaine</b> en plus de la sortie longue, le reste en endurance (répartition 80/20, Seiler).</li>
        <li><b>Sortie longue +10 % maximum</b> par rapport à ta plus longue des 30 derniers jours (Frandsen 2025, 5 205 coureurs).</li>
        <li><b>4e semaine plus légère</b> dans chaque bloc.</li>
        <li><b>Allures tirées de ta forme du jour</b>, pas de l’objectif : l’allure objectif arrive dans les séances quand tu en es proche.</li>
        <li><b>Fatigue 4/5 deux fois de suite</b> : fractionné allégé de 30 %, même intensité.</li>
        <li><b>Douleur 3/5</b> : sortie longue raccourcie. Douleur 4/5 ou répétée : plus de fractionné, footing seulement.</li>
        <li><b>Fractionné raté</b> : déplacé sur un footing à venir, jamais collé à la sortie longue. Un footing raté n’est pas rattrapé.</li>
        <li><b>Prédictions</b> : moyenne VDOT (Daniels) et Riegel, progrès réaliste de 0,12 à 0,25 point de VDOT par semaine.</li>
      </ul><span class="muted small">Règles reprises des coachs open source OpenRun, strava-running-coach et Long Run Hybrid Coach.</span></div>
    </section>`;
}

function viewDonnees() {
  const s = st(), cal = D.calibration(), hr = D.hrMax(), z = D.zones();
    const nRuns = D.cleanRuns().length;
  return `<section class="top"><h1>Données et montre</h1></section>
    <section class="pad">
      <div class="card"><div class="between"><b>intervals.icu</b><span class="pill ${s.icu ? '' : 'hard'}">${s.icu ? 'Reliée' : 'Non reliée'}</span></div>
        ${s.icu ? `<span class="muted small">${s.icu.name ? esc(s.icu.name) + ' · ' : ''}${nRuns} courses · dernière synchro ${s.lastSync ? esc(new Date(s.lastSync).toLocaleString('fr-FR')) : 'jamais'}</span>
          <button class="btn" data-act="sync">Synchroniser maintenant</button>
          <input type="date" id="diag-date" value="${ui.diagDate || D.ymd(new Date())}" style="max-width:150px"><button class="btn ghost small" data-act="diag">Diagnostic du jour</button>
          ${ui.diag ? `<span class="muted small" id="diag-info">${esc(ui.diagInfo || '')}</span><textarea id="diag-txt" readonly rows="6" style="width:100%;font-size:11px">${esc(ui.diag)}</textarea><button class="btn small" data-act="diag-copy">Copier</button>` : ''}
          <details open><summary class="muted small">Pour que les séances arrivent sur la montre</summary><ol class="small" style="padding-left:18px">
            <li>Sur intervals.icu : Settings > Connections > Garmin, coche « Upload planned workouts ».</li>
            <li>Settings > Run > Threshold pace : mets <b>${D.fmtPace(C.paces(currentP(), s.goals.pace10, s.goals.pace20).seuil)}/km</b>. Sans ça, les allures n’arrivent pas sur la montre.</li>
            <li>Sur la montre : Entraînement > Exercices, ou le calendrier du jour.</li></ol></details>
          <button class="btn ghost small" data-act="disconnect">Délier</button>`
        : `<ol class="small" style="padding-left:18px;margin:0">
            <li>Crée un compte gratuit sur <b>intervals.icu</b> (avec Google, 30 secondes).</li>
            <li>Settings > Connections : relie <b>Garmin Connect</b> et coche « Upload planned workouts ».</li>
            <li>Settings > Developer Settings (tout en bas) : génère une <b>API key</b> et copie-la.</li>
            <li>Settings > Run > <b>Threshold pace</b> : mets <b>${D.fmtPace(C.paces(currentP(), s.goals.pace10, s.goals.pace20).seuil)}/km</b> (sinon les allures n’arrivent pas sur la montre).</li></ol>
          <label class="field">Clé API<input id="i-key" type="password" autocomplete="off" value="${esc(s.settings.icuKey)}"></label>
          <details><summary class="muted small">Identifiant athlète (facultatif)</summary><label class="field">Athlete ID<input id="i-ath" value="${esc(s.settings.icuAthlete)}" placeholder="0"></label><span class="muted small">Laisse 0 : intervals.icu reconnaît ton compte grâce à la clé.</span></details>
          <button class="btn" data-act="connect">Relier intervals.icu</button>
          <span class="muted small">La clé reste dans ce téléphone. Seules les courses faites avec la montre arrivent : celles du téléphone via Strava ne passent pas.</span>`}
      </div>
      <div class="card"><b>Mon historique</b><span class="muted small">${D.runs().filter((a) => !a.id.startsWith('icu:')).length} courses importées de ton export Strava.</span>
        <label class="btn ghost small" style="cursor:pointer">Importer un historique<input type="file" accept="application/json" id="imp-hist" hidden></label></div>
      <div class="hero" style="border-radius:18px;padding:16px"><b>Calibrage téléphone → Garmin</b>
        <div class="row" style="align-items:baseline"><span class="huge" style="font-size:36px;white-space:nowrap">${cal.n ? Math.abs((cal.factor - 1) * 100).toFixed(1).replace('.', ',') + ' %' : '–'}</span><span class="sub">${cal.n ? (cal.factor >= 1 ? 'plus rapide sur le téléphone que sur la Garmin' : 'plus lent sur le téléphone que sur la Garmin') : ''}</span></div>
        <span class="sub">${cal.n ? `Calculé sur ${cal.n} courses enregistrées à la fois au téléphone et à la Forerunner. Appliqué aux courses faites uniquement au téléphone.` : 'Il faut des courses enregistrées à la fois au téléphone et à la montre.'}</span>
        ${cal.pairs.slice(-3).reverse().map((p) => `<div class="between small" style="background:rgba(255,255,255,.08);padding:8px 10px;border-radius:10px"><span>${esc(D.shortDate(D.parseYmd(p.garmin.start.slice(0, 10))))}</span><span>Tél. ${D.fmtPace(p.phone.moving / p.phone.distance * 1000)} · Garmin ${D.fmtPace(p.garmin.moving / p.garmin.distance * 1000)}</span></div>`).join('')}
      </div>
      <div class="card"><b>Mes repères</b>
        <div class="list-row"><span class="muted">Allure seuil (Threshold pace)</span><b>${D.fmtPace(C.paces(currentP(), s.goals.pace10, s.goals.pace20).seuil)}/km</b></div>
        <div class="list-row"><span class="muted">FC max</span><b>${hr.value} bpm (${esc(hr.method)})</b></div>
        ${z.map((x) => `<div class="list-row"><span class="muted">${x.z}</span><b>${x.lo}–${x.hi} bpm</b></div>`).join('')}
        <span class="muted small">FC au poignet : à prendre comme un repère, pas au battement près.</span></div>
      <div class="card"><div class="between"><b>Version de l’appli</b><span class="muted small">${APP_VERSION}</span></div><span class="muted small">Si une nouveauté n’apparaît pas, force la mise à jour. Tes données ne sont pas touchées.</span><button class="btn ghost small" data-act="force-update">Mettre à jour l’appli</button></div>
      <div class="card"><b>Sauvegarde</b><span class="muted small">Tes données vivent dans ce téléphone. Fais une sauvegarde de temps en temps.</span>
        <div class="grid2"><button class="btn ghost small" data-act="export">Exporter</button><label class="btn ghost small" style="cursor:pointer">Importer<input type="file" accept="application/json" id="imp" hidden></label></div>
        <button class="btn ghost small" data-act="reset" style="border-color:var(--warnink);color:var(--warnink)">Tout effacer</button></div>
    </section>`;
}

// ---------- routeur ----------
const routes = { plan: viewPlan, semaine: viewSemaine, seance: viewSeance, ressenti: viewRessenti, planifier: viewPlanifier, ajouter: viewAjouter, objectifs: viewObjectifs, progres: viewProgres, donnees: viewDonnees };
let lastRoute = '';
function render() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'semaine';
  const [name, ...rest] = h.split('/');
  const arg = rest.join('/');
  if (h !== lastRoute) { ui = {}; lastRoute = h; window.scrollTo(0, 0); }
  const fn = routes[name] || viewSemaine;
  try { $view.innerHTML = fn(arg); } catch (e) { console.error(e); $view.innerHTML = `<section class="pad"><div class="note warn">Oups, un écran a planté : ${esc(e.message)}</div><a class="btn" href="#semaine">Retour</a></section>`; }
  const tab = ['progres', 'donnees', 'plan'].includes(name) ? name : 'semaine';
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  try { checkPaliers(); } catch (e) { console.error(e); }
}
window.addEventListener('hashchange', render);

// ---------- actions ----------
$view.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'scale') { ui.fb.note = document.getElementById('f-note')?.value ?? ui.fb.note; keepManual(); ui.fb[b.dataset.k] = Number(b.dataset.v); render(); }
  if (act === 'save-fb') {
    ui.fb.note = document.getElementById('f-note')?.value || '';
    keepManual();
    const date = b.dataset.date, key = b.dataset.key;
    D.update((s) => {
      s.feedback[key] = { ...ui.fb, date, kind: b.dataset.kind || null };
      if (b.dataset.manual && ui.fb.km) {
        s.extras = s.extras.filter((x) => x.fbKey !== key);
        s.extras.push({ fbKey: key, date, type: 'Course saisie', km: D.num(ui.fb.km), min: D.num(ui.fb.min) || null });
      }
    });
    toast('Ressenti enregistré'); location.hash = '#semaine';
  }
  if (act === 'copy-garmin') {
    const s = findSession(b.dataset.key);
    try { await navigator.clipboard.writeText(C.garminText(s)); toast('Copié : colle-le dans tes notes, puis recrée-le dans Garmin Connect'); } catch { toast('Copie impossible : ouvre « Voir le texte à recopier »'); }
  }
  if (act === 'day') { const i = Number(b.dataset.i); ui.cfg.days[i] = !ui.cfg.days[i]; if (ui.cfg.over) delete ui.cfg.over[i]; render(); }
  if (act === 'pick') { ui.cfg[b.dataset.f] = Number(b.dataset.v); render(); }
  if (act === 'save-plan' || act === 'send-week') {
    const home = act === 'send-week';
    const mon = home ? homeMon() : ui.planMon, k = D.ymd(mon), cfg = { ...(home ? weekCfg(mon) : ui.cfg), validated: true };
    D.update((s) => { s.plan.weeks[k] = cfg; });
    if (st().icu) {
      b.disabled = true; b.textContent = 'Envoi vers la montre…';
      try {
        const today = D.ymd(new Date());
        const sess = week(mon, cfg).sessions.filter((x) => x.date >= today);
        const end = D.ymd(D.addDays(mon, 7));
        const stale = Object.entries(st().sent).filter(([key, v]) => v.date >= today && v.date >= k && v.date < end && !sess.some((x) => x.key === key)).map(([key]) => key);
        await I.deleteSessions(stale);
        if (sess.length) await I.pushSessions(sess, C.icuText);
        toast('Semaine validée et envoyée : ' + sess.length + ' séance(s)');
      } catch (err) { toast('Semaine validée, mais envoi impossible : ' + err.message); }
    } else toast('Semaine validée');
    if (home) render(); else location.hash = '#semaine';
  }
  if (act === 'send-one') {
    const s = findSession(b.dataset.key);
    b.disabled = true; b.textContent = 'Envoi…';
    try { await I.pushSessions([s], C.icuText); toast('Séance envoyée vers ta montre'); } catch (err) { toast(err.message); }
    render();
  }
  if (act === 'sel-day') { if (dragJustEnded) return; ui.sel = Number(b.dataset.i); ui.editDay = false; ui.moving = false; ui.fix = false; ui.fixDraft = null; ui.ezKm = undefined; ui.ezS = undefined; render(); }
  if (act === 'fix-open') { ui.fix = !ui.fix; ui.fixDraft = null; render(); }
  if (act === 'fix-kind') { const km = document.getElementById('fix-km'); if (km) ui.fixDraft.km = km.value; ui.fixDraft.kind = ui.fixDraft.kind === b.dataset.v ? '' : b.dataset.v; render(); }
  if (act === 'fix-save' || act === 'fix-reset') {
    const mon = homeMon(), date = D.ymd(D.addDays(mon, ui.sel ?? (ui.wOff ? 0 : Math.round((D.parseYmd(D.ymd(new Date())) - mon) / 864e5))));
    const km = parseFloat(String(document.getElementById('fix-km')?.value || '').replace(',', '.'));
    D.update((s) => { s.dayFix = s.dayFix || {};
      if (act === 'fix-reset') delete s.dayFix[date];
      else s.dayFix[date] = { kind: ui.fixDraft.kind || null, km: isFinite(km) && km > 0 ? Math.round(km * 100) / 100 : null }; });
    ui.fix = false; ui.fixDraft = null;
    toast(act === 'fix-reset' ? 'Course remise comme enregistrée' : 'Course corrigée, semaine ajustée');
    render();
  }
  if (act === 'run-flag') { const id = b.dataset.id, v = b.dataset.v; D.update((s) => { s.runFlags = s.runFlags || {}; if (v) s.runFlags[id] = v; else delete s.runFlags[id]; }); toast(v === 'ok' ? 'Sortie validée' : v === 'out' ? 'Sortie exclue' : 'Choix annulé'); render(); return; }
  if (act === 'lvl-ok' || act === 'lvl-no') {
    const p = levelProp(), today = D.ymd(new Date());
    if (p) D.update((s) => { if (act === 'lvl-ok') s.level.hist = [...s.level.hist.filter((x) => x.d !== today), { d: today, P: p.to }]; s.level.dec = today; });
    if (p) toast(act === 'lvl-ok' ? 'Niveau 10 km : ' + D.fmtPace(p.to) + '/km' : 'Niveau inchangé');
    render(); return;
  }
  if (act === 'q30-ok' || act === 'q30-no') {
    const p = q30Prop();
    if (p) D.update((s) => { if (act === 'q30-ok') { s.goals.q30 = p.to; s.q30hist = [...(s.q30hist || []), { d: D.ymd(D.addDays(new Date(), 1)), v: p.to }]; } s.q30dec = p.upTo; });
    if (p) toast(act === 'q30-ok' ? 'Objectif 30/30 : ' + D.fmtPace(p.to) + '/km' : 'Objectif inchangé');
    render(); return;
  }
  if (act === 'frac-reload') { const id = b.dataset.id; D.update((s) => { delete (s.fractions || {})[id]; }); ui.fracLoad = {}; ui.fracErr = {}; render(); return; }
  if (act === 'dismiss') { dismissNote(b.closest('.note')); return; }
  if (act === 'go-day') { ui.sel = Number(b.dataset.i); ui.editDay = false; ui.moving = false; ui.fix = false; ui.fixDraft = null; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (act === 'wk-go') { ui.wOff = Number(b.dataset.v); ui.sel = undefined; ui.editDay = false; ui.moving = false; ui.fix = false; ui.kmDetail = false; render(); return; }
  if (act === 'km-detail') { ui.kmDetail = !ui.kmDetail; render(); }
  if (act === 'sync-now') { await doSync(b); }
  if (act === 'diag') { b.disabled = true; b.textContent = 'Lecture…'; try { const dd = ui.diagDate || document.getElementById('diag-date')?.value || D.ymd(new Date()), mon = D.monday(D.parseYmd(dd)), a = D.ymd(mon), z = D.ymd(D.addDays(mon, 7));
      // Planning de la semaine (sans clé ni ressenti) : réglages enregistrés, séances calculées, règles appliquées.
      let plan = null; try { const wk = week(mon), inW = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => (v && v.date ? v.date : k) >= a && (v && v.date ? v.date : k) < z));
        plan = { version: APP_VERSION, now: new Date().toISOString(), P: currentP(), est10k: D.est10k(), raw10k: (D.rawPredictions() || { targets: { 10000: {} } }).targets[10000].pace || null, level: st().level || null, cfg: st().plan.weeks[a] || null, start: st().plan.start, runsPerWeek: st().goals.runsPerWeek, unavail: st().goals.unavail, planLog: inW(st().planLog), sent: inW(st().sent), sessions: wk.sessions.map((x) => [x.date, x.kind, x.title, x.km, !!x.mine]), notes: wk.notes }; } catch (e) { plan = 'erreur : ' + e.message; }
      ui.diag = JSON.stringify({ date: dd, plan, events: await I.diagEvents(dd), acts: await I.diag(dd) }); const n = new Date(); ui.diagInfo = 'Diagnostic du ' + dd.slice(8, 10) + '/' + dd.slice(5, 7) + '/' + dd.slice(0, 4) + ' · lu à ' + String(n.getHours()).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0'); } catch (err) { ui.diag = 'Erreur : ' + err.message; } render(); return; }
  if (act === 'diag-copy') { const t = document.getElementById('diag-txt'); try { await navigator.clipboard.writeText(t.value); toast('Copié'); } catch { t.select(); document.execCommand('copy'); toast('Copié'); } return; }
  if (act === 'edit-day') { ui.editDay = !ui.editDay; ui.moving = false; render(); }
  if (act === 'cw-new') { ui.cw = { name: '', warm: 15, cool: 10, reps: 6, val: 400, unit: 'm', pace: 'p1k', rec: 90, idx: null }; render(); return; }
  if (act === 'cw-edit') { const i = Number(b.dataset.i); ui.cw = { ...st().customs[i], idx: i }; render(); return; }
  if (act === 'cw-cancel') { ui.cw = null; render(); return; }
  if (act === 'cw-del') { const i = Number(b.dataset.i); D.update((s) => { s.customs.splice(i, 1); }); toast('Séance supprimée de ta liste'); render(); return; }
  if (act === 'cw-save') {
    readCw();
    const c = { ...ui.cw }, idx = c.idx; delete c.idx;
    if (!c.name) c.name = (c.reps > 1 ? c.reps + ' × ' : '') + c.val + ' ' + ({ min: 'min', s: 's', m: 'm', km: 'km' }[c.unit]) + ' ' + C.CUSTOM_PACES[c.pace].toLowerCase();
    D.update((s) => { s.customs = s.customs || []; if (idx != null) s.customs[idx] = c; else s.customs.push(c); });
    ui.cw = null;
    const mon = homeMon(), day = ui.sel ?? (ui.wOff ? 0 : Math.round((D.parseYmd(D.ymd(new Date())) - mon) / 864e5));
    await changeDays((over) => { over[day] = { t: 'c', c }; }, [day], 'Séance « ' + c.name + ' » ajoutée');
    return;
  }
  if (act === 'set-day') {
    const day = Number(b.dataset.d), t = b.dataset.t, v = Number(b.dataset.v);
    // Heure et origine de chaque changement, pour le diagnostic (01/01/2027).
    const at = new Date().toISOString();
    if (t === 'r') await delWithUndo(day, (over) => { over[day] = { t: 'r', del: true, at, via: 'changer' }; }, 'Séance supprimée');
    else await changeDays((over) => { over[day] = { ...(t === 'q' || t === 'l' ? { t, i: v } : t === 'e' ? { t, km: v, s: b.dataset.s === '1' } : { t, c: { ...st().customs[v] } }), at, via: 'changer' }; }, [day], 'Séance du jour modifiée');
  }
  if (act === 'ez-km') { ui.ezKm = Math.max(3, Math.min(15, (ui.ezKm ?? (Number(document.querySelector('[data-act=set-day][data-t=e]')?.dataset.v) || 8)) + Number(b.dataset.v))); render(); return; }
  if (act === 'ez-s') { ui.ezS = b.getAttribute('aria-pressed') !== 'true'; render(); return; }
  if (act === 'del-day') { const day = Number(b.dataset.d); ui.moving = false; await delWithUndo(day, (over) => { over[day] = { t: 'r', del: true, at: new Date().toISOString(), via: 'supprimer' }; }, 'Séance supprimée'); }
  if (act === 'move-start') { ui.moving = !ui.moving; ui.editDay = false; render(); }
  if (act === 'move-to') { await moveSession(Number(b.dataset.from), Number(b.dataset.to)); }
  if (act === 'force-update') { b.textContent = 'Mise à jour…'; await forceUpdate(); }
  if (act === 'del-extra') { const i = Number(b.dataset.i); D.update((s) => { s.extras.splice(i, 1); }); toast('Séance supprimée'); render(); }
  if (act === 'manage') { ui.manage = !ui.manage; render(); }
  if (act === 'del-type') { const i = Number(b.dataset.i); D.update((s) => { s.addTypes.splice(i, 1); }); if (!st().addTypes.some((t) => t.name === ui.add.type)) ui.add.type = st().addTypes[0]?.name || ''; render(); }
  if (act === 'new-type') {
    const name = document.getElementById('nt-name').value.trim(), km = document.getElementById('nt-km').checked;
    if (!name || st().addTypes.some((t) => t.name.toLowerCase() === name.toLowerCase())) { toast(name ? 'Ce type existe déjà' : 'Donne un nom au type'); return; }
    D.update((s) => { s.addTypes.push({ name, km }); }); ui.add.type = name; render();
  }
  if (act === 'phase') {
    const v = Number(b.dataset.v);
    if (v !== (st().goals.phase || 1)) D.update((s) => { s.goals.phase = v; if (v === 2) s.plan.phase2Start = D.ymd(D.monday()); s.plan.weeks = {}; });
    toast(v === 2 ? 'Étape 20 km lancée' : 'Retour à l’étape 10 km'); render();
  }
  if (act === 'add-type') { ui.add.km = document.getElementById('a-km')?.value ?? ui.add.km; ui.add.date = document.getElementById('a-date')?.value || ui.add.date; ui.add.type = b.dataset.v; render(); }
  if (act === 'save-add') {
    const date = document.getElementById('a-date').value || D.ymd(new Date());
    const km = D.num(document.getElementById('a-km')?.value || '') || 0;
    D.update((s) => { s.extras.push({ date, type: ui.add.type, km }); });
    toast('Séance ajoutée'); location.hash = '#semaine';
  }
  if (act === 'goal') {
    const k = b.dataset.k, d = Number(b.dataset.d);
    const lim = { q30: [240, 480], easyHr: [110, 190], pace10: [240, 540], pace20: [240, 560], minKm: [10, 80], longKm: [8, 30], runsPerWeek: [2, 6], age: [14, 90] }[k];
    D.update((s) => { const cur = k === 'easyHr' ? D.easyCeil() : k === 'q30' ? Math.round(s.goals.q30 || C.paces(currentP(), s.goals.pace10, s.goals.pace20).vma) : s.goals[k]; s.goals[k] = Math.max(lim[0], Math.min(lim[1], cur + d)); });
    render();
  }
  if (act === 'unavail') {
    const v = Number(b.dataset.v);
    D.update((s) => { const u = new Set(s.goals.unavail || []); u.has(v) ? u.delete(v) : u.add(v); s.goals.unavail = [...u]; });
    toast((st().goals.unavail || []).includes(v) ? 'Noté : plus jamais de séance ce jour-là' : 'Jour de nouveau disponible');
    render();
  }
  if (act === 'ws') {
    const v = Number(b.dataset.v);
    if (v !== (st().goals.weekStart ?? 0)) D.update((s) => { s.goals.weekStart = v; s.plan.weeks = {}; s.plan.start = null; });
    render();
  }
  if (act === 'connect') {
    const key = document.getElementById('i-key').value.trim(), ath = document.getElementById('i-ath')?.value.trim() || '0';
    if (key.length < 10) { toast('Colle la clé API copiée sur intervals.icu'); return; }
    b.disabled = true; b.textContent = 'Vérification…';
    try { await I.connect(key, ath); toast('intervals.icu reliée, import de tes courses…'); await doSync(null); }
    catch (err) { toast(err.message); render(); }
  }
  if (act === 'sync') await doSync(b);
  if (act === 'disconnect') { I.disconnect(); render(); }
  if (act === 'export') {
    const blob = new Blob([JSON.stringify(st())], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'coach-course-' + D.ymd(new Date()) + '.json'; a.click();
  }
  if (act === 'reset') {
    if (b.dataset.sure) { D.reset(); toast('Tout est effacé'); render(); }
    else { b.dataset.sure = '1'; b.textContent = 'Touche encore pour confirmer'; }
  }
});
// ---------- changer, supprimer, déplacer une séance ----------
// Traduit une séance affichée en choix « à la main » (cfg.over) pour la semaine en cours.
function overOf(s, pr) {
  if (s.type === 'custom' && s.c) return { t: 'c', c: s.c };
  if (s.kind === 'quality') { const i = pr.qual.findIndex((o) => o.title === s.title); return { t: 'q', i: Math.max(0, i) }; }
  if (s.kind === 'long') { const i = pr.longs.findIndex((o) => o.title === s.title); return { t: 'l', i: Math.max(0, i) }; }
  return { t: 'e', km: Math.max(3, Math.round(s.km)), s: /lignes droites/.test(s.title) };
}
async function changeDays(mutate, days, msg) {
  const mon = homeMon(), k = D.ymd(mon), today = D.ymd(new Date());
  const before = week(mon).sessions;
  const cfg = structuredClone(weekCfg(mon));
  cfg.over = cfg.over || {};
  mutate(cfg.over, before);
  D.update((s) => { s.plan.weeks[k] = cfg; });
  ui.editDay = false; ui.moving = false;
  const after = week(mon).sessions;
  const hard = after.filter((x) => x.kind !== 'easy' && x.date >= today).map((x) => x.day).sort((a, b) => a - b);
  const tight = hard.some((d, i) => i && d - hard[i - 1] === 1);
  toast(msg + (tight ? '. Attention : deux séances dures d’affilée' : ''));
  if (st().icu) {
    try {
      const gone = before.filter((x) => x.date >= today && st().sent[x.key] && !after.some((y) => y.key === x.key)).map((x) => x.key);
      await I.deleteSessions(gone);
      const ns = after.filter((x) => days.includes(x.day) && x.date >= today);
      if (ns.length) { await I.pushSessions(ns, C.icuText); toast(msg + ' et montre à jour'); }
      else if (gone.length) toast(msg + ' et retirée de ta montre');
    } catch (err) { toast(msg + ', mais montre pas mise à jour : ' + err.message); }
  }
  render();
}
// Déplace la séance du jour « from » vers « to ». S'il y avait déjà une séance, les deux s'échangent.
async function moveSession(from, to) {
  if (from === to) return;
  const mon = homeMon(), today = D.ymd(new Date());
  const wk = week(mon), a = wk.sessions.find((x) => x.day === from), b = wk.sessions.find((x) => x.day === to);
  if (!a || D.ymd(D.addDays(mon, to)) < today) return;
  ui.sel = to;
  await changeDays((over) => {
    over[to] = overOf(a, wk.pr);
    over[from] = b && D.ymd(D.addDays(mon, from)) >= today ? overOf(b, wk.pr) : { t: 'r' };
  }, [from, to], b ? 'Séances échangées' : 'Séance déplacée au ' + D.dayN(to).toLowerCase());
}
// Balayer la semaine (gauche / droite) pour passer à la semaine suivante ou revenir.
let wsw = null;
$view.addEventListener('pointerdown', (e) => { if (e.target.closest('.hero') && !e.target.closest('.day[data-has="1"]') && location.hash.replace('#', '') in { '': 1, semaine: 1 }) wsw = { x: e.clientX, y: e.clientY }; });
$view.addEventListener('pointerup', (e) => {
  if (!wsw) return; const dx = e.clientX - wsw.x, dy = e.clientY - wsw.y; wsw = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) { const v = Math.max(-4, Math.min(1, (ui.wOff || 0) + (dx < 0 ? 1 : -1))); if (v !== (ui.wOff || 0)) { ui.wOff = v; ui.sel = undefined; ui.editDay = false; ui.moving = false; ui.fix = false; render(); } }
});
// Glisser une séance d'un jour à l'autre dans la bande des jours (doigt ou souris).
let drag = null, dragJustEnded = false;
function dayAt(x, y) { const el = document.elementFromPoint(x, y); const d = el && el.closest('.day'); return d ? Number(d.dataset.i) : null; }
$view.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.day[data-has="1"]');
  if (!el) return;
  drag = { from: Number(el.dataset.i), x: e.clientX, y: e.clientY, on: false, el };
});
$view.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 12) return;
  if (!drag.on) { drag.on = true; drag.el.classList.add('dragging'); }
  e.preventDefault();
  const to = dayAt(e.clientX, e.clientY);
  document.querySelectorAll('.day.drop').forEach((d) => d.classList.remove('drop'));
  const t = to != null && document.querySelector('.day[data-i="' + to + '"][data-ok="1"]');
  if (t && to !== drag.from) t.classList.add('drop');
});
const endDrag = async (e) => {
  if (!drag) return;
  const d = drag; drag = null;
  document.querySelectorAll('.day.drop,.day.dragging').forEach((x) => x.classList.remove('drop', 'dragging'));
  if (!d.on) return;
  dragJustEnded = true; setTimeout(() => { dragJustEnded = false; }, 350);
  const to = e.type === 'pointerup' ? dayAt(e.clientX, e.clientY) : null;
  const ok = to != null && document.querySelector('.day[data-i="' + to + '"][data-ok="1"]');
  if (ok && to !== d.from) await moveSession(d.from, to);
};
$view.addEventListener('pointerup', endDrag);
$view.addEventListener('pointercancel', endDrag);

// Date du diagnostic (31/12 : elle revenait à aujourd'hui à chaque rendu) : gardée, et l'ancien texte effacé.
const diagDate = (e) => { if (e.target && e.target.id === 'diag-date') { ui.diagDate = e.target.value; if (ui.diag) { ui.diag = ''; ui.diagInfo = ''; const t = document.getElementById('diag-txt'); if (t) render(); } } };
$view.addEventListener('input', diagDate);
$view.addEventListener('change', async (e) => {
  diagDate(e);
  if (e.target.id === 'imp-hist' && e.target.files[0]) {
    try { const obj = JSON.parse(await e.target.files[0].text()); const list = Array.isArray(obj) ? obj : obj.activities; if (!Array.isArray(list)) throw new Error(); const n = D.mergeActivities(list); toast(n + ' course(s) ajoutée(s)'); render(); }
    catch { toast('Fichier non reconnu'); }
  }
  if (e.target.id === 'imp' && e.target.files[0]) {
    try { const obj = JSON.parse(await e.target.files[0].text()); if (!obj.goals) throw new Error(); D.replaceAll(obj); toast('Sauvegarde importée'); render(); }
    catch { toast('Fichier non reconnu'); }
  }
});
function keepManual() {
  const km = document.getElementById('f-km'), mn = document.getElementById('f-min');
  if (km) ui.fb.km = km.value; if (mn) ui.fb.min = mn.value;
}

async function doSync(btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Synchronisation…'; }
  try {
    const r = await I.sync();
    ensureLevel();
    // 31/12 : un footing avec lignes droites envoyé en 2026-12-31.5 (étape à distance avant les lignes droites)
    // est renvoyé une fois au bon format (une seule étape ouverte, lancée par Lap).
    if (st().icu && !st().lapFix315) {
      const today = D.ymd(new Date());
      const ss = [0, 7].flatMap((o) => week(D.addDays(D.monday(), o)).sessions).filter((x) => x.date >= today && st().sent[x.key] && x.steps.some((t) => t.stride));
      if (ss.length) await I.pushSessions(ss, C.icuText);
      D.update((s) => { s.lapFix315 = true; });
    }
    if (btn || r.added) toast((r.added ? r.added + ' nouvelle(s) course(s)' : 'Déjà à jour') + (r.skipped ? ' · ' + r.skipped + ' venue(s) de Strava ignorée(s)' : ''));
  } catch (err) { if (btn) toast(err.message); }
  render();
}

// Pour les tests automatiques du planning (lecture seule).
window.__coach = { week: (mon) => week(mon), monday: () => D.monday(), addDays: D.addDays, ymd: D.ymd };

// ---------- démarrage ----------
(function start() {
  // 01/01/2027 : niveau 10 km figé à la prédiction du moment (6:40 chez Maé), puis ne bouge qu'après « Accepter ».
  ensureLevel();
  // Choix de Maé (20/12) : objectif des 30/30 relevé à 5:45, une seule fois (réglable ensuite dans Mes objectifs).
  if (!st().q30set) D.update((s) => { if (!s.goals.q30) s.goals.q30 = 345; s.q30set = true; });
  // Le 30/30 du 21/12 a été soumis à Maé directement : les propositions repartent des séances suivantes.
  if (!st().q30dec) D.update((s) => { s.q30dec = '2026-12-21'; });
  // 21/12 : Maé a choisi de passer l'objectif 30/30 de 5:45 à 5:35 (une seule fois).
  // Historique des objectifs 30/30 : 5:56 (calculé) jusqu'au 20/12, 5:45 à partir du 21/12, 5:35 ensuite.
  if (!st().q30hist) D.update((s) => { s.q30hist = [{ d: '', v: 356 }, { d: '2026-12-21', v: 345 }, { d: '2026-12-22', v: 335 }]; });
  if (!st().q30v335) D.update((s) => { if (!s.goals.q30 || s.goals.q30 === 345) s.goals.q30 = 335; s.q30v335 = true; });
  // 21/12 soir : Maé recale l'objectif 30/30 sur ce qu'elle tient vraiment (5:15), y compris pour
  // ses séances du 14 et du 21/12 (exception voulue) ; ensuite seulement de petites marches validées.
  if (!st().q30v315) D.update((s) => { s.goals.q30 = 315; s.q30hist = [{ d: '', v: 356 }, { d: '2026-12-14', v: 315 }]; s.q30dec = '2026-12-21'; s.q30v315 = true; });
  render();
  const autoSync = () => { if (st().icu && (!st().lastSync || Date.now() - Date.parse(st().lastSync) > 10 * 60e3)) doSync(null); };
  autoSync();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoSync(); });
})();

// Mises à jour : le service worker vérifie à chaque ouverture et quand l'appli revient au premier plan.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
export async function forceUpdate() {
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
    await Promise.all(regs.map((r) => r.unregister()));
    const ks = await caches.keys();
    await Promise.all(ks.map((k) => caches.delete(k)));
  } catch {}
  location.replace(location.pathname + '?v=' + Date.now() + location.hash);
}
