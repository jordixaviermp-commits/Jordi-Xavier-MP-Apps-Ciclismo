// Avituallamiento: catálogo de alimentos configurable, plan automático con variedad y resumen (reglas puras, sin DOM).
// Un plan es una lista de tomas { d (m), items: [{ foodId, qty }], waypointId? }: se guardan por distancia, así
// sobreviven a un cambio de objetivo (la hora se recalcula con el plan de ritmos).
import { planAt, distAtMs, hydration, OBJECTIVES, fmtDur } from './pacing.js';

export const KIND_LABEL = { gel: 'Gel', chew: 'Gominolas', bar: 'Barrita', solid: 'Comida', drink: 'Bebida', salt: 'Sales', water: 'Agua' };

/**
 * Valores TÍPICOS por unidad (revisa el envase): carbs g, na mg de sodio, caf mg de cafeína, ml de líquido.
 * Todo se puede editar en la app; `on` = se usa en el plan automático.
 */
export const DEFAULT_FOODS = [
  { id: 'gel', name: 'Gel energético', icon: '⚡', kind: 'gel', unit: 'gel', carbs: 25, na: 40, caf: 0, ml: 0, salty: false, on: true },
  { id: 'gelcaf', name: 'Gel con cafeína', icon: '☕', kind: 'gel', unit: 'gel', carbs: 25, na: 40, caf: 75, ml: 0, salty: false, on: true },
  { id: 'gomi', name: 'Gominolas', icon: '🧸', kind: 'chew', unit: 'ración', carbs: 22, na: 30, caf: 0, ml: 0, salty: false, on: true },
  { id: 'barra', name: 'Barrita energética', icon: '🍫', kind: 'bar', unit: 'barrita', carbs: 35, na: 60, caf: 0, ml: 0, salty: false, on: true },
  { id: 'barrasal', name: 'Barrita salada', icon: '🍘', kind: 'bar', unit: 'barrita', carbs: 25, na: 300, caf: 0, ml: 0, salty: true, on: true },
  { id: 'platano', name: 'Plátano', icon: '🍌', kind: 'solid', unit: 'plátano', carbs: 25, na: 1, caf: 0, ml: 0, salty: false, on: true },
  { id: 'datil', name: 'Dátil', icon: '🌴', kind: 'solid', unit: 'dátil', carbs: 18, na: 0, caf: 0, ml: 0, salty: false, on: true },
  { id: 'orejon', name: 'Orejones', icon: '🍑', kind: 'solid', unit: 'ración (3)', carbs: 20, na: 5, caf: 0, ml: 0, salty: false, on: true },
  { id: 'sandwich', name: 'Sándwich', icon: '🥪', kind: 'solid', unit: 'sándwich', carbs: 45, na: 400, caf: 0, ml: 0, salty: true, on: true },
  { id: 'arroz', name: 'Bolita de arroz', icon: '🍙', kind: 'solid', unit: 'bolita', carbs: 35, na: 250, caf: 0, ml: 0, salty: true, on: true },
  { id: 'frutos', name: 'Frutos secos', icon: '🥜', kind: 'solid', unit: 'puñado', carbs: 6, na: 5, caf: 0, ml: 0, salty: true, on: false },
  { id: 'iso', name: 'Bebida isotónica', icon: '🥤', kind: 'drink', unit: 'bidón', carbs: 30, na: 400, caf: 0, ml: 500, salty: false, on: true },
  { id: 'agua', name: 'Agua', icon: '💧', kind: 'water', unit: 'bidón', carbs: 0, na: 0, caf: 0, ml: 500, salty: false, on: false },
  { id: 'sales', name: 'Pastilla de sales', icon: '🧂', kind: 'salt', unit: 'pastilla', carbs: 0, na: 250, caf: 0, ml: 0, salty: true, on: true },
];

export const DEFAULT_PREFS = { gph: null, caffeine: true, cafMax: null, salt: true, maxShare: 0.35 };
export const WAYPOINT_TYPES = { refill: { label: 'Avituallamiento', icon: '🚰' }, poi: { label: 'Punto de interés', icon: '🚩' } };

