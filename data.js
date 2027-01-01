// Stockage local et analyses (calibrage, FC, allure 10 km, volume).
const KEY = 'coach-course.v1';

const DEFAULT = {
  settings: { icuKey: '', icuAthlete: '0' },
  icu: null, // { name } une fois la connexion vérifiée
  lastSync: null,
  activities: [],
  goals: { easyHr: null, pace10: 355, pace20: 360, minKm: 30, longKm: 20, runsPerWeek: 3, age: 30, weekStart: 0, phase: 1 },
  plan: { start: null, phase2Start: null, weeks: {} },
  sent: {}, // clé de séance -> { date, at } envoyée sur intervals.icu
  addTypes: [{ name: 'Tapis chez le kiné', km: true }, { name: 'Course sans montre', km: true }, { name: 'Renfo', km: false }],
  feedback: {},
  extras: [],
};

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULT);
    const s = JSON.parse(raw);
    return { ...structuredClone(DEFAULT), ...s, goals: { ...DEFAULT.goals, ...(s.goals || {}) }, settings: { ...DEFAULT.settings, ...(s.settings || {}) }, plan: { ...DEFAULT.plan, ...(s.plan || {}) }, addTypes: (s.addTypes || DEFAULT.addTypes).filter((t) => t.name !== 'Yoga') };
  } catch (e) {
    return structuredClone(DEFAULT);
  }
}

export function get() { return state; }
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn('save failed', e); }
}
export function update(fn) { fn(state); save(); }
export function replaceAll(obj) { localStorage.setItem(KEY, JSON.stringify(obj)); state = load(); save(); }
// Ajoute un historique (fichier préparé à partir de l'export Strava) sans toucher au reste.
export function mergeActivities(list) {
  const known = new Set(state.activities.map((a) => a.id));
  let n = 0;
  for (const a of list) if (a && a.id && !known.has(a.id)) { state.activities.push(a); known.add(a.id); n++; }
  save();
  return n;
}
export function reset() { state = structuredClone(DEFAULT); save(); }

// ---------- dates ----------
export function ymd(d) {
  const x = new Date(d);
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
}
export function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
// Début de semaine : dimanche (0, comme Garmin) ou lundi (1, comme Strava), au choix.
export function monday(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const ws = state.goals.weekStart ?? 0;
  x.setDate(x.getDate() - ((x.getDay() - ws + 7) % 7));
  return x;
}
export function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
const L_BY_JS = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
const N_BY_JS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
// Jour de la semaine (getDay) de la position i (0 = premier jour de la semaine).
export function wd(i) { return ((state.goals.weekStart ?? 0) + i) % 7; }
export function dayL(i) { return L_BY_JS[wd(i)]; }
export function dayN(i) { return N_BY_JS[wd(i)]; }
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export function dayLabel(d) { return N_BY_JS[d.getDay()] + ' ' + d.getDate(); }
export function dayNameOf(d) { return N_BY_JS[d.getDay()]; }
export function shortDate(d) { return d.getDate() + ' ' + MONTHS[d.getMonth()]; }

