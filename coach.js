// Le coach : plan par phases vers l'objectif, propositions de la semaine, règles de sécurité.
// Règles reprises de coachs open source (OpenRun, strava-running-coach, Long Run Hybrid Coach),
// avec leurs sources dans README.md.
import { addDays, ymd, parseYmd, fmtPace, fmtDur, wd, dayN as dayName } from './data.js';

export const COLORS = { warm: '#7BC6A4', work: '#FF6B4A', hill: '#2F7FA8', tempo: '#E2A13B', goal: '#FC5A1E', rec: '#C9D8CF', cool: '#7BC6A4', easy: '#7BC6A4', long: '#2F7FA8', extra: '#3FA46A' };

// Types de séance de qualité.
const T = { VITESSE: 0, COTES: 1, MINUTE: 2, SEUIL: 3, SPE10: 4, SPE20: 5, MILLE: 6, SOUSSEUIL: 7, PYRAMIDE: 8 };
const NAMES = ['30/30', 'Côtes', '1 min et 400 m', 'Seuil', 'Allure 10 km', 'Allure 20 km', '1000 m', 'Sous-seuil', 'Pyramide'];
// Séances en plus, proposées au choix chaque semaine (jamais conseillées par défaut).
const EXTRAS = [T.MILLE, T.SOUSSEUIL, T.PYRAMIDE];

// Phases : d'abord le 10 km, puis le 20 km. Blocs de 4 semaines, la 4e plus légère.
export const PHASES = {
  1: { name: '10 km à allure objectif', dist: 10000, blocks: [T.VITESSE, T.SEUIL, T.COTES, T.SPE10], labels: ['Base vitesse', 'Seuil', 'Force (côtes)', 'Spécifique 10 km'] },
  2: { name: '20 km à allure objectif', dist: 20000, blocks: [T.SEUIL, T.SPE20, T.MINUTE, T.SPE20], labels: ['Seuil long', 'Spécifique 20 km', 'Vitesse', 'Spécifique 20 km'] },
};

// Allures à partir de P (allure 10 km actuelle, s/km) et de l'objectif.
// L'allure « objectif » des séances spécifiques ne descend pas sous 96 % de P :
// on s'entraîne sur la forme du moment, pas sur l'objectif (règle OpenRun / Daniels).
// q30 : objectif des 30 s rapides choisi par Maé (0 ou absent = calculé).
export function paces(P, goal, goal20 = goal, q30 = 0) {
  const g = Math.max(goal, P * 0.96);
  return { easy: P * 1.15, long: P * 1.15, vma: q30 > 0 ? q30 : P * 0.9, i1: P * 0.92, p400: P * 0.92, p1k: P * 0.96, P5: P * 0.965, seuil: P * 1.03, jog: P * 1.3, hill: P * 1.05, goal: g, goal20: Math.max(goal20, P * 1.0), goalReached: g <= goal + 0.5 };
}

const warm = (pc) => ({ kind: 'warm', t: 'Échauffement', d: 'Environ 15 min footing + 3 accélérations. Appuie sur Lap quand tu es prête à lancer le fractionné.', secs: 900, pace: pc.easy });
const cool = (pc) => ({ kind: 'cool', t: 'Retour au calme', d: '10 min très facile', secs: 600, pace: pc.easy * 1.03 });

function finish(s) {
  let secs = 0, m = 0;
  for (const st of s.steps) {
    const r = st.reps || 1;
    const sec = st.secs != null && st.dist == null ? st.secs : (st.dist / 1000) * st.pace;
    const dist = st.dist != null ? st.dist : (st.secs / st.pace) * 1000;
    secs += sec * r; m += dist * r;
  }
  s.secs = secs; s.km = Math.round(m / 100) / 10;
  return s;
}

// Séance créée par Maé : échauffement, N × effort (durée ou distance) à une allure, récup, retour au calme.
export const CUSTOM_PACES = { easy: 'Facile', seuil: 'Seuil', goal: 'Allure objectif', p1k: 'Rapide (1 km)', vma: 'Vite (30 s)', hill: 'Côte (sans allure)' };
export function custom(c, pc) {
  const pace = c.pace === 'hill' ? pc.hill : pc[c.pace] || pc.seuil;
  const kind = c.pace === 'hill' ? 'hill' : c.pace === 'goal' ? 'goal' : c.pace === 'seuil' ? 'tempo' : c.pace === 'easy' ? 'easy' : 'work';
  const n = Math.max(1, c.reps || 1), v = Math.max(1, c.val || 1);
  const len = c.unit === 'km' ? { dist: v * 1000 } : c.unit === 'm' ? { dist: v } : c.unit === 's' ? { secs: v } : { secs: v * 60 };
  const lenTxt = c.unit === 'km' ? v + ' km' : c.unit === 'm' ? v + ' m' : c.unit === 's' ? v + ' s' : v + ' min';
  const steps = [];
  if (c.warm > 0) steps.push({ kind: 'warm', t: 'Échauffement', d: c.warm + ' min facile', secs: c.warm * 60, pace: pc.easy });
  steps.push({ kind, t: (n > 1 ? n + ' × ' : '') + lenTxt, d: CUSTOM_PACES[c.pace] || '', reps: n, pace, ...len });
  if (n > 1 && c.rec > 0) steps.push({ kind: 'rec', t: c.rec + ' s de récup', d: 'Trot ou marche', secs: c.rec, reps: n, pace: pc.jog });
  if (c.cool > 0) steps.push({ kind: 'cool', t: 'Retour au calme', d: c.cool + ' min très facile', secs: c.cool * 60, pace: pc.easy * 1.03 });
  return finish({ c, title: c.name || 'Ma séance', tag: 'Perso', why: 'Séance que tu as créée.', kind: c.pace === 'easy' && n === 1 ? 'easy' : 'quality', type: 'custom', steps });
}