const SWEET_CARBS_MIN = 10; // por debajo de esto no es una fuente de hidratos para rotar
const isCarbSource = (f) => f.on && f.carbs >= SWEET_CARBS_MIN && f.kind !== 'salt' && f.kind !== 'water';
const byIdMap = (foods) => Object.fromEntries(foods.map((f) => [f.id, f]));

/** Valida un alimento editado (números ≥ 0 y razonables). Devuelve el alimento limpio o null. */
export function cleanFood(f) {
  if (!f || f.id === undefined || f.id === null || f.id === '') return null;
  const n = (x, max) => { const v = Number(x); return Number.isFinite(v) && v >= 0 && v <= max ? v : 0; };
  const name = String(f.name || '').trim().slice(0, 40);
  if (!name || !KIND_LABEL[f.kind]) return null;
  return { id: String(f.id), name, icon: String(f.icon || '🍽️').trim().slice(0, 4) || '🍽️', kind: f.kind, unit: String(f.unit || 'ud').trim().slice(0, 20) || 'ud',
    carbs: n(f.carbs, 200), na: n(f.na, 3000), caf: n(f.caf, 400), ml: n(f.ml, 2000), salty: !!f.salty, on: f.on !== false };
}

/** Catálogo guardado: valida cada alimento y quita ids repetidos. Vacío si no queda ninguno. */
export function cleanFoods(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(cleanFood).filter((f) => f && !seen.has(f.id) && seen.add(f.id));
}
/**
 * Tomas y puntos guardados de una ruta: se descarta lo que no encaja (otra ruta, distancias fuera de rango,
 * alimentos sin id, cantidades absurdas) para que unos datos antiguos o dañados nunca bloqueen la app.
 */
export function cleanRoute(rd, key, total = Infinity) {
  const out = { key, custom: false, events: [], waypoints: [] };
  if (!rd || typeof rd !== 'object' || rd.key !== key) return out;
  const ok = (d) => Number.isFinite(d) && d >= 0 && d <= total;
  const ids = new Set(), uid = (id, p, i) => { let v = typeof id === 'string' && id ? id : p + i; while (ids.has(v)) v += '_'; ids.add(v); return v; };
  (Array.isArray(rd.waypoints) ? rd.waypoints : []).forEach((w, i) => {
    const d = Number(w?.d);
    if (w && ok(d) && WAYPOINT_TYPES[w.type]) out.waypoints.push({ id: uid(w.id, 'w', i), type: w.type, name: String(w.name || '').slice(0, 40), d });
  });
  if (rd.custom === true && Array.isArray(rd.events)) {
    out.custom = true;
    rd.events.forEach((e, i) => {
      const d = Number(e?.d);
      const items = (Array.isArray(e?.items) ? e.items : []).filter((it) => it && typeof it.foodId === 'string' && it.foodId)
        .map((it) => ({ foodId: it.foodId, qty: Math.max(1, Math.min(9, Math.round(Number(it.qty)) || 1)) }));
      if (e && ok(d) && items.length) out.events.push({ id: uid(e.id, 'm', i), d, items, ...(typeof e.waypointId === 'string' ? { waypointId: e.waypointId } : {}) });
    });
  }
  return out;
}

// ---------- Objetivos de la marcha ----------

/** Hidratos (g/h), sodio (mg/h), líquido (ml/h) y tope de cafeína (mg) para este ciclista, objetivo y calor. */
export function fuelTargets({ objective = 'good', weight = 70, tempC = 17, prefs = DEFAULT_PREFS } = {}) {
  const h = hydration(tempC);
  const gph = prefs.gph && prefs.gph >= 20 && prefs.gph <= 140 ? Math.round(prefs.gph) : (OBJECTIVES[objective] || OBJECTIVES.good).carbs;
  return { gph, naPerHour: h.naPerHour, mlPerHour: h.mlPerHour, cafMax: prefs.cafMax ?? Math.round(3 * weight) };
}
/** Cada cuántos minutos tomar para que cada toma sea de unos 28 g. */
const takeEveryMin = (gph) => Math.max(15, Math.min(30, Math.round((60 * 28) / gph)));