// ---------- formats ----------
export function fmtPace(sec) {
  if (!isFinite(sec) || sec <= 0) return '–';
  const s = Math.round(sec);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
export function fmtKm(m, dec = 1) { return (m / 1000).toFixed(dec).replace('.', ','); }
export function fmtDur(sec) {
  const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (h) return h + ' h ' + String(m).padStart(2, '0');
  return m + ' min' + (r && m < 10 ? ' ' + r + ' s' : '');
}
export function fmtTime(sec) {
  const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0');
}
export function parsePace(str) {
  const m = String(str).trim().match(/^(\d{1,2})[:'h,.](\d{1,2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}
export function num(str) { return Number(String(str).replace(',', '.').replace(/[^\d.]/g, '')); }

// ---------- activités ----------
const RUN_TYPES = new Set(['Run', 'TrailRun', 'VirtualRun']);

export function fromStrava(a) {
  const ext = String(a.external_id || '').toLowerCase();
  const device = ext.startsWith('garmin') ? 'garmin' : (a.manual ? 'manual' : 'phone');
  return {
    id: String(a.id), name: a.name, type: a.sport_type || a.type,
    start: a.start_date_local ? a.start_date_local.replace('Z', '') : a.start_date,
    startUtc: a.start_date,
    distance: a.distance || 0, moving: a.moving_time || 0, elapsed: a.elapsed_time || 0,
    avgHr: a.average_heartrate || null, maxHr: a.max_heartrate || null,
    elev: a.total_elevation_gain || 0, trainer: !!a.trainer, device,
  };
}

// Activité intervals.icu -> même format. Les activités venues de Strava arrivent vides
// (Strava interdit leur partage) : on les ignore.
export function fromIcu(a) {
  if (!a || !a.distance || !(a.moving_time || a.elapsed_time)) return null;
  const src = String(a.source || '').toUpperCase();
  return {
    id: 'icu:' + a.id, name: a.name || 'Course', type: a.type,
    start: String(a.start_date_local || '').replace('Z', ''), startUtc: a.start_date || a.start_date_local,
    distance: a.distance, moving: a.moving_time || a.elapsed_time, elapsed: a.elapsed_time || a.moving_time,
    avgHr: a.average_heartrate || null, maxHr: a.max_heartrate || null,
    elev: a.total_elevation_gain || 0, trainer: !!a.trainer, device: src === 'STRAVA' ? 'phone' : 'garmin',
  };
}

export function runs() {
  const list = state.activities.filter((a) => (RUN_TYPES.has(a.type) || /run/i.test(a.type || '')) && a.distance > 300 && a.moving > 60)
    .sort((a, b) => (a.startUtc < b.startUtc ? -1 : 1));
  // Une même course Garmin peut arriver deux fois (export Strava + intervals.icu) : on garde la plus récente source.
  const out = [];
  for (const a of list) {
    const dup = out.findIndex((b) => b.device === a.device && Math.abs(Date.parse(b.startUtc) - Date.parse(a.startUtc)) < 180e3 && Math.abs(b.distance - a.distance) < 0.05 * a.distance);
    if (dup < 0) out.push(a); else if (a.id.startsWith('icu:')) out[dup] = a;
  }
  return out;
}

// Pour chaque course téléphone, les enregistrements Garmin qui ont démarré pendant
// (ou jusqu'à 15 min avant) : une même sortie peut être coupée en plusieurs fichiers Garmin.
export function groups() {
  const all = runs();
  const g = all.filter((a) => a.device === 'garmin');
  const out = [];
  for (const pa of all.filter((a) => a.device === 'phone')) {
    const t0 = Date.parse(pa.startUtc), t1 = t0 + pa.elapsed * 1000;
    const gs = g.filter((ga) => { const t = Date.parse(ga.startUtc); return t >= t0 - 15 * 60e3 && t <= t1; });
    if (gs.length) out.push({ phone: pa, garmin: gs });
  }
  return out;
}

function median(xs) {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Doublons « propres » : une seule Garmin, distances cohérentes.
export function pairs() {
  return groups().filter((x) => x.garmin.length === 1).map((x) => ({ phone: x.phone, garmin: x.garmin[0] }))
    .filter((x) => { const r = x.phone.distance / x.garmin.distance; return r > 0.9 && r < 1.25 && x.garmin.moving > 0 && x.phone.moving > 0; });
}

// Facteur > 1 : le téléphone mesure plus vite que la Garmin.
export function calibration() {
  const ps = pairs();
  const ratios = ps.map((x) => (x.phone.distance / x.phone.moving) / (x.garmin.distance / x.garmin.moving));
  const f = median(ratios);
  return { factor: isFinite(f) ? f : 1, n: ratios.length, pairs: ps };
}

// Courses dédoublonnées, allures téléphone corrigées.
// Si la Garmin a enregistré l'essentiel de la sortie, on garde la Garmin ; sinon le téléphone corrigé.
export function cleanRuns() {
  const { factor } = calibration();
  const drop = new Set(), suspect = new Set(), names = new Map(), scale = new Map();
  for (const x of groups()) {
    const gDist = x.garmin.reduce((s, a) => s + a.distance, 0);
    if (gDist >= 0.85 * x.phone.distance / factor) {
      drop.add(x.phone.id);
      x.garmin.forEach((a) => names.set(a.id, x.phone.name));
      // Garmin nettement plus longue que le téléphone corrigé : distance douteuse.
      // Garmin nettement plus longue que le téléphone corrigé : aucun des deux n'est sûr,
      // on prend la moyenne des deux mesures (et la sortie compte un peu moins dans les prédictions).
      // Sauf si la montre a simplement tourné plus longtemps que le téléphone (téléphone coupé avant) :
      // là, la Garmin a raison.
      const gMov = x.garmin.reduce((s, a) => s + a.moving, 0);
      if (gDist > 1.05 * x.phone.distance / factor && gMov <= 1.1 * x.phone.moving) {
        const k = (gDist + x.phone.distance / factor) / 2 / gDist;
        x.garmin.forEach((a) => { suspect.add(a.id); scale.set(a.id, k); });
      }
    } else x.garmin.forEach((a) => drop.add(a.id));
  }
  return runs().filter((a) => !drop.has(a.id)).map((a) => {
    const corr = a.device === 'phone' ? factor : 1;
    // Choix faits à la main : « exclure » (bug GPS) ou « c'était bien moi » (on lui fait confiance).
    const ex = (state.runFlags || {})[a.id];
    const auto = suspect.has(a.id) || a.elapsed > 2 * a.moving + 600;
    return { ...a, name: names.get(a.id) || a.name, distC: a.distance / corr * (scale.get(a.id) || 1), speed: a.distance / corr * (scale.get(a.id) || 1) / a.moving, autoSuspect: auto, flag: ex || null, trusted: ex === 'ok', suspect: ex === 'out' || (auto && ex !== 'ok') };
  }).sort((a, b) => a.start < b.start ? -1 : 1);
}

export function hrMax() {
  const vals = runs().map((a) => a.maxHr).filter((v) => v && v > 120 && v < 225).sort((a, b) => a - b);
  const tanaka = Math.round(208 - 0.7 * state.goals.age);
  if (vals.length < 5) return { value: tanaka, method: 'formule (âge)' };
  const p95 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.95))];
  return p95 > tanaka ? { value: p95, method: 'tes courses' } : { value: tanaka, method: 'formule (âge)' };
}

// Plafond de FC pour les sorties faciles : réglable, sinon 78 % de la FC max.
export function easyCeil() { return state.goals.easyHr || Math.round(hrMax().value * 0.78); }
// Sorties faciles avec FC (montre) : ni fractionné ni test d'après le nom, et allure lente.
export const HARD_NAME = /(^|\W)(fr|fraction\w*|seuil|30.?30|c[oô]tes?|vma|test|tempo|max|\d+\s?[x×]\s?\d+\w*)(\W|$)/i;
export function easyRuns(list = cleanRuns(), days = 56) {
  const lim = ymd(addDays(new Date(), -days));
  const P = est10k(new Date(), list);
  return list.filter((r) => r.avgHr && r.distC >= 3000 && r.start.slice(0, 10) >= lim && !r.trainer && !HARD_NAME.test(r.name || '') && (!isFinite(P) || r.moving / r.distC * 1000 >= P * 1.06))
    .map((r) => ({ ...r, easyOk: r.avgHr <= easyCeil() }));
}

export function zones() {
  const m = hrMax().value;
  return [[0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 1]].map(([a, b], i) => ({ z: 'Z' + (i + 2), lo: Math.round(m * a), hi: Math.round(m * b) }));
}

// ---------- Prédictions (Daniels VDOT + Riegel, consensus = moyenne) ----------
export function vdot(dist, secs) {
  const t = secs / 60, v = dist / t;
  const vo2 = -4.6 + 0.182258 * v + 0.000104 * v * v;
  const pct = 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
  return vo2 / pct;
}
export function timeForVdot(V, dist) {
  let lo = dist / 500 * 60, hi = dist / 40 * 60;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (vdot(dist, mid) > V) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
export const TARGETS = [5000, 10000, 20000, 21097];
// Meilleurs efforts (sorties entières, distances corrigées) sur une fenêtre de jours.
// Fractionné : pauses et marche comprises, l'allure moyenne ne dit rien de ton niveau.
export const INTERVAL_NAME = /(^|\W)(fr|fraction\w*|30.?30|c[oô]tes?|\d+\s?[x×]\s?\d+\w*)(\W|$)/i;
// Prédictions : seulement des efforts continus d'au moins 4 km (pas de fractionné, pas de tapis).
export function rawPredictions(endDate = new Date(), list = cleanRuns(), days = 120) {
  const end = endDate.getTime(), start = end - days * 864e5;
  // Écarte les efforts invraisemblables (GPS fou) : VDOT > 6 % au-dessus du 3e meilleur.
  const all = list.filter((a) => a.distC >= 1600 && !a.trainer && !a.autoSuspect).map((a) => vdot(a.distC, a.moving)).sort((x, y) => y - x);
  const cap = all.length >= 5 ? all[2] * 1.06 : Infinity;
  // Allure invraisemblable (bug GPS) : sortie écartée, pas ramenée au plafond (sinon une seule
  // course fausse et ancienne tient la courbe et la fait baisser semaine après semaine).
  const outliers = [];
  const eff = list.filter((a) => { const t = parseYmd(a.start.slice(0, 10)).getTime(); if (!(t <= end && t >= start && a.distC >= 4000 && !a.trainer && !INTERVAL_NAME.test(a.name || ''))) return false; if (vdot(a.distC, a.moving) > cap) { outliers.push(a); return false; } return true; });
  if (!eff.length) return null;
  // Pas de coupure nette : une course compte pleinement pendant 30 jours, puis perd 0,4 point de VDOT
  // par mois (la forme se perd doucement si on ne la confirme pas).
  const age = (a) => (end - parseYmd(a.start.slice(0, 10)).getTime()) / 864e5;
  // Fiabilité : on garde toutes les sorties, mais une sortie au gros écart téléphone / montre compte
  // 1 point de moins.
  const rel = (a) => { const v = vdot(a.distC, a.moving); return a.autoSuspect ? v - 1 : v; };
  const adj = (a) => rel(a) - 0.4 * Math.max(0, age(a) - 30) / 30;
  // Un test (nom contenant « test » ou « max ») compte double, mais ne remplace pas le calcul :
  // on fait la moyenne pondérée des 3 meilleurs efforts (jours différents), la meilleure pèse le plus.
  const isTest = (a) => /(^|\W)(test|max)(\W|$)/i.test(a.name || '');
  const byDay = new Map();
  for (const a of eff) { const v = adj(a), k = a.start.slice(0, 10); if (!byDay.has(k) || v > byDay.get(k).v) byDay.set(k, { v, a }); }
  const ranked = [...byDay.values()].sort((x, y) => y.v - x.v);
  let best = ranked[0], isolated = null;
  // Une perf isolée ne fait pas tout bouger : tant qu'une 2e course (un autre jour) ne la confirme pas,
  // on ne dépasse pas la 2e meilleure de plus de 0,5 point de VDOT.
  const second = ranked.find((x) => x.a.start.slice(0, 10) !== best.a.start.slice(0, 10));
  if (second && !best.a.trusted && best.v > second.v + 0.5) { isolated = best.a; best = { v: second.v + 0.5, a: best.a }; }
  const top = [best, ...ranked.slice(1, 3)];
  const w = top.map((x, i) => [3, 2, 1][i] * (isTest(x.a) ? 2 : 1));
  const vMix = top.reduce((t, x, i) => t + x.v * w[i], 0) / w.reduce((t, x) => t + x, 0);
  best = { v: Math.min(best.v, vMix), a: best.a };
  const out = { vdot: best.v, from: best.a, isolated, outliers, used: top.map((x) => x.a), targets: {} };
  const raw = vdot(best.a.distC, best.a.moving) ;
  for (const D of TARGETS) {
    const tV = timeForVdot(best.v, D);
    // Riegel depuis la même course, avec le même vieillissement.
    const tR0 = best.a.distC >= D * 0.4 ? best.a.moving * Math.pow(D / best.a.distC, 1.06) : Infinity;
    const tR = isFinite(tR0) ? tR0 * timeForVdot(best.v, D) / timeForVdot(raw, D) : Infinity;
    const cons = isFinite(tR) ? (tV + tR) / 2 : tV;
    out.targets[D] = { vdot: tV, riegel: isFinite(tR) ? tR : null, cons, pace: cons / (D / 1000), rFrom: best.a };
  }
  return out;
}
// Niveau stable (01/01/2027, choix de Maé, inspiré d'OpenRun) : la prédiction affichée et les allures
// viennent d'un niveau 10 km enregistré (state.level.hist = [{ d, P }]). Il ne bouge plus quand une course
// vieillit ou sort de la fenêtre : seulement après une proposition acceptée dans l'appli.
export function levelAt(date = new Date()) {
  const h = ((state.level || {}).hist || []).filter((x) => x.d <= ymd(date));
  return h.length ? h[h.length - 1].P : null;
}
export function predictions(endDate = new Date(), list = cleanRuns(), days = 120) {
  const raw = rawPredictions(endDate, list, days);
  const P = levelAt(endDate);
  if (P == null) return raw;
  const V = vdot(10000, P * 10), targets = {};
  for (const D of TARGETS) { const t = timeForVdot(V, D); targets[D] = { vdot: t, riegel: null, cons: t, pace: t / (D / 1000), rFrom: raw ? raw.from : null }; }
  targets[10000].pace = P; targets[10000].cons = P * 10;
  return { ...(raw || { from: null, isolated: null, outliers: [], used: [] }), vdot: V, level: true, raw, targets };
}
// Records : meilleure course d'au moins la distance, ramenée à la distance (allure moyenne × distance).
// Mêmes filtres que les prédictions (pas de tapis, pas de GPS fou).
export function records(list = cleanRuns(), dists = [5000, 10000, 20000]) {
  const all = list.filter((a) => a.distC >= 1600 && !a.trainer && !a.suspect).map((a) => vdot(a.distC, a.moving)).sort((x, y) => y - x);
  const cap = all.length >= 5 ? all[2] * 1.06 : Infinity;
  const out = {};
  for (const T of dists) {
    let best = null;
    for (const a of list) {
      if (a.distC < T * 0.98 || a.trainer || INTERVAL_NAME.test(a.name || '') || vdot(a.distC, a.moving) > cap) continue;
      const t = a.moving * T / a.distC;
      if (!best || t < best.time) best = { time: t, pace: t / (T / 1000), run: a };
    }
    out[T] = best;
  }
  return out;
}
// Allure 10 km actuelle (s/km), utilisée pour les allures d'entraînement.
export function est10k(endDate = new Date(), list = cleanRuns()) {
  const p = predictions(endDate, list);
  return p ? p.targets[10000].pace : NaN;
}
// Objectif réaliste : gain de 0,12 à 0,25 VDOT par semaine (OpenRun / Daniels).
export function goalEta(goalPace, dist, pred) {
  if (!pred) return null;
  const need = vdot(dist, goalPace * dist / 1000);
  const gap = need - pred.vdot;
  if (gap <= 0) return { reached: true, need, gap: 0 };
  return { reached: false, need, gap, wMin: Math.ceil(gap / 0.25), wMax: Math.ceil(gap / 0.12) };
}

// Corrections à la main, sauf le total de km quand la montre a depuis envoyé au moins autant :
// les vraies données reprennent la main (le type de séance choisi reste).
export function fixes(list = cleanRuns()) {
  const out = {};
  for (const [k, f] of Object.entries(state.dayFix || {})) {
    // Dès que la montre a envoyé ce jour-là au moins l'essentiel des km, on reprend les km Garmin.
    const g = runs().filter((r) => r.start.slice(0, 10) === k && r.device === 'garmin').reduce((t, r) => t + r.distance, 0) / 1000;
    out[k] = f.km != null && g >= f.km * 0.8 ? { ...f, km: null } : f;
  }
  return out;
}
export function weekKm(mon, list = cleanRuns()) {
  const a = ymd(mon), b = ymd(addDays(mon, 7)), fix = fixes(list);
  const inW = (k) => k >= a && k < b;
  let m = list.filter((r) => inW(r.start.slice(0, 10)) && !(fix[r.start.slice(0, 10)] && fix[r.start.slice(0, 10)].km != null)).reduce((s, r) => s + r.distC, 0);
  for (const [k, f] of Object.entries(fix)) if (inW(k) && f.km != null) m += f.km * 1000;
  m += state.extras.filter((e) => e.date >= a && e.date < b && e.km).reduce((s, e) => s + e.km * 1000, 0);
  return m;
}

export function runsOn(dateStr, list = cleanRuns()) { return list.filter((r) => r.start.slice(0, 10) === dateStr); }

// Course(s) d'un jour, avec la correction faite à la main (type de séance, km) s'il y en a une.
export const KIND_LABEL = { quality: 'Fractionné', long: 'Sortie longue', easy: 'Footing' };
export function dayDone(dateStr, list = cleanRuns()) {
  const rs = runsOn(dateStr, list), fx = fixes(list)[dateStr];
  if (!rs.length && !fx) return null;
  const km = fx && fx.km != null ? fx.km : rs.reduce((t, r) => t + r.distC, 0) / 1000;
  return { km, kind: (fx && fx.kind) || null, runs: rs, fixed: !!fx };
}

// Fatigue moyenne des 2 dernières séances notées (0-5).
export function recentFatigue() {
  const f = Object.values(state.feedback).filter((x) => x.date).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 2);
  if (f.length < 2) return 0;
  return Math.min(...f.map((x) => x.fatigue ?? 0));
}
// Volume moyen des 4 dernières semaines complètes (km).
export function avg4(list = cleanRuns()) {
  const m = monday();
  let t = 0;
  for (let i = 1; i <= 4; i++) t += weekKm(addDays(m, -7 * i), list);
  return t / 4000;
}
// Plus longue course des 30 derniers jours (km, corrigée).
export function longest30(list = cleanRuns()) {
  const lim = ymd(addDays(new Date(), -30));
  return list.filter((r) => r.start.slice(0, 10) >= lim).reduce((m, r) => Math.max(m, r.distC / 1000), 0);
}

export function painLog() { return Object.values(state.feedback).filter((f) => f.date && f.pain).map((f) => ({ date: f.date, pain: f.pain })); }
export function recentPain(days = 7) {
  const lim = ymd(addDays(new Date(), -days));
  let max = 0, n3 = 0;
  for (const f of Object.values(state.feedback)) {
    if (f.date >= lim) { max = Math.max(max, f.pain || 0); if ((f.pain || 0) >= 3) n3++; }
  }
  return { max, n3 };
}

// Paliers vers l'objectif 10 km (un objectif à la fois). Un palier est atteint par une course
// continue (pas de fractionné, pas de tapis, mesure fiable) d'au moins la distance, à l'allure
// moyenne demandée ou plus vite (échelle Garmin).
export function milestones(list = cleanRuns()) {
  const g = state.goals.pace10;
  // Ordre et règles choisis par Maé (18/12) : prédiction (ou course) pour les paliers intermédiaires,
  // vraie course pour le 5 km et pour l'objectif final.
  const steps = [
    { id: '10k-620', dist: 10000, pace: 380, via: 'pred', label: '10 km à 6:20/km', msg: 'Plus de 15 secondes gagnées au kilo depuis ton record de décembre !' },
    { id: '5k-600', dist: 5000, pace: 360, via: 'run', label: '5 km sous 6:00/km', msg: 'La vitesse est là, maintenant on l’étire sur la distance !' },
    { id: '10k-610', dist: 10000, pace: 370, via: 'pred', label: '10 km à 6:10/km', msg: 'Tu te rapproches des 6:00. Ton endurance à allure progresse !' },
    { id: '10k-600', dist: 10000, pace: 360, via: 'pred', label: '10 km sous 6:00/km', msg: 'Le cap symbolique est passé. L’objectif n’est plus très loin !' },
    { id: '10k-goal', dist: 10000, pace: g, via: 'run', final: true, label: '10 km à ' + fmtPace(g) + '/km', msg: 'Tout ce travail paie. 🏆' },
  ].filter((m) => m.final || m.pace > g + 0.5);
  // Mêmes garde-fous que les records : pas de tapis, pas de fractionné, pas de mesure douteuse ou aberrante.
  const all = list.filter((a) => a.distC >= 1600 && !a.trainer && !a.suspect).map((a) => vdot(a.distC, a.moving)).sort((x, y) => y - x);
  const cap = all.length >= 5 ? all[2] * 1.06 : Infinity;
  const ok = list.filter((a) => !a.trainer && !a.suspect && !INTERVAL_NAME.test(a.name || '') && vdot(a.distC, a.moving) <= cap);
  const predAt = (days) => { try { const p = predictions(addDays(new Date(), -days), list); return p ? p.targets : null; } catch (e) { return null; } };
  const pred = predAt(0), today = ymd(new Date()), kept = state.celebrated || {};
  return steps.map((m) => {
    const runs = ok.filter((a) => a.distC >= m.dist * 0.98);
    const hit = runs.filter((a) => a.moving / a.distC * 1000 <= m.pace + 0.5).sort((a, b) => (a.start < b.start ? -1 : 1))[0];
    const best = runs.reduce((b, a) => Math.min(b, a.moving / a.distC * 1000), Infinity);
    const pp = pred && pred[m.dist] ? pred[m.dist].pace : null;
    const done = kept[m.id] || (hit ? hit.start.slice(0, 10) : m.via === 'pred' && pp != null && pp <= m.pace + 0.5 ? today : null);
    const out = { ...m, done, best: isFinite(best) ? best : null, pred: pp };
    // Objectif final : ne le tenter que si la prédiction est sous l'objectif avec 5 s/km de marge,
    // et ce depuis 3 semaines (aujourd'hui, il y a 7 et 14 jours) : mettre toutes les chances de son côté.
    if (m.final) {
      out.margin = 5;
      out.ready = !done && [0, 7, 14].every((d) => { const t = d ? predAt(d) : pred; return t && t[10000] && t[10000].pace <= m.pace - 5; });
    }
    return out;
  });
}

// Fractions retrouvées dans la trace seconde par seconde (temps, distance) : quand la montre n'a pas
// de circuits calés sur les fractions, intervals.icu découpe des morceaux approximatifs (19 à 41 s pour
// des 30 s). On repère ici les passages rapides : vitesse lissée sur 5 s, seuil à mi-chemin entre
// l'allure rapide et l'allure lente (2 groupes), petits trous de 3 s recollés, morceaux de 8 s au moins.
export function fastSegments(t, d, Lwant = 0) {
  const n = Math.min(t.length, d.length);
  if (n < 30) return [];
  const v = [];
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2); v.push(t[b] > t[a] ? (d[b] - d[a]) / (t[b] - t[a]) : 0); }
  const moving = v.filter((x) => x > 1);
  if (moving.length < 30) return [];
  let c1 = Math.min(...moving), c2 = Math.max(...moving);
  for (let it = 0; it < 30; it++) {
    const lo = moving.filter((x) => Math.abs(x - c1) <= Math.abs(x - c2)), hi = moving.filter((x) => Math.abs(x - c1) > Math.abs(x - c2));
    if (!lo.length || !hi.length) break;
    c1 = lo.reduce((s, x) => s + x, 0) / lo.length; c2 = hi.reduce((s, x) => s + x, 0) / hi.length;
  }
  if (c2 < c1 * 1.25) return []; // allure trop régulière : pas de fractions
  const thr = (c1 + c2) / 2, segs = [];
  let s0 = -1;
  for (let i = 0; i <= n; i++) {
    const fast = i < n && v[i] >= thr;
    if (fast && s0 < 0) s0 = i;
    if (!fast && s0 >= 0) {
      const last = segs[segs.length - 1];
      if (last && t[s0] - t[last.i1] <= 3) last.i1 = i - 1; else segs.push({ i0: s0, i1: i - 1 });
      s0 = -1;
    }
  }
  // Allure d'une fraction = distance parcourue sur toute sa durée (30 s pour un 30/30, départ et fin
  // compris, comme le circuit de la montre) : on cale une fenêtre de cette durée sur l'effort. Durée = médiane des passages rapides, arrondie à 5 s (28 → 30).
  // On cale la fenêtre au milieu de chaque passage rapide.
  const raw = segs.map(({ i0, i1 }) => ({ i0, i1, secs: t[i1] - t[i0], dist: d[i1] - d[i0] })).filter((x) => x.secs >= 8 && x.dist > 0 && x.dist / x.secs >= thr * 0.95);
  if (!raw.length) return [];
  const med = raw.map((x) => x.secs).sort((a, b) => a - b)[raw.length >> 1];
  const L = Lwant > 0 ? Lwant : Math.max(10, Math.round(med / 5) * 5); // durée prévue de la fraction si connue
  const out = raw.map((x) => {
    // Fenêtre centrée sur l'effort (le milieu du passage rapide) : pas de « meilleure fenêtre », qui
    // choisirait les erreurs GPS favorables.
    const mid = (t[x.i0] + t[x.i1]) / 2, ta = mid - L / 2, tb = mid + L / 2;
    const at = (tt) => { let k = 0; while (k < n - 1 && t[k + 1] <= tt) k++; const f = k < n - 1 && t[k + 1] > t[k] ? (tt - t[k]) / (t[k + 1] - t[k]) : 0; return d[k] + (k < n - 1 ? (d[k + 1] - d[k]) * Math.min(1, Math.max(0, f)) : 0); };
    if (ta < t[0] || tb > t[n - 1]) return { secs: x.secs, dist: x.dist, at: t[x.i0], type: 'SEG' };
    return { secs: L, dist: at(tb) - at(ta), at: ta, type: 'SEG' };
  });
  // Faux passage (bruit GPS pendant le trot) : bien plus lent que les autres fractions → écarté.
  const sp = out.map((x) => x.dist / x.secs).sort((a, b) => a - b), mid = sp[sp.length >> 1];
  return out.filter((x) => x.dist / x.secs >= mid / 1.2);
}

// Trace ramenée à 1 point par seconde (distance cumulée, au dm près), pour la garder sur le téléphone.
export function perSecond(t, d) {
  const n = Math.min(t.length, d.length), out = [];
  if (n < 2) return out;
  let k = 0;
  for (let s = 0; s <= t[n - 1]; s++) {
    while (k < n - 2 && t[k + 1] <= s) k++;
    const f = t[k + 1] > t[k] ? Math.min(1, Math.max(0, (s - t[k]) / (t[k + 1] - t[k]))) : 0;
    out.push(Math.round((d[k] + (d[k + 1] - d[k]) * f) * 10) / 10);
  }
  return out;
}