// trim : 1 = normal, 0.7 = séance allégée (fatigue).
function quality(type, lvl, pc, trim = 1) {
  const L = Math.min(lvl, 3);
  const n_ = (n) => Math.max(2, Math.round(n * trim));
  const rep = (kind, t, d, o) => ({ kind, t, d, ...o });
  if (type === T.VITESSE) {
    const n = n_([10, 12, 14, 15][L]);
    return { title: n + ' × 30 s vite / 30 s trot', tag: 'Vitesse', why: 'Des fractions courtes pour courir vite souvent, avec une foulée propre, sans t’épuiser.',
      steps: [warm(pc), rep('work', n + ' × 30 s vite', 'Vite mais relâchée, pas un sprint', { secs: 30, reps: n, pace: pc.vma, recSecs: 30 }), rep('rec', '30 s de trot entre chaque', 'Ne t’arrête pas, trotte doucement', { secs: 30, reps: n, pace: pc.jog }), cool(pc)] };
  }
  if (type === T.COTES) {
    const n = n_([6, 8, 8, 10][L]);
    return { title: 'Côtes : ' + n + ' × 45 s en montée', tag: 'Côtes', why: 'Les côtes renforcent la poussée et la foulée, avec moins de chocs qu’un sprint sur le plat (Barnes 2013 : environ 2 % gagnés sur 5 km).',
      steps: [warm(pc), rep('hill', n + ' × 45 s en montée', 'Pente 5 à 8 %, effort fort et régulier, buste droit', { secs: 45, reps: n, pace: pc.hill }), rep('rec', 'Redescente en trottinant', 'Environ 1 min 30, récupère bien', { secs: 90, reps: n, pace: pc.jog }), cool(pc)] };
  }
  if (type === T.MINUTE) {
    if (L < 2) {
      const n = n_([8, 10][L]);
      return { title: n + ' × 1 min / 1 min', tag: 'Vitesse', why: 'Un cran plus long que le 30/30 : tu tiens l’allure rapide plus longtemps.',
        steps: [warm(pc), rep('work', n + ' × 1 min soutenue', 'Allure d’un 3 km', { secs: 60, reps: n, pace: pc.i1 }), rep('rec', '1 min de trot', 'Récupération active', { secs: 60, reps: n, pace: pc.jog }), cool(pc)] };
    }
    const n = n_([6, 8][L - 2]);
    return { title: n + ' × 400 m', tag: 'Vitesse', why: 'Des 400 m pour habituer ton corps à une allure bien plus rapide que ton objectif.',
      steps: [warm(pc), rep('work', n + ' × 400 m', 'Régulière du début à la fin', { dist: 400, reps: n, pace: pc.p400 }), rep('rec', '1 min 30 de trot', 'Récupération active', { secs: 90, reps: n, pace: pc.jog }), cool(pc)] };
  }
  if (type === T.SEUIL) {
    const o = [{ title: '3 × 8 min au seuil', n: 3, secs: 480, rec: 120 }, { title: '3 × 10 min au seuil', n: 3, secs: 600, rec: 120 }, { title: '2 × 15 min au seuil', n: 2, secs: 900, rec: 180 }, { title: '5 × 1 km', n: 5, dist: 1000, rec: 120, fast: true }][L];
    const n = o.fast ? n_(o.n) : o.n;
    const secs = o.fast ? null : Math.round(o.secs * (trim < 1 ? 0.75 : 1));
    return { title: o.fast ? n + ' × 1 km' : (trim < 1 ? n + ' × ' + Math.round(secs / 60) + ' min au seuil' : o.title), tag: 'Seuil',
      why: o.fast ? 'Des fractions longues un peu plus rapides que ton objectif : le cœur du travail pour le 10 km.' : 'Le seuil : une allure soutenue mais tenable, qui fait reculer la fatigue sur 10 et 20 km.',
      steps: [warm(pc), rep('tempo', n + ' × ' + (o.fast ? '1 km' : Math.round(secs / 60) + ' min'), o.fast ? 'Un peu plus vite que ton allure objectif' : 'Soutenu mais contrôlé, tu peux dire quelques mots', { secs, dist: o.dist, reps: n, pace: o.fast ? pc.p1k : pc.seuil }), rep('rec', Math.round(o.rec / 60) + ' min de trot', 'Récupération active', { secs: o.rec, reps: n, pace: pc.jog }), cool(pc)] };
  }
  if (type === T.MILLE) {
    const n = n_([4, 5, 5, 6][L]);
    return { title: n + ' × 1000 m', tag: 'Seuil', why: 'Des 1000 m un peu plus vite que ton objectif.',
      steps: [warm(pc), rep('work', n + ' × 1000 m', 'Allure 5 à 10 km, régulière', { dist: 1000, reps: n, pace: pc.p1k }), rep('rec', '2 min de trot', 'Récupération active', { secs: 120, reps: n, pace: pc.jog }), cool(pc)] };
  }
  if (type === T.SOUSSEUIL) {
    const n = n_([6, 7, 8, 6][L]);
    return { title: n + ' × 4 min sous le seuil', tag: 'Seuil', why: 'Juste sous le seuil, avec des récups courtes : beaucoup de temps à bonne allure, peu de fatigue.',
      steps: [warm(pc), rep('tempo', n + ' × 4 min', 'Juste sous le seuil, facile à contrôler', { secs: 240, reps: n, pace: pc.seuil * 1.03 }), rep('rec', '1 min de trot', 'Récupération courte', { secs: 60, reps: n, pace: pc.jog }), cool(pc)] };
  }
  if (type === T.PYRAMIDE) {
    const ds = trim < 1 ? [200, 400, 600, 400, 200] : [200, 400, 600, 800, 600, 400, 200];
    const steps = [warm(pc)];
    ds.forEach((d, i) => {
      steps.push(rep('work', d + ' m', i ? '' : 'Vite et régulier', { dist: d, pace: pc.i1 }));
      if (i < ds.length - 1) { const r = Math.round(d / 1000 * pc.i1 / 2 / 15) * 15 || 30; const rs = Math.max(30, r); steps.push(rep('rec', (rs < 60 ? rs + ' s' : fmtDur(rs)) + ' de trot', '', { secs: rs, pace: pc.jog })); }
    });
    steps.push(cool(pc));
    return { title: 'Pyramide ' + ds[0] + ' → ' + Math.max(...ds) + ' m', tag: 'Vitesse', why: 'Des fractions qui s’allongent puis raccourcissent.', steps };
  }
  if (type === T.SPE10) {
    const o = [{ n: 5, km: 1, rec: 90 }, { n: 4, km: 2, rec: 120 }, { n: 3, km: 3, rec: 150 }, { test: true }][L];
    if (o.test && trim >= 1) {
      return { title: 'Test : 10 km à allure objectif', tag: 'Test', why: 'Le contrôle de fin de bloc : tenir ' + fmtPace(pc.goal) + '/km sur 10 km. Pars à l’allure, pas plus vite, et accélère seulement sur le dernier km si tu peux.',
        steps: [{ kind: 'warm', t: 'Échauffement', d: '10 min footing + 2 accélérations', secs: 600, pace: pc.easy }, rep('goal', '10 km à allure objectif', 'Régulière du début à la fin', { dist: 10000, pace: pc.goal }), cool(pc)] };
    }
    const x = o.test ? { n: 2, km: 3, rec: 150 } : o;
    const n = n_(x.n);
    return { title: n + ' × ' + x.km + ' km à allure objectif', tag: 'Allure 10 km', why: 'Courir à ' + fmtPace(pc.goal) + '/km par morceaux de plus en plus longs : le corps apprend l’allure, puis à la tenir.',
      steps: [warm(pc), rep('goal', n + ' × ' + x.km + ' km', 'Allure objectif, régulière', { dist: x.km * 1000, reps: n, pace: pc.goal }), rep('rec', fmtDur(x.rec) + ' de trot', 'Récupération active', { secs: x.rec, reps: n, pace: pc.jog }), cool(pc)] };
  }
  // Spécifique 20 km
  const o = [{ n: 3, km: 3 }, { n: 2, km: 5 }, { n: 3, km: 4 }, { n: 2, km: 4 }][L];
  const n = n_(o.n);
  return { title: n + ' × ' + o.km + ' km à allure objectif', tag: 'Allure 20 km', why: 'Des blocs longs à ' + fmtPace(pc.goal20) + '/km : la base pour tenir cette allure sur 20 km.',
    steps: [warm(pc), rep('goal', n + ' × ' + o.km + ' km', 'Allure objectif, sans forcer la fin', { dist: o.km * 1000, reps: n, pace: pc.goal20 }), rep('rec', '2 min de trot', 'Récupération active', { secs: 120, reps: n, pace: pc.jog }), cool(pc)] };
}