// ---------- Elección del alimento («lo que toca») ----------

function context(plan, foods, prefs, targets, st, ms, d, atRefill) {
  const at = planAt(plan, d);
  const ahead = planAt(plan, distAtMs(plan, ms + 8 * 60000));
  const frac = ms / plan.totalMs;
  const lastTwo = st.last.slice(0, 2).map((id) => st.by[id]);
  return {
    at, frac, atRefill,
    terrain: at.seg.kind === 'climb' || ahead.seg.kind === 'climb' || at.grade > 0.04 ? 'climb' : 'flat',
    beforeClimb: ahead.seg.kind === 'climb' && at.seg.kind !== 'climb',
    phase: frac < 0.2 ? 'early' : frac > 0.65 ? 'late' : 'mid',
    wantSalty: ms > 75 * 60000 && lastTwo.length === 2 && lastTwo.every((f) => f && !f.salty),
    cafOk: prefs.caffeine && frac > 0.5 && ms < plan.totalMs - 20 * 60000 && ms - st.lastCafMs >= 60 * 60000,
  };
}

function score(f, c, st, prefs, targets, needG) {
  if (f.caf > 0 && (!c.cafOk || st.caf + f.caf > targets.cafMax)) return -Infinity;
  let s = 0;
  const k = f.kind;
  s += (c.terrain === 'climb' ? { gel: 3, chew: 3, drink: 1, bar: 1, solid: -2 } : { solid: 3, bar: 3, chew: 1, gel: 0, drink: 2 })[k] ?? 0;
  if (c.phase === 'late') s += { gel: 2, chew: 2, drink: 2, bar: -1, solid: -2 }[k] ?? 0;
  if (c.phase === 'early') s += { solid: 1, bar: 1, gel: -1 }[k] ?? 0;
  if (c.wantSalty) s += f.salty ? 4 : 0;
  if (c.atRefill && k === 'solid') s += 3;
  if (f.caf > 0) s += 2 + (c.beforeClimb ? 3 : 0);
  if (st.last[0] === f.id) s -= 50;
  s -= 6 * st.last.slice(0, 4).filter((id) => id === f.id).length;
  s -= 0.5 * (st.count[f.id] || 0);
  s -= 0.15 * Math.abs(needG - f.carbs * Math.max(1, Math.round(needG / f.carbs))); // mejor el que cuadra con lo que falta
  const share = st.total > 60 ? (st.consumed[f.id] || 0) / st.total : 0;
  if (share > prefs.maxShare) s -= 40 * (share - prefs.maxShare);
  return s;
}

/** Alimento y cantidad que tocan: cubre lo que falta de hidratos con unidades enteras (el resto pasa a la siguiente toma). */
function pick(plan, foods, prefs, targets, st, ms, d, atRefill, needG) {
  const c = context(plan, foods, prefs, targets, st, ms, d, atRefill);
  const pool = foods.filter(isCarbSource);
  if (!pool.length) return null;
  let best = null, bs = -Infinity;
  for (const f of pool) { const s = score(f, c, st, prefs, targets, needG); if (s > bs) { bs = s; best = f; } }
  if (!best) best = pool.find((f) => !(f.caf > 0)); // si solo quedan alimentos con cafeína y no toca, no hay toma
  if (!best) return null;
  // se redondea hacia arriba (lo que sobra se descuenta de la siguiente); una bebida es una unidad; la cafeína no pasa del tope
  let qty = Math.max(1, Math.min(best.kind === 'drink' ? 1 : 3, Math.round(needG / best.carbs + 0.25)));
  if (best.caf > 0) qty = Math.max(1, Math.min(qty, Math.floor((targets.cafMax - st.caf) / best.caf)));
  return { food: best, qty, ctx: c };
}

