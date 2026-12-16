import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseGPX, buildTrack } from '../pacing/js/track.js';
import { planRoute, planAt, DEFAULT_PROFILE } from '../pacing/js/pacing.js';
import * as F from '../pacing/js/fuel.js';

const track = buildTrack(parseGPX(readFileSync(new URL('../pacing/ejemplo.gpx', import.meta.url), 'utf8')).points);
const plan = planRoute(track.points, { ...DEFAULT_PROFILE, ftp: 310, weight: 69 }, 'good'); // ~7 h
const foods = F.DEFAULT_FOODS, prefs = F.DEFAULT_PREFS;
const targets = F.fuelTargets({ objective: 'good', weight: 69, tempC: 17, prefs });
const by = Object.fromEntries(foods.map((f) => [f.id, f]));
const gen = (o = {}) => F.generateFuel(plan, o.foods || foods, o.prefs || prefs, o.targets || targets, o.wps || []);
const main = (e) => e.items.map((i) => i.foodId).filter((id) => by[id].kind !== 'salt');

test('en 7 horas no se repite el mismo alimento seguido y hay variedad real', () => {
  const ev = gen();
  assert.ok(ev.length >= 14);
  for (let i = 1; i < ev.length; i++) assert.notDeepEqual(main(ev[i]), main(ev[i - 1]), `repetido en la toma ${i}`);
  const kinds = new Set(ev.flatMap(main));
  assert.ok(kinds.size >= 8, `solo ${kinds.size} alimentos distintos`);
  const counts = {}; for (const e of ev) for (const id of main(e)) counts[id] = (counts[id] || 0) + 1;
  assert.ok(Math.max(...Object.values(counts)) <= Math.ceil(ev.length * 0.3), 'un alimento domina el plan');
});

test('los hidratos totales cumplen el objetivo (±15 %) y respetan los gramos configurados', () => {
  const s = F.summarize(plan, gen(), foods, targets);
  assert.ok(Math.abs(s.gph - targets.gph) < targets.gph * 0.15, `${s.gph} g/h`);
  const gel2 = foods.map((f) => (f.id === 'gel' ? { ...f, carbs: 40 } : f));
  const ev = F.generateFuel(plan, gel2, prefs, targets, []);
  const exp = ev.reduce((t, e) => t + e.items.reduce((u, i) => u + (gel2.find((f) => f.id === i.foodId).carbs) * i.qty, 0), 0);
  assert.equal(F.summarize(plan, ev, gel2, targets).carbs, Math.round(exp));
});

test('ninguna toma cae en una bajada fuerte y siempre hay una toma de comida salada tras varias dulces', () => {
  const ev = gen();
  for (const e of ev) assert.ok(planAt(plan, e.d).grade > -0.04, `toma en bajada km ${e.d / 1000}`);
  assert.ok(ev.some((e) => main(e).some((id) => by[id].salty)));
});

test('la cafeína solo aparece en la segunda mitad y no pasa del tope', () => {
  const ev = gen({ prefs: { ...prefs, cafMax: 160 } });
  const withCaf = ev.filter((e) => e.items.some((i) => by[i.foodId].caf > 0));
  assert.ok(withCaf.length >= 1);
  for (const e of withCaf) assert.ok(planAt(plan, e.d).ms > plan.totalMs * 0.5 - 60000, 'cafeína antes de la mitad'); // 1 min de margen: el tiempo se calcula cada 100 m
  assert.ok(F.summarize(plan, ev, foods, { ...targets, cafMax: 160 }).caf <= 160);
  assert.equal(gen({ prefs: { ...prefs, caffeine: false } }).some((e) => e.items.some((i) => by[i.foodId].caf > 0)), false);
});

test('un avituallamiento atrae una toma de comida sólida justo en ese punto', () => {
  const wps = [{ id: 'w1', type: 'refill', d: 70000, name: 'Av.' }, { id: 'w2', type: 'refill', d: 140000, name: 'Av.' }];
  const ev = gen({ wps });
  for (const w of wps) {
    const e = ev.find((x) => x.waypointId === w.id);
    assert.ok(e, 'sin toma en el avituallamiento');
    assert.equal(e.d, w.d);
    assert.ok(main(e).some((id) => by[id].kind === 'solid'), 'en el avituallamiento toca comida');
  }
});

test('sin gramos configurados no suma y lo avisa; sin alimentos activos no hay plan', () => {
  const zero = foods.map((f) => (f.id === 'gel' ? { ...f, carbs: 0 } : f));
  const ev = F.generateFuel(plan, zero, prefs, targets, []);
  assert.ok(!ev.some((e) => e.items.some((i) => i.foodId === 'gel')), 'usa un gel sin gramos');
  assert.match(F.summarize(plan, [{ d: 50000, items: [{ foodId: 'gel', qty: 1 }] }], zero, targets).warnings.join(' '), /Sin gramos/);
  assert.deepEqual(F.generateFuel(plan, foods.map((f) => ({ ...f, on: false })), prefs, targets, []), []);
});

test('«lo que toca» cambia según lo ya comido y explica por qué', () => {
  const ev = gen();
  const a = F.suggestAt(plan, [], foods, prefs, targets, 30000), b = F.suggestAt(plan, ev, foods, prefs, targets, 100000);
  assert.ok(a.items.length === 1 && b.items.length === 1 && a.why.length > 10);
  const last = [...ev].filter((e) => e.d < 100000).pop();
  assert.ok(!main(last).includes(b.items[0].foodId), 'repite lo último');
});