// Footing avec lignes droites : Maé les fait sur son parcours, donc la distance du footing les inclut.
// Avant les lignes droites = total − 1 km de fin − 5 × 20 s rapides − 4 × 1 min de trot.
function stridesLead(km, pc) { return Math.max(500, Math.round((Math.max(1, km - 1) * 1000 - 5 * 20 / (pc.vma * 0.91) * 1000 - 4 * 60 / pc.jog * 1000) / 100) * 100); }
const fmtKmTxt = (m) => String(Math.round(m / 100) / 10).replace('.', ',') + ' km';
function easy(km, pc, strides) {
  const s = {
    kind: 'easy', tag: 'Facile', title: 'Footing ' + km + ' km' + (strides ? ' + lignes droites' : ''),
    why: strides ? 'Endurance de base, plus 5 × 20 s rapides et relâchées à la fin : de la vitesse sans fatigue, et un footing moins monotone.' : 'Endurance de base, à une allure où tu peux parler.',
    steps: [{ kind: 'easy', t: 'Footing ' + (strides ? fmtKmTxt(stridesLead(km, pc)) : km + ' km'), d: strides ? 'Tu dois pouvoir parler. Appuie sur Lap quand tu veux lancer les lignes droites.' : 'Tu dois pouvoir parler', dist: strides ? stridesLead(km, pc) : km * 1000, pace: pc.easy, lap: !!strides }],
  };
  if (strides) s.steps.push({ kind: 'work', stride: true, t: '5 lignes droites', d: '20 s rapides mais relâchées (pas un sprint), 1 min de trot entre. Après ton appui sur Lap, elles s’enchaînent seules.', secs: 20, reps: 5, pace: pc.vma * 0.91, recSecs: 60 });
  if (strides) s.steps.push({ kind: 'easy', t: 'Fin du footing', d: 'Facile, jusqu’à la fin de ta sortie (Lap pour finir).', dist: Math.min(km, 1) * 1000, pace: pc.easy, lap: true });
  const r = finish(s);
  if (strides) { r.secs += 4 * 60; r.km = km; } // trot entre les lignes droites compris : total = km prévus
  return r;
}

function long(km, pc, variant, goalKm = 0) {
  const s = { kind: 'long', tag: 'Sortie longue', steps: [] };
  if (variant === 'accel') {
    s.title = km + ' km dont les 3 derniers plus vite';
    s.why = 'Apprendre à accélérer quand la fatigue est là : exactement ce qui te manque sur la fin d’un 10 km.';
    s.steps = [{ kind: 'long', t: (km - 3) + ' km tranquille', d: 'Allure confortable', dist: (km - 3) * 1000, pace: pc.long }, { kind: 'tempo', t: '3 km soutenus', d: 'Proche de ton allure 10 km, sans finir à bloc', dist: 3000, pace: pc.seuil }];
  } else if (variant === 'goal') {
    s.title = km + ' km dont ' + goalKm + ' à allure objectif';
    s.why = 'Le cœur de la préparation 20 km : un bloc à ' + fmtPace(pc.goal20) + '/km en fin de sortie longue, quand les jambes sont déjà fatiguées.';
    s.steps = [{ kind: 'long', t: (km - goalKm) + ' km tranquille', d: 'Allure confortable', dist: (km - goalKm) * 1000, pace: pc.long }, { kind: 'goal', t: goalKm + ' km à allure objectif', d: 'Régulière, sans accélérer à la fin', dist: goalKm * 1000, pace: pc.goal20 }];
  } else {
    s.title = km + ' km ' + (variant === 'slow' ? 'très tranquille' : 'tranquille');
    s.why = variant === 'slow' ? 'Pour les jours de grande forme : la distance compte, pas l’allure.' : 'Garder ta capacité sur la distance, en endurance de base.';
    s.steps = [{ kind: 'long', t: km + ' km', d: 'Tu dois pouvoir parler, marche quelques secondes si une douleur apparaît', dist: km * 1000, pace: variant === 'slow' ? pc.long * 1.04 : pc.long }];
  }
  return finish(s);
}

export function weekIndex(state, mon) {
  const start = state.goals.phase === 2 && state.plan.phase2Start ? state.plan.phase2Start : state.plan.start;
  if (!start) return 0;
  return Math.max(0, Math.round((mon - parseYmd(start)) / (7 * 864e5)));
}