function commit(st, food, qty, ms) {
  if (!isCarbSource(food)) return; // las sales y el agua no cuentan para rotar ni repartir
  st.last.unshift(food.id); st.last.length = Math.min(st.last.length, 6);
  const g = food.carbs * qty;
  st.consumed[food.id] = (st.consumed[food.id] || 0) + g; st.total += g; st.count[food.id] = (st.count[food.id] || 0) + qty;
  if (food.caf > 0) { st.caf += food.caf * qty; st.lastCafMs = ms; }
}
const newState = (foods) => ({ last: [], consumed: {}, count: {}, total: 0, caf: 0, lastCafMs: -Infinity, by: byIdMap(foods) });

// ---------- Plan automático ----------

/**
 * Genera las tomas: horas fijas (cada ~25 min) desplazadas hasta ±8 min para no coincidir con bajadas ni rampas,
 * pegadas a un punto de avituallamiento si cae cerca; alimento y cantidad según terreno, fase de la marcha,
 * repetición reciente, reparto dulce/salado y cafeína al final; sales para cubrir el sodio.
 */
export function generateFuel(plan, foods, prefs, targets, waypoints = []) {
  const total = plan.totalMs, everyMs = takeEveryMin(targets.gph) * 60000, st = newState(foods);
  const refills = waypoints.filter((w) => w.type === 'refill').map((w) => ({ ...w, ms: planAt(plan, w.d).ms, used: false }));
  const cost = (ms) => { const g = planAt(plan, distAtMs(plan, ms)).grade; return (g < -0.03 ? 100 : 0) + (g > 0.07 ? 50 : 0) + Math.abs(g) * 100; };
  const events = [];
  for (let base = 20 * 60000, i = 0; base <= total - 15 * 60000; base += everyMs, i++) {
    const prev = events.length ? events[events.length - 1].ms : -Infinity;
    let ms = base, bestC = Infinity, wp = null;
    for (let dm = -8; dm <= 8; dm++) {
      const t = base + dm * 60000;
      if (t < 10 * 60000 || t > total - 5 * 60000 || t - prev < 12 * 60000) continue;
      const cc = cost(t) + Math.abs(dm) * 0.6;
      if (cc < bestC) { bestC = cc; ms = t; }
    }
    if (bestC === Infinity) continue; // ningún minuto cumple (hueco mínimo con la toma anterior): se salta esta toma
    const near = refills.find((w) => !w.used && Math.abs(w.ms - ms) <= 12 * 60000 && w.ms - prev >= 12 * 60000 && w.ms < total - 5 * 60000);
    if (near) { near.used = true; ms = near.ms; wp = near; }
    const d = wp ? wp.d : distAtMs(plan, ms);
    // lo que falta para ir al ritmo del objetivo: acumulado hasta mitad del siguiente intervalo menos lo ya previsto
    const needG = Math.max(12, Math.min(70, (targets.gph * (ms + everyMs / 2)) / 3600000 - st.total));
    const p = pick(plan, foods, prefs, targets, st, ms, d, !!wp, needG);
    if (!p) continue;
    commit(st, p.food, p.qty, ms);
    events.push({ id: 'a' + i, d, ms, items: [{ foodId: p.food.id, qty: p.qty }], ...(wp ? { waypointId: wp.id } : {}) });
  }
  if (prefs.salt) addSalt(plan, foods, targets, events);
  return events.map(({ ms, ...e }) => e);
}

/** Sodio: en cada hora en la que lo comido no llega al 70 % del objetivo, se añade una pastilla de sales a una toma de esa hora. */
function addSalt(plan, foods, targets, events) {
  const salt = foods.find((f) => f.on && f.kind === 'salt' && f.na > 0);
  if (!salt) return;
  const by = byIdMap(foods);
  for (let h = 0; h * 3600000 < plan.totalMs; h++) {
    const a = h * 3600000, b = Math.min(plan.totalMs, a + 3600000), frac = (b - a) / 3600000;
    const inHour = events.filter((e) => e.ms >= a && e.ms < b);
    if (!inHour.length || frac < 0.5) continue;
    const got = inHour.reduce((s, e) => s + e.items.reduce((t, it) => t + (by[it.foodId]?.na || 0) * it.qty, 0), 0);
    const deficit = targets.naPerHour * frac * 0.7 - got;
    if (deficit < 100) continue;
    const e = inHour.find((x) => planAt(plan, x.d).grade < 0.03) || inHour[inHour.length - 1];
    e.items.push({ foodId: salt.id, qty: Math.min(2, Math.ceil(deficit / salt.na)) });
  }
}