test('los avisos detectan huecos largos y horas por debajo del objetivo', () => {
  const s = F.summarize(plan, [{ d: 20000, items: [{ foodId: 'gel', qty: 1 }] }, { d: 190000, items: [{ foodId: 'gel', qty: 1 }] }], foods, targets);
  assert.match(s.warnings.join(' '), /Hueco/);
  assert.match(s.warnings.join(' '), /por debajo del objetivo/i);
});

test('entre avituallamientos se calcula cuánto llevar y cleanFood rechaza datos absurdos', () => {
  const wps = [{ id: 'w1', type: 'refill', d: 70000 }];
  const sec = F.sectors(plan, gen({ wps }), foods, targets, wps);
  assert.equal(sec.length, 2);
  assert.ok(sec.every((s) => s.mlNeeded > 0 && s.ms > 0));
  assert.equal(F.cleanFood({ id: 'x', name: '  ', kind: 'gel' }), null);
  assert.equal(F.cleanFood({ id: 'x', name: 'Algo', kind: 'raro' }), null);
  assert.equal(F.cleanFood({ id: 'x', name: 'Algo', kind: 'gel', carbs: -5, na: 'abc' }).carbs, 0);
});

test('la cafeína nunca pasa del tope ni aparece con la cafeína desactivada, aunque solo quede un alimento con cafeína', () => {
  const only = foods.map((f) => ({ ...f, on: f.id === 'gelcaf' }));
  const off = { ...prefs, caffeine: false };
  const tgOff = F.fuelTargets({ objective: 'good', weight: 69, tempC: 17, prefs: off });
  assert.deepEqual(F.generateFuel(plan, only, off, tgOff, []), [], 'toma cafeína con la cafeína desactivada');
  for (const gph of [75, 120, 140]) {
    const p2 = { ...prefs, gph, cafMax: 160 }, tg = F.fuelTargets({ objective: 'good', weight: 69, tempC: 17, prefs: p2 });
    const ev = F.generateFuel(plan, foods, p2, tg, []);
    assert.ok(F.summarize(plan, ev, foods, tg).caf <= 160, `${gph} g/h pasa del tope`);
  }
  const zero = F.fuelTargets({ objective: 'good', weight: 69, tempC: 17, prefs: { ...prefs, cafMax: 0 } });
  assert.equal(zero.cafMax, 0);
  assert.equal(F.summarize(plan, gen({ targets: zero, prefs: { ...prefs, cafMax: 0 } }), foods, zero).caf, 0);
});

test('una bebida es una sola unidad por toma aunque falten muchos hidratos', () => {
  const tg = F.fuelTargets({ objective: 'max', weight: 69, tempC: 17, prefs: { ...prefs, gph: 140 } });
  for (const e of F.generateFuel(plan, foods, { ...prefs, gph: 140 }, tg, [])) for (const it of e.items) if (by[it.foodId].kind === 'drink') assert.equal(it.qty, 1);
});

test('datos guardados dañados o antiguos se sanean y nunca rompen el cálculo', () => {
  const key = 'k';
  assert.deepEqual(F.cleanRoute(null, key), { key, custom: false, events: [], waypoints: [] });
  assert.deepEqual(F.cleanRoute({ key: 'otra', custom: true, events: [{ d: 1, items: [{ foodId: 'gel', qty: 1 }] }] }, key).events, []);
  const bad = F.cleanRoute({ key, custom: true, events: null }, key);
  assert.equal(bad.custom, false, 'unas tomas dañadas vuelven al plan automático'); assert.deepEqual(bad.events, []); assert.deepEqual(bad.waypoints, []);
  const r = F.cleanRoute({ key, custom: true,
    events: [{ id: 'a', d: 5000, items: [{ foodId: 'gel', qty: 99 }] }, { id: 'a', d: 9000, items: [{ foodId: 'gel', qty: '2' }] }, { d: -3, items: [{ foodId: 'gel', qty: 1 }] }, { d: 1000 }, { d: 1000, items: [{ qty: 1 }] }, null],
    waypoints: [{ id: 'w', type: 'refill', d: 100, name: 'x'.repeat(100) }, { type: 'raro', d: 5 }, { type: 'poi', d: 9e9 }] }, key, 200000);
  assert.deepEqual(r.events.map((e) => [e.id, e.items[0].qty]), [['a', 9], ['a_', 2]]);
  assert.equal(r.waypoints.length, 1); assert.equal(r.waypoints[0].name.length, 40);
  // lo saneado se puede resumir sin lanzar
  F.summarize(plan, r.events, foods, targets); F.sectors(plan, r.events, foods, targets, r.waypoints);
  // catálogo: ids repetidos o ausentes
  const cat = F.cleanFoods([{ id: 'x', name: 'A', kind: 'gel', carbs: 10 }, { id: 'x', name: 'B', kind: 'gel', carbs: 99 }, { name: 'C', kind: 'gel' }, 'basura', null]);
  assert.deepEqual(cat.map((f) => f.name), ['A']);
  assert.deepEqual(F.cleanFoods('no es una lista'), []);
});

test('el plan automático no deja huecos mínimos entre tomas con varios avituallamientos', () => {
  const wps = [30, 55, 80, 105, 130, 155, 180].map((km, i) => ({ id: 'w' + i, type: 'refill', d: km * 1000, name: 'Av' }));
  const ev = F.generateFuel(plan, foods, prefs, targets, wps).map((e) => planAt(plan, e.d).ms).sort((a, b) => a - b);
  for (let i = 1; i < ev.length; i++) assert.ok(ev[i] - ev[i - 1] >= 11.9 * 60000, `toma a solo ${(ev[i] - ev[i - 1]) / 60000} min de la anterior`);
});