// ctx : { P, pain, fatigue, longest30 } calculés par l'appli.
export function proposals(state, mon, ctx) {
  const phase = PHASES[state.goals.phase || 1];
  const w = weekIndex(state, mon), bi = Math.floor(w / 4) % 4, lvl = w % 4, cycle = Math.floor(w / 16);
  const block = phase.blocks[bi];
  const pc = paces(ctx.P, state.goals.pace10, state.goals.pace20 ?? state.goals.pace10, state.goals.q30);
  const notes = [];
  const trim = ctx.fatigue >= 4 ? 0.7 : 1;
  if (trim < 1) notes.push('Fatigue notée à ' + ctx.fatigue + '/5 sur tes dernières séances : fractionné allégé de 30 %, même intensité (règle OpenRun).');
  const alts = { [T.VITESSE]: [T.SEUIL, T.COTES], [T.SEUIL]: [T.VITESSE, T.COTES], [T.COTES]: [T.SEUIL, T.VITESSE], [T.MINUTE]: [T.SEUIL, T.COTES], [T.SPE10]: [T.SEUIL, T.MINUTE], [T.SPE20]: [T.SEUIL, T.MINUTE] }[block];
  const qual = [block, ...alts].map((b, i) => ({ ...finish(quality(b, i ? Math.min(lvl, 1) : lvl, pc, trim)), kind: 'quality', type: b, rec: i === 0 }));
  // Fin de bloc (semaine allégée) : un test court pour recaler les prédictions, qui ne reposent que
  // sur des efforts soutenus. Ralentir ses footings ne les fait jamais baisser.
  if (lvl === 3 && block !== T.SPE10 && trim >= 1) {
    const t5 = finish({ title: 'Test 5 km', tag: 'Test', why: 'Un 5 km à fond mais régulier, pour mesurer ta forme et recaler tes prédictions. Lance une activité à part pour les 5 km (arrête-la avant le retour au calme).',
      steps: [warm(pc), { kind: 'work', t: '5 km à fond, régulier', d: 'Pars un peu en dedans, accélère sur le dernier km', dist: 5000, pace: pc.P5 }, cool(pc)] });
    qual.unshift({ ...t5, kind: 'quality', type: 'test5', rec: true });
    qual[1].rec = false; qual.length = 3;
  }
  EXTRAS.forEach((b) => qual.push({ ...finish(quality(b, Math.min(lvl, 1), pc, trim)), kind: 'quality', type: b, rec: false }));
  // Sortie longue : au moins 16 km (choix de Maé, pour garder le 20 km à portée),
  // progression dans le bloc, semaine 4 plus courte. Étape 20 km : le 20 km une fois par bloc (≈ 1 fois par mois).
  const base = state.goals.phase === 2 ? [17, 18, 20, 15] : [16, 17, 18, 15];
  let L = Math.min(state.goals.longKm, base[lvl] + cycle);
  // Règle Frandsen 2025 (BJSM) : pas plus de 10 % au-dessus de la plus longue des 30 derniers jours.
  if (ctx.longest30 > 0 && L > Math.round(ctx.longest30 * 1.1)) {
    const cap = Math.max(8, Math.round(ctx.longest30 * 1.1));
    notes.push('Sortie longue limitée à ' + cap + ' km : ta plus longue des 30 derniers jours fait ' + ctx.longest30.toFixed(1).replace('.', ',') + ' km, et dépasser +10 % augmente le risque de blessure.');
    L = cap;
  }
  // Douleur : la sortie longue est raccourcie dans buildWeek, seulement si la douleur date de moins d'une semaine avant elle.
  if (!ctx.painLog && ctx.pain.max >= 3) { L = Math.max(8, Math.round(L * 0.8)); notes.push('Douleur notée à ' + ctx.pain.max + '/5 cette semaine : sortie longue raccourcie.'); }
  const goalKm = Math.min(L - 4, [6, 8, 10, 6][lvl]);
  // Étape 20 km : bloc à allure objectif dans la sortie longue conseillé pendant le bloc vitesse
  // (ailleurs, il y a déjà une grosse séance dans la semaine).
  const goalLong = block === T.MINUTE && lvl !== 3;
  const longs = state.goals.phase === 2
    ? (goalLong ? [{ ...long(L, pc, 'goal', goalKm), rec: true }, long(L, pc, 'normal'), long(L, pc, 'slow')]
      : [{ ...long(L, pc, 'normal'), rec: true }, long(L, pc, 'goal', Math.min(goalKm, 6)), long(L, pc, 'slow')])
    : [{ ...long(L, pc, 'normal'), rec: true }, long(L, pc, 'slow'), L + 2 <= state.goals.longKm ? long(L + 2, pc, 'slow') : long(Math.max(8, L - 5), pc, 'normal')];
  return { w, phase, block: NAMES[block], blockLabel: phase.labels[bi], bi, lvl, light: lvl === 3, qual, longs, notes, pc };
}

// Place les séances sur les jours disponibles.
// ctx.doneDates : dates où une course a été faite ; ctx.today : 'YYYY-MM-DD'.
// Jour où Maé ne court jamais : jours de la semaine choisis dans ses objectifs, et le 25 décembre chaque année.
export function isOff(state, date) {
  const k = ymd(date);
  return (state.goals.unavail || []).includes(date.getDay()) || k.slice(5) === '12-25';
}
// Jours de course proposés par défaut pour une semaine (règles de Maé) : jamais deux jours d'affilée
// si possible, première course le dimanche ou le lundi, une sortie le week-end pour la longue.
// prevBig : course la veille de la semaine (samedi d'avant) → pas de course le dimanche.
export function pickDays(state, mon, prevBig = false) {
  const n = state.goals.runsPerWeek, idx = [0, 1, 2, 3, 4, 5, 6];
  const ok = idx.filter((i) => !isOff(state, addDays(mon, i)) && !(i === 0 && prevBig));
  let best = null;
  const visit = (start, pick) => {
    if (pick.length === Math.min(n, ok.length)) {
      const adj = pick.filter((d, j) => j && d - pick[j - 1] === 1).length;
      const wk = pick.some((d) => [0, 6].includes(wd(d))) ? 0 : 5;
      const first = [0, 1].includes(wd(pick[0])) ? 0 : 8;
      const gaps = pick.slice(1).map((d, j) => d - pick[j]);
      const spread = gaps.length ? Math.max(...gaps) - Math.min(...gaps) : 0;
      const score = adj * 20 + first + wk + spread;
      if (!best || score < best.score) best = { score, pick: pick.slice() };
      return;
    }
    for (let i = start; i < ok.length; i++) { pick.push(ok[i]); visit(i + 1, pick); pick.pop(); }
  };
  visit(0, []);
  return idx.map((i) => !!best && best.pick.includes(i));
}