/** «Lo que toca» en el punto d (m), dadas las tomas que ya hay antes: para el botón «Añadir aquí». */
export function suggestAt(plan, events, foods, prefs, targets, d) {
  const ms = planAt(plan, d).ms, st = newState(foods), by = st.by;
  const before = events.filter((e) => e.d < d).sort((a, b) => a.d - b.d);
  let got = 0;
  for (const e of before) for (const it of e.items) { const f = by[it.foodId]; if (f) { commit(st, f, it.qty, planAt(plan, e.d).ms); got += f.carbs * it.qty; } }
  const needG = Math.max(15, Math.min(60, (targets.gph * ms) / 3600000 + (targets.gph * takeEveryMin(targets.gph)) / 120 - got));
  const p = pick(plan, foods, prefs, targets, st, ms, d, false, needG);
  if (!p) return null;
  const c = p.ctx, why = [];
  why.push(c.terrain === 'climb' ? 'en subida, algo fácil de tomar' : 'en llano, algo para masticar');
  if (c.wantSalty && p.food.salty) why.push('toca salado tras varias tomas dulces');
  if (p.food.caf > 0) why.push('la cafeína, para la última parte');
  if (st.last[0]) why.push(`distinto de «${by[st.last[0]]?.name}»`);
  return { items: [{ foodId: p.food.id, qty: p.qty }], why: `${p.food.name}: ${why.join('; ')}.` };
}

// ---------- Resumen ----------

/** Parte de la hora i en la que se puede comer (en la última no se come el último cuarto de hora). */
export const hourFrac = (hours, i) => Math.min(1, hours - i) - (i === Math.ceil(hours) - 1 ? 0.25 : 0);
/** ¿Se queda esa hora claramente por debajo del objetivo? */
export const hourIsLow = (g, gph, hours, i) => hourFrac(hours, i) >= 0.4 && g < gph * hourFrac(hours, i) * 0.7;

export const itemsTotals = (items, by) => items.reduce((t, it) => {
  const f = by[it.foodId]; if (!f) return t;
  return { carbs: t.carbs + f.carbs * it.qty, na: t.na + f.na * it.qty, caf: t.caf + f.caf * it.qty, ml: t.ml + f.ml * it.qty };
}, { carbs: 0, na: 0, caf: 0, ml: 0 });

