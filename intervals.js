// Connexion à intervals.icu depuis le téléphone (clé API personnelle, appels directs).
// intervals.icu reçoit les courses de la montre Garmin et renvoie les séances planifiées vers la montre.
import { get, update, fromIcu, ymd, addDays, perSecond } from './data.js';

const API = 'https://intervals.icu/api/v1';
const athlete = () => encodeURIComponent(get().settings.icuAthlete || '0');
function headers(json) {
  const key = get().settings.icuKey;
  if (!key) throw new Error('Ajoute ta clé API intervals.icu dans Données.');
  const h = { Authorization: 'Basic ' + btoa('API_KEY:' + key) };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}
async function call(path, opts = {}) {
  let r;
  try { r = await fetch(API + path, { ...opts, headers: headers(!!opts.body) }); }
  catch { throw new Error('intervals.icu ne répond pas. Vérifie ta connexion internet.'); }
  if (r.status === 401 || r.status === 403) throw new Error('intervals.icu refuse la clé API. Vérifie-la dans Données.');
  if (!r.ok) throw new Error('Erreur intervals.icu ' + r.status + '.');
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

export async function connect(key, athleteId) {
  update((s) => { s.settings.icuKey = key.trim(); s.settings.icuAthlete = (athleteId || '0').trim() || '0'; });
  const a = await call('/athlete/' + athlete());
  update((s) => { s.icu = { name: a.firstname || a.name || '' }; });
  return a;
}
export function disconnect() { update((s) => { s.icu = null; s.settings.icuKey = ''; }); }

// Récupère les courses depuis la dernière synchro (ou depuis novembre 2025 la première fois).
export async function sync() {
  const st = get();
  const icuActs = st.activities.filter((a) => a.id.startsWith('icu:'));
  const last = icuActs.reduce((m, a) => (a.start > m ? a.start : m), '');
  const oldest = last ? ymd(addDays(new Date(last.slice(0, 10) + 'T00:00:00'), -7)) : '2025-11-01';
  const list = await call('/athlete/' + athlete() + '/activities?oldest=' + oldest + '&newest=' + ymd(addDays(new Date(), 1)));
  const known = new Map(st.activities.map((a) => [a.id, a]));
  let added = 0, skipped = 0;
  for (const raw of list || []) {
    const x = fromIcu(raw);
    if (!x) { if (/run/i.test(raw.type || '') || raw.source === 'STRAVA') skipped++; continue; }
    if (!known.has(x.id)) added++;
    known.set(x.id, x);
  }
  update((s) => { s.activities = [...known.values()]; s.lastSync = new Date().toISOString(); });
  return { added, skipped };
}

// Envoie (ou met à jour) des séances dans le calendrier intervals.icu, puis vers la montre.
export async function pushSessions(sessions, textOf) {
  const body = sessions.map((s) => ({
    category: 'WORKOUT', type: 'Run', start_date_local: s.date + 'T00:00:00',
    name: s.title, description: textOf(s), external_id: 'coach-course:' + s.key,
  }));
  const res = await call('/athlete/' + athlete() + '/events/bulk?upsert=true', { method: 'POST', body: JSON.stringify(body) });
  update((st) => { for (const s of sessions) st.sent[s.key] = { date: s.date, at: new Date().toISOString(), title: s.title, km: s.km }; });
  return res;
}
export async function deleteSessions(keys) {
  if (!keys.length) return;
  await call('/athlete/' + athlete() + '/events/bulk-delete', { method: 'PUT', body: JSON.stringify(keys.map((k) => ({ external_id: 'coach-course:' + k }))) });
  update((st) => { for (const k of keys) delete st.sent[k]; });
}

// Fractions d'une course (intervalles « WORK » détectés par intervals.icu, un par étape de la séance).
export async function fractions(id) {
  const r = await call('/activity/' + encodeURIComponent(String(id).replace(/^icu:/, '')) + '/intervals');
  const list = Array.isArray(r) ? r : (r && r.icu_intervals) || [];
  // Tous les circuits, pas seulement ceux qu'intervals.icu étiquette « WORK » (il en classait parfois
  // en récup) : l'appli trie elle-même par durée et par allure. Temps = temps du circuit (comme la
  // montre), pas le temps « en mouvement » qui fausse l'allure des circuits courts.
  const out = list.filter((x) => x.distance > 0)
    .map((x) => ({ dist: x.distance, secs: x.elapsed_time || x.moving_time, hr: x.average_heartrate || null, type: String(x.type || '').toUpperCase() }));
  // Et les passages rapides lus dans la trace de la montre (plus fiables que des circuits approximatifs).
  let segs = [], ok = true;
  try {
    const st = await call('/activity/' + encodeURIComponent(String(id).replace(/^icu:/, '')) + '/streams?types=time,distance');
    const S = (k) => ((Array.isArray(st) ? st : []).find((x) => x.type === k) || {}).data || [];
    segs = perSecond(S('time'), S('distance')); // trace gardée : les fractions sont recalculées avec la durée prévue
  } catch { segs = []; ok = false; }
  // Trace pas lue (réseau coupé, page quittée) : on n'enregistre pas la version 3, pour réessayer la prochaine fois.
  update((s) => { s.fractions = s.fractions || {}; s.fractions[id] = { v: ok ? 5 : 2, at: new Date().toISOString(), list: out, d1: segs }; });
  return out;
}

// Allure et FC km par km d'une course, à partir des données seconde par seconde de la montre.
// Les arrêts (moins de 0,5 m/s) ne comptent pas dans l'allure.
export async function kmSplits(id) {
  const r = await call('/activity/' + encodeURIComponent(String(id).replace(/^icu:/, '')) + '/streams?types=time,distance,heartrate');
  const arr = Array.isArray(r) ? r : [];
  const S = (t) => (arr.find((x) => x.type === t) || {}).data || [];
  const t = S('time'), d = S('distance'), h = S('heartrate');
  const out = [];
  let k = 1, mov = 0, hs = 0, hn = 0, d0 = 0;
  for (let i = 1; i < d.length && i < t.length; i++) {
    const dt = t[i] - t[i - 1], dd = d[i] - d[i - 1];
    if (dt > 0 && dd / dt > 0.5) mov += dt;
    if (h[i]) { hs += h[i]; hn++; }
    if (d[i] >= k * 1000) { out.push({ km: k, secs: mov, dist: d[i] - d0, hr: hn ? Math.round(hs / hn) : null }); k++; mov = 0; hs = 0; hn = 0; d0 = d[i]; }
  }
  if (d.length && d[d.length - 1] - d0 >= 300) out.push({ km: k, secs: mov, dist: d[d.length - 1] - d0, hr: hn ? Math.round(hs / hn) : null, part: true });
  update((s) => { s.splits = s.splits || {}; s.splits[id] = out; });
  return out;
}

// Diagnostic : ce qu'intervals.icu renvoie pour un jour (activités brutes et leurs circuits), sans filtre.
// Ne contient pas la clé API. Sert à comprendre un affichage faux.
// Séances telles qu'elles sont sur intervals.icu ce jour-là (texte envoyé à la montre), pour le diagnostic.
export async function diagEvents(date) {
  try { const ev = await call('/athlete/' + athlete() + '/events?oldest=' + date + '&newest=' + date); return (ev || []).map((e) => ({ name: e.name, external_id: e.external_id, updated: e.updated, description: e.description })); } catch (e) { return 'erreur : ' + e.message; }
}
export async function diag(date) {
  const list = await call('/athlete/' + athlete() + '/activities?oldest=' + date + '&newest=' + date);
  const out = [];
  for (const a of list || []) {
    let laps = null;
    try { const r = await call('/activity/' + encodeURIComponent(a.id) + '/intervals'); laps = ((Array.isArray(r) ? r : r && r.icu_intervals) || []).map((x) => [x.type, Math.round(x.distance), x.elapsed_time, x.moving_time]); } catch (e) { laps = 'erreur : ' + e.message; }
    // Trace : distance gagnée chaque seconde (en décimètres), pour rejouer le calcul des fractions.
    let d1 = null;
    try { const st = await call('/activity/' + encodeURIComponent(a.id) + '/streams?types=time,distance'); const S = (k) => ((Array.isArray(st) ? st : []).find((x) => x.type === k) || {}).data || []; const p = perSecond(S('time'), S('distance')); d1 = p.map((v, i) => Math.round((v - (i ? p[i - 1] : 0)) * 10)).join(','); } catch (e) { d1 = 'erreur : ' + e.message; }
    out.push({ id: a.id, name: a.name, type: a.type, source: a.source, start: a.start_date_local, distance: Math.round(a.distance || 0), moving: a.moving_time, elapsed: a.elapsed_time, trainer: !!a.trainer, laps, d1 });
  }
  return out;
}