export function buildWeek(state, mon, cfg, ctx, extrasKm) {
  const pr = proposals(state, mon, ctx);
  let weekDoneKm = 0;
  // Jours où elle ne peut jamais courir : jamais de séance du coach. S'il manque des jours,
  // on en prend d'autres, le moins possible collés aux jours déjà choisis.
  const unav = new Set(state.goals.unavail || []);
  const off = (i) => isOff(state, addDays(mon, i));
  if ([0, 1, 2, 3, 4, 5, 6].some(off)) {
    const days = cfg.days.map((on, i) => on && !off(i));
    const nOff = [0, 1, 2, 3, 4, 5, 6].filter(off).length;
    const want = Math.min(state.goals.runsPerWeek, 7 - nOff);
    while (days.filter(Boolean).length < want) {
      const c = [0, 1, 2, 3, 4, 5, 6].filter((i) => !days[i] && !off(i));
      if (!c.length) break;
      const near = (i) => (days[i - 1] ? 1 : 0) + (days[i + 1] ? 1 : 0);
      days[c.sort((a, b) => near(a) - near(b) || Math.abs(a - 3) - Math.abs(b - 3))[0]] = true;
    }
    cfg = { ...cfg, days };
  }
  const over = cfg.over || {};
  const ov = Object.values(over);
  const hasQ = ov.some((o) => o.t === 'q' || (o.t === 'c' && o.c && o.c.pace !== 'easy')), hasL = ov.some((o) => o.t === 'l');
  const fixedRuns = ov.filter((o) => o.t !== 'r').length;
  // Le coach place ses séances sur les jours cochés qui n'ont pas été choisis à la main.
  const avail = cfg.days.map((on, i) => on && !(i in over) ? i : -1).filter((i) => i >= 0);
  const out = [];
  const notes = pr.notes.slice();
  if (!avail.length && !fixedRuns) return { sessions: out, km: extrasKm, notes: ['Aucun jour choisi cette semaine.'], pr };
  const overLong = Object.entries(over).find(([, o]) => o.t === 'l');
  const longDay = overLong ? Number(overLong[0]) : [0, 6].map((js) => avail.find((i) => wd(i) === js)).find((x) => x != null) ?? avail[avail.length - 1];
  // Une séance supprimée à la main (del) n'est pas remplacée ailleurs par le coach.
  const deleted = ov.filter((o) => o.t === 'r' && o.del).length;
  let nRuns = Math.max(0, Math.min(state.goals.runsPerWeek - fixedRuns - deleted, avail.length));
  if (!hasL && longDay != null && nRuns > 0) { out.push({ ...pr.longs[Math.min(cfg.long ?? 0, 2)], day: longDay }); }
  let rest = avail.filter((d) => d !== longDay);
  const lgSteps = hasL ? (pr.longs[overLong[1].i] || pr.longs[0]).steps : (out[0] ? out[0].steps : []);
  let qd = null;
  if (!hasQ && nRuns - out.length >= 1 && rest.length && (out.length || hasL)) {
    // Jamais la veille de la sortie longue si possible, un jour facile autour (principe dur / facile).
    const score = (d) => { if (longDay == null) return Math.abs(wd(d) - 2); const gap = (longDay - d + 7) % 7, after = (d - longDay + 7) % 7; return (gap >= 2 && after >= 2 ? 0 : 10) + Math.abs(wd(d) - 2); };
    qd = rest.slice().sort((a, b) => score(a) - score(b))[0];
    let q = pr.qual[Math.min(cfg.quality ?? 0, pr.qual.length - 1)];
    if (ctx.pain.max >= 4 || ctx.pain.n3 >= 2) {
      notes.push('Douleur forte ou répétée : la séance de qualité devient un footing. Si ça persiste, parles-en à ton kiné.');
      q = easy(6, pr.pc, false);
    }
    // Règle OpenRun : si la sortie longue contient déjà un bloc à allure objectif,
    // la 2e séance dure devient un footing avec lignes droites (une seule grosse séance).
    if (q.kind === 'quality' && lgSteps.some((x) => x.kind === 'goal') && q.type !== undefined) {
      notes.push('Ta sortie longue a déjà un bloc à allure objectif : le fractionné devient un footing avec lignes droites.');
      q = easy(Math.max(5, Math.round(q.km)), pr.pc, true);
    }
    out.push({ ...q, day: qd });
    rest = rest.filter((d) => d !== qd && Math.abs(d - qd) !== 1).concat(rest.filter((d) => d !== qd && Math.abs(d - qd) === 1));
  }
  const nEasy = Math.max(0, nRuns - out.length);
  const fixedKm = ov.reduce((t, o) => t + (o.t === 'q' ? (pr.qual[o.i] || pr.qual[0]).km : o.t === 'l' ? (pr.longs[o.i] || pr.longs[0]).km : o.t === 'e' ? o.km : o.t === 'c' ? custom(o.c || {}, pr.pc).km : 0), 0);
  const done = out.reduce((s, x) => s + x.km, 0) + extrasKm + fixedKm;
  const target = pr.light ? state.goals.minKm : state.goals.minKm * 1.05;
  const need = Math.max(0, target - done);
  if (nEasy) {
    const each = Math.min(10, Math.max(5, Math.round(need / nEasy)));
    const hasStrides = out.some((x) => x.kind === 'easy');
    rest.slice(0, nEasy).forEach((d, i) => out.push({ ...easy(each, pr.pc, i < 2 && !hasStrides), day: d }));
  }
  out.sort((a, b) => a.day - b.day);
  out.forEach((s) => { s.date = ymd(addDays(mon, s.day)); });
  // Choix faits jour par jour sur l'accueil (cfg.over) : ils passent avant le placement du coach.
  for (const [d, o] of Object.entries(cfg.over || {})) {
    const day = Number(d), idx = out.findIndex((x) => x.day === day);
    let ns = null;
    if (o.t === 'q') ns = pr.qual[o.i] || pr.qual[0];
    else if (o.t === 'l') ns = pr.longs[o.i] || pr.longs[0];
    else if (o.t === 'e') ns = easy(o.km || 6, pr.pc, !!o.s);
    else if (o.t === 'c') ns = custom(o.c || {}, pr.pc);
    if (idx >= 0) out.splice(idx, 1);
    if (ns) out.push({ ...ns, day, date: ymd(addDays(mon, day)), mine: true });
  }
  out.sort((a, b) => a.day - b.day);
  // Ajustement à ce qui a vraiment été couru cette semaine (règle OpenRun + repos après une sortie).
  // - Jours passés : on n'y laisse que les séances faites. Footing raté : abandonné.
  // - Une course dure faite (fractionné, seuil…) compte comme le fractionné de la semaine ; une course
  //   longue comme la sortie longue. On ne les reprogramme pas.
  // - Le nombre de sorties restantes tient compte des courses déjà faites.
  // - Pas de séance le lendemain d'une course : elle glisse sur un jour libre, sinon le footing saute.
  if (ctx.today) {
    const dateOf = (d) => ymd(addDays(mon, d));
    const doneOn = (d) => (ctx.done && ctx.done[dateOf(d)]) || (ctx.doneDates.has(dateOf(d)) ? { km: 0, hard: false } : null);
    const days7 = [0, 1, 2, 3, 4, 5, 6];
    const doneDays = days7.filter((d) => dateOf(d) <= ctx.today && doneOn(d));
    // Tapis du kiné seul ce jour-là : la séance du coach n'a pas été faite.
    const missed = (x) => dateOf(x.day) < ctx.today && (!doneOn(x.day) || (doneOn(x.day).trainer && !x.mine));
    const future = (x) => dateOf(x.day) > ctx.today || (dateOf(x.day) === ctx.today && !doneOn(x.day));
    const longKm = (out.find((x) => x.kind === 'long') || pr.longs[0]).km;
    const qDoneDay = doneDays.find((d) => doneOn(d).hard || (doneOn(d).long === undefined && (doneOn(d).planned ? doneOn(d).planned === 'quality' : out.some((x) => x.day === d && x.kind === 'quality'))));
    const lDoneDay = doneDays.find((d) => doneOn(d).long || (doneOn(d).km >= Math.max(12, longKm * 0.75) && doneOn(d).long !== false) || (doneOn(d).planned ? doneOn(d).planned === 'long' : out.some((x) => x.day === d && x.kind === 'long')));
    const dn = (d) => dayName(d).toLowerCase();
    // Footing raté : abandonné. Sauf s'il tombait le lendemain d'une grosse séance faite : il avait été
    // déplacé plus loin (repos), il n'a donc pas été raté. On le garde pour le replacer (bug du 31/12 :
    // footing du mercredi passé au jeudi, puis effacé le jeudi matin).
    const bigBefore = (d) => { const r = d > 0 && doneOn(d - 1); return !!r && !r.trainer && (r.hard || r.long || (r.km >= Math.max(12, longKm * 0.75) && r.long !== false)); };
    const pushed = [];
    for (let i = out.length - 1; i >= 0; i--) if (out[i].kind === 'easy' && missed(out[i])) { if (!out[i].mine && bigBefore(out[i].day) && !doneOn(out[i].day)) pushed.push(out[i]); out.splice(i, 1); }
    // Séance clé déjà couverte par une course faite : on ne la remet pas (si elle vient du coach).
    for (let i = out.length - 1; i >= 0; i--) {
      const x = out[i];
      if (!(missed(x) || (future(x) && !x.mine))) continue;
      if (x.kind === 'quality' && qDoneDay != null && qDoneDay !== x.day) {
        out.splice(i, 1, ...(missed(x) ? [] : [{ ...easy(Math.max(5, Math.round(x.km)), pr.pc, false), day: x.day }]));
        notes.push('Fractionné déjà fait ' + dn(qDoneDay) + ' : pas de 2e séance dure cette semaine.');
      } else if (x.kind === 'long' && lDoneDay != null && lDoneDay !== x.day) {
        out.splice(i, 1, ...(missed(x) ? [] : [{ ...easy(8, pr.pc, false), day: x.day }]));
        notes.push('Sortie longue déjà faite ' + dn(lDoneDay) + ' : on ne la refait pas.');
      }
    }
    // Jour de tapis du kiné seulement (jour passé) : pas de séance du coach affichée dessus. Le jour même,
    // la séance reste : elle peut encore être courue après le kiné (règle de Maé, 31/12).
    for (let i = out.length - 1; i >= 0; i--) { const x = out[i], r = doneOn(x.day); if (!x.mine && r && r.trainer && dateOf(x.day) < ctx.today && !r.planned) out.splice(i, 1); }
    const busy = (d) => out.some((x) => x.day === d);
    // Lendemain d'un fractionné ou d'une sortie longue (faits ou prévus) : pas de course.
    // Après un petit footing ou le tapis du kiné, courir reste possible.
    const bigDone = (d) => { const r = doneOn(d); return r && dateOf(d) <= ctx.today && (r.hard || r.long || (r.km >= Math.max(12, longKm * 0.75) && r.long !== false) || out.some((x) => x.day === d && x.kind !== 'easy')); };
    // Semaine suivante : la séance dure prévue le samedi d'avant compte aussi (ctx.prev).
    const afterRun = (d) => (d === 0 && !!(ctx.prev && ctx.prev[dateOf(-1)])) || d > 0 && (bigDone(d - 1) || out.some((x) => x.day === d - 1 && x.kind !== 'easy' && !missed(x) && !doneOn(d - 1)));
    const free = (d, self) => dateOf(d) >= ctx.today && !(d in over) && !off(d) && !doneOn(d) && !afterRun(d)
      && !out.some((x) => x !== self && x.day === d && (x.kind !== 'easy' || x.mine))
      && !out.some((x) => x !== self && x.kind !== 'easy' && Math.abs(x.day - d) <= 1 && !missed(x)) || false;
    // Footings repoussés après une grosse séance : replacés sur le 1er jour libre à venir.
    for (const x of pushed.reverse()) {
      const d = days7.filter((d) => free(d, x) && !busy(d)).sort((a, b) => (cfg.days[a] ? 0 : 5) + a * 0.1 - ((cfg.days[b] ? 0 : 5) + b * 0.1))[0];
      if (d != null) { x.day = d; out.push(x); }
    }
    const place = (k, d) => { const ei = out.findIndex((x) => x !== k && x.day === d && x.kind === 'easy'); if (ei >= 0) out.splice(ei, 1); k.day = d; };
    // Séance clé ratée : déplacée sur un jour à venir.
    // Jour couru alors que le plan du matin y mettait un footing (la séance clé avait été déplacée) :
    // la séance clé n'a pas été faite, on la replace comme une séance ratée.
    const swapped = (x) => !x.mine && x.kind !== 'easy' && dateOf(x.day) <= ctx.today && doneOn(x.day) && doneOn(x.day).planned === 'easy';
    for (const x of out.filter(swapped)) out.push({ ...easy(Math.max(1, Math.round(doneOn(x.day).km || 5)), pr.pc, false), day: x.day, date: dateOf(x.day) });
    const keys = out.filter((x) => x.kind !== 'easy' && (missed(x) || swapped(x))).sort((a) => (a.kind === 'long' ? -1 : 1));
    for (const k of keys) {
      const sw = swapped(k);
      // Déplacée par le plan du matin sur un jour depuis couru : elle a été faite là.
      const there = sw && days7.find((d) => d !== k.day && dateOf(d) <= ctx.today && doneOn(d) && doneOn(d).planned === k.kind);
      if (there != null && there !== false) { place(k, there); continue; }
      const pref = (d) => k.kind === 'long' ? ([0, 6].includes(wd(d)) ? 0 : 20) + (cfg.days[d] ? 0 : 5) - d * 0.1 : (cfg.days[d] ? 0 : 10) + d * 0.1;
      const d = days7.filter((d) => free(d, k) && (k.kind === 'easy' || !out.some((x) => x !== k && x.kind !== 'easy' && Math.abs(x.day - d) <= 1))).sort((a, b) => pref(a) - pref(b))[0];
      const [name, e] = k.kind === 'long' ? ['Sortie longue', 'e'] : ['Fractionné', ''];
      if (d == null) { out.splice(out.indexOf(k), 1); if (!sw) notes.push(name + ' pas fait' + e + ' à sa date et plus de place cette semaine : on passe à la suite.'); continue; }
      place(k, d);
      if (!sw) notes.push(name + ' pas fait' + e + ' à sa date : déplacé' + e + ' au ' + dn(d) + '.');
    }
    // Deux sorties longues : au moins 6 jours d'écart. Si la dernière a été faite il y a peu
    // (par ex. avancée en milieu de semaine), la prochaine glisse plus tard dans la semaine.
    const lastLong = [...Object.entries(ctx.done || {}).filter(([k, r]) => k <= ctx.today && (r.long || (r.km >= 12 && r.long !== false))).map(([k]) => k),
      ...Object.entries(ctx.prev || {}).filter(([, r]) => r.long).map(([k]) => k)].sort().pop();
    const quiet = !!(ctx.prev && ctx.prev[lastLong]); // longue encore à venir la semaine d'avant : ajustement sans message
    for (const x of out.filter((x) => x.kind === 'long' && future(x) && !x.mine)) {
      if (!lastLong) break;
      const minDate = ymd(addDays(parseYmd(lastLong), 6));
      if (x.date >= minDate && dateOf(x.day) >= minDate) continue;
      const d = days7.filter((d) => dateOf(d) >= minDate && free(d, x) && !out.some((y) => y !== x && y.kind !== 'easy' && Math.abs(y.day - d) <= 1)).sort((a, b) => ([0, 6].includes(wd(a)) ? 0 : 10) - ([0, 6].includes(wd(b)) ? 0 : 10) || b - a)[0];
      if (d != null) { place(x, d); if (!quiet) notes.push('Ta dernière sortie longue date du ' + parseYmd(lastLong).getDate() + ' : la prochaine passe au ' + dn(d) + ', pour garder 6 jours entre les deux.'); }
      else { const i = out.indexOf(x); out.splice(i, 1, { ...easy(8, pr.pc, false), day: x.day }); if (!quiet) notes.push('Ta dernière sortie longue date du ' + parseYmd(lastLong).getDate() + ' : trop tôt pour en refaire une cette semaine, footing à la place.'); }
    }
    out.forEach((x) => { x.date = dateOf(x.day); });
    // Repos le lendemain d'un fractionné ou d'une sortie longue.
    for (const x of out.filter((x) => future(x) && !x.mine && afterRun(x.day))) {
      const d = days7.filter((d) => d > x.day && free(d, x) && !busy(d)).sort((a, b) => (cfg.days[a] ? 0 : 5) + a * 0.1 - ((cfg.days[b] ? 0 : 5) + b * 0.1))[0];
      const name = x.kind === 'long' ? 'La sortie longue' : x.kind === 'quality' ? 'Le fractionné' : 'Le footing';
      const why = bigDone(x.day - 1) ? 'Grosse séance faite ' + dn(x.day - 1) : 'Séance dure prévue ' + dn(x.day - 1);
      if (d != null) { notes.push(why + ' : ' + name.toLowerCase() + ' du ' + dn(x.day) + ' passe au ' + dn(d) + '.'); x.day = d; }
      else if (x.kind === 'easy') { out.splice(out.indexOf(x), 1); notes.push(why + ' : repos le ' + dn(x.day) + ' plutôt qu’un footing.'); }
    }
    // Règle de Maé : 1re course de la semaine le dimanche ou le lundi. Si rien n'y est prévu (ex. longue
    // déplacée plus tard), un footing y passe, sur un jour libre et sans course la veille ni le lendemain.
    if (!doneDays.length && !Object.keys(over).length) {
      const runDay = (d) => out.some((y) => y.day === d) || (d < 0 ? !!ctx.prevRun : false);
      if (!out.some((x) => [0, 1].includes(wd(x.day)))) {
        const ez = out.filter((x) => x.kind === 'easy' && future(x) && !x.mine).sort((a, b) => b.day - a.day)[0];
        const d = ez && days7.filter((d) => [0, 1].includes(wd(d)) && free(d, ez) && !runDay(d - 1) && !runDay(d + 1)).sort((a, b) => a - b)[0];
        if (d != null) ez.day = d;
      }
    }
    // Nombre de sorties : celles déjà faites comptent.
    // Le tapis du kiné ne compte pas comme une sortie (juste des km en plus).
    const left = Math.max(0, state.goals.runsPerWeek - deleted - doneDays.filter((d) => !doneOn(d).trainer).length);
    let extra = out.filter(future).length - left;
    for (let i = out.length - 1; i >= 0 && extra > 0; i--) if (future(out[i]) && out[i].kind === 'easy' && !out[i].mine) { out.splice(i, 1); extra--; }
    // Volume : les footings à venir se rallongent pour viser le minimum de la semaine,
    // en comptant les km déjà courus (et le tapis du kiné). Footing plafonné à 10 km.
    const doneKm = days7.filter((d) => dateOf(d) <= ctx.today).reduce((t, d) => t + ((ctx.done && ctx.done[dateOf(d)]) ? ctx.done[dateOf(d)].km : 0), 0);
    const ez = out.filter((x) => future(x) && x.kind === 'easy' && !x.mine);
    const fixed = out.filter((x) => future(x) && !ez.includes(x)).reduce((t, x) => t + x.km, 0);
    const want = (pr.light ? state.goals.minKm : state.goals.minKm * 1.05) - doneKm - extrasKm - fixed;
    const cap = 10;
    if (ez.length) {
      const each = Math.min(cap, Math.max(5, Math.round(want / ez.length)));
      // Lignes droites : 2 footings par semaine. Si un footing prévu avec lignes droites a sauté ou bougé,
      // elles passent sur les footings suivants (ceux déjà courus avec lignes droites comptent).
      let quota = 2 - out.filter((x) => !future(x) && x.kind === 'easy' && /lignes droites/.test(x.title)).length - out.filter((x) => future(x) && x.mine && x.kind === 'easy' && /lignes droites/.test(x.title)).length;
      ez.sort((a, b) => a.day - b.day).forEach((x) => { const strides = quota-- > 0; Object.assign(x, easy(each, pr.pc, strides), { day: x.day }); });
    }
    out.forEach((x) => { x.date = dateOf(x.day); });
    out.sort((a, b) => a.day - b.day);
    weekDoneKm = doneKm;
  }
  // Douleur ≥ 3 dans les 8 jours avant une sortie longue à venir : on la raccourcit de 20 %.
  // Si la sortie longue est plus loin, la douleur a le temps de passer : on n'y touche pas.
  if (ctx.painLog && ctx.today) {
    for (let i = 0; i < out.length; i++) {
      const x = out[i];
      if (x.kind !== 'long' || x.date < ctx.today || x.mine) continue;
      const lim = ymd(addDays(parseYmd(x.date), -8));
      const p = ctx.painLog.filter((f) => f.date >= lim && f.date < x.date && f.date <= ctx.today && f.pain >= 3);
      if (!p.length) continue;
      const km = Math.max(8, Math.round(x.km * 0.8)), mx = Math.max(...p.map((f) => f.pain));
      out[i] = { ...long(km, pr.pc, 'normal'), day: x.day, date: x.date };
      notes.push('Douleur notée à ' + mx + '/5 dans les 8 jours avant ta sortie longue : raccourcie à ' + km + ' km.');
    }
  }
  out.forEach((s) => { s.key = s.date + ':' + s.kind; });
  // Total de la semaine : km déjà courus + séances encore à faire + bonus ajoutés.
  const km = (ctx.today ? out.filter((x) => x.date > ctx.today || (x.date === ctx.today && !(ctx.done && ctx.done[x.date]))) : out).reduce((s, x) => s + x.km, 0) + extrasKm + weekDoneKm;
  if (km < state.goals.minKm - 0.5) notes.push('Il manque ' + Math.round(state.goals.minKm - km) + ' km pour ton minimum : ajoute un jour ou choisis une option plus longue.');
  if (ctx.avg4 > 0 && km > ctx.avg4 * 1.15) notes.push('Semaine chargée : ' + Math.round(km) + ' km, soit +' + Math.round((km / ctx.avg4 - 1) * 100) + ' % par rapport à tes 4 dernières semaines. Si tu es fatiguée, prends l’option plus courte.');
  if (pr.light) notes.push('Semaine plus légère (4e du bloc) : le corps assimile le travail des 3 semaines précédentes.');
  return { sessions: out, km, notes, pr };
}