/** Totales, hidratos por hora, y avisos (sin gramos, huecos largos, horas por debajo del objetivo, cafeína, sodio). */
export function summarize(plan, events, foods, targets) {
  const by = byIdMap(foods), hours = plan.totalMs / 3600000, nH = Math.ceil(hours);
  const tot = { carbs: 0, na: 0, caf: 0, ml: 0 }, perHour = Array.from({ length: nH }, () => 0), perHourNa = Array.from({ length: nH }, () => 0);
  const count = {}, sorted = [...events].sort((a, b) => a.d - b.d);
  const timed = sorted.map((e) => ({ e, ms: planAt(plan, e.d).ms, t: itemsTotals(e.items, by) }));
  for (const { e, ms, t } of timed) {
    for (const k of Object.keys(tot)) tot[k] += t[k];
    const h = Math.min(nH - 1, Math.floor(ms / 3600000)); perHour[h] += t.carbs; perHourNa[h] += t.na;
    for (const it of e.items) count[it.foodId] = (count[it.foodId] || 0) + it.qty;
  }
  const warnings = [];
  const zero = foods.filter((f) => f.on && f.carbs === 0 && f.kind !== 'salt' && f.kind !== 'water');
  if (zero.length) warnings.push(`Sin gramos de hidratos configurados: ${zero.map((f) => f.name).join(', ')}. No suman a tu nutrición.`);
  const missing = new Set(); for (const e of events) for (const it of e.items) if (!by[it.foodId]) missing.add(it.foodId);
  if (missing.size) warnings.push('Hay tomas con alimentos que ya no existen en tu catálogo.');
  let gap = 0, gapAt = 0;
  for (let i = 1; i < timed.length; i++) { const g = timed[i].ms - timed[i - 1].ms; if (g > gap) { gap = g; gapAt = timed[i - 1].e.d; } }
  if (gap > 40 * 60000) warnings.push(`Hueco de ${fmtDur(gap)} sin comer a partir del km ${(gapAt / 1000).toFixed(0)}.`);
  const low = perHour.map((g, h) => ({ g, h })).filter((x) => hourIsLow(x.g, targets.gph, hours, x.h));
  if (low.length) warnings.push(`Por debajo del objetivo (${targets.gph} g/h) en la hora ${low.map((x) => x.h + 1).join(', ')}.`);
  if (tot.caf > targets.cafMax) warnings.push(`Cafeína ${Math.round(tot.caf)} mg: pasa de tu tope de ${targets.cafMax} mg.`);
  const naH = tot.na / hours;
  if (events.length && naH < targets.naPerHour * 0.6) warnings.push(`Sodio ${Math.round(naH)} mg/h, por debajo de lo que pide el calor (~${targets.naPerHour} mg/h). Añade sales o comida salada.`);
  return { carbs: Math.round(tot.carbs), gph: Math.round((tot.carbs / hours) * 10) / 10, na: Math.round(tot.na), naPerHour: Math.round(naH),
    caf: Math.round(tot.caf), ml: Math.round(tot.ml), count, n: events.length, perHour, perHourNa, warnings, hours };
}

/** Por cada tramo entre puntos de avituallamiento: kilómetros, tiempo, hidratos y líquido que hay que llevar. */
export function sectors(plan, events, foods, targets, waypoints) {
  const by = byIdMap(foods), cuts = [0, ...waypoints.filter((w) => w.type === 'refill').map((w) => w.d).sort((a, b) => a - b), plan.total];
  const out = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i], b = cuts[i + 1];
    if (b - a < 1) continue;
    const ms = planAt(plan, b).ms - (i ? planAt(plan, a).ms : 0);
    const ev = events.filter((e) => e.d >= a && (e.d < b || (i === cuts.length - 2 && e.d <= b)));
    const t = ev.reduce((s, e) => { const x = itemsTotals(e.items, by); return { carbs: s.carbs + x.carbs, ml: s.ml + x.ml, n: s.n + 1 }; }, { carbs: 0, ml: 0, n: 0 });
    out.push({ from: a, to: b, ms, carbs: t.carbs, takes: t.n, mlNeeded: Math.round((targets.mlPerHour * ms) / 3600000 / 50) * 50 });
  }
  return out;
}

/** Plan de avituallamiento en texto plano. */
export function fuelAsText(plan, events, foods, waypoints = []) {
  const by = byIdMap(foods), L = [];
  const rows = [...events.map((e) => ({ d: e.d, e })), ...waypoints.map((w) => ({ d: w.d, w }))].sort((a, b) => a.d - b.d);
  for (const r of rows) {
    const t = fmtDur(planAt(plan, r.d).ms), km = `km ${(r.d / 1000).toFixed(1)}`;
    if (r.w) L.push(`${t} · ${km} · ${WAYPOINT_TYPES[r.w.type]?.icon || ''} ${r.w.name || WAYPOINT_TYPES[r.w.type]?.label}`);
    else L.push(`${t} · ${km} · ${r.e.items.map((it) => `${it.qty} × ${by[it.foodId]?.name || '?'}`).join(' + ')} (${Math.round(itemsTotals(r.e.items, by).carbs)} g)`);
  }
  return L.join('\n');
}