// ---------- Texte pour la montre ----------
function durTxt(st) {
  if (st.dist != null) return st.dist >= 1000 ? +(st.dist / 1000).toFixed(2) + 'km' : st.dist + 'mtr';
  const m = Math.floor(st.secs / 60), s = Math.round(st.secs % 60);
  return m && s ? m + 'm' + s : m ? m + 'm' : s + 's';
}
const pp = (sec) => fmtPace(sec) + '/km';
// Fractions courtes (≤ 1 min) : marge plus large côté rapide, l'allure sur 30 s varie beaucoup (GPS, relances).
// Zone des fractions courtes (≤ 1 min, hors lignes droites) : de −7,5 % à +1,2 % (ex. 5:30-6:00 pour 5:56), choix de Maé.
export function shortRep(st) { return st.kind === 'work' && !st.stride && st.dist == null && st.secs && st.secs <= 60; }
export const SHORT_TOL = [0.075, 0.012];
// Footing et sortie longue : plage plus large côté rapide (environ 7:00-7:40 pour une allure de 7:28),
// pour garder une foulée naturelle (retour de Maé : trop lent, la foulée se dégrade).
export const EASY_TOL = [0.06, 0.03];
function easyTarget(st) { return ' ' + pp(st.pace * (1 - EASY_TOL[0])) + '-' + pp(st.pace * (1 + EASY_TOL[1])) + ' Pace'; }
function target(st, tol = 0.03) {
  if (st.kind === 'hill') return '';
  // Efforts de 30 s : pas de zone d'allure envoyée sur la montre (choix de Maé, 29/12) : le GPS ne mesure pas
  // bien une allure sur 30 s, la montre vibrait en plein effort. Seul le bip de fin d'effort reste.
  if (shortRep(st) && st.secs <= 45) return '';
  const [fast, slow] = shortRep(st) ? SHORT_TOL : [tol, tol];
  return ' ' + pp(st.pace * (1 - fast)) + '-' + pp(st.pace * (1 + slow)) + ' Pace';
}

// Syntaxe des entraînements intervals.icu (envoyés ensuite sur la montre Garmin).
export function icuText(s) {
  const out = [];
  const steps = s.steps;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (st.kind === 'rec') continue;
    const next = steps[i + 1];
    if (st.reps && st.reps > 1) {
      out.push('', st.t.replace(/^\d+ × /, '') + ' ' + st.reps + 'x');
      out.push('- ' + durTxt(st) + target(st, st.kind === 'goal' ? 0.015 : 0.03));
      // Récup : pas de cible d'allure (trot libre), sinon la jauge de la montre passe au rouge en trottinant.
      if (next && next.kind === 'rec') out.push('- ' + durTxt(next));
      else if (st.recSecs) out.push('- ' + st.recSecs + 's');
      out.push('');
    } else if (st.kind === 'easy' && st.lap && st.dist > 500 && next && next.stride) {
      // Footing avant les lignes droites (31/12, retour de Maé) : une étape « Press lap » compte les km FAITS sur la
      // montre. On envoie donc une étape à distance (km RESTANTS affichés), puis 500 m ouverts : Lap lance les lignes droites.
      out.push(st.t, '- ' + durTxt({ dist: st.dist - 500 }) + easyTarget(st), '', 'Lap pour les lignes droites', '- Press lap 500mtr' + easyTarget(st), '');
    } else {
      out.push((st.kind === 'warm' ? 'Échauffement' : st.kind === 'cool' ? 'Retour au calme' : st.t));
      out.push('- ' + (st.lap || st.kind === 'warm' ? 'Press lap ' : '') + durTxt(st) + (st.kind === 'easy' || st.kind === 'long' ? easyTarget(st) : target(st, st.kind === 'goal' ? 0.015 : st.kind === 'tempo' ? 0.03 : st.kind === 'work' ? 0.03 : 0.05)));
      if (next && next.kind === 'rec') out.push('- ' + durTxt(next));
      out.push('');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function garminText(s) {
  const lines = [s.title, ''];
  for (const st of s.steps) {
    const what = st.dist != null ? (st.dist >= 1000 ? (st.dist / 1000) + ' km' : st.dist + ' m') : fmtDur(st.secs);
    const tg = st.kind === 'hill' ? 'effort fort' : st.pace ? fmtPace(st.pace * 0.97) + '–' + fmtPace(st.pace * 1.03) + ' /km' : '';
    lines.push((st.reps ? 'Répéter ' + st.reps + ' fois : ' : '') + st.t + ' · ' + (st.lap ? 'jusqu’à appui sur Lap (environ ' + what + ')' : what) + (tg ? ' · allure ' + tg : ''));
  }
  lines.push('', 'Dans Garmin Connect : Entraînement > Exercices > Créer > Course, ajoute ces étapes, puis Envoyer vers l’appareil.');
  return lines.join('\n');
}
