// Pantalla de avituallamiento: catálogo de alimentos, tomas sobre el perfil, puntos y resumen.
// Todo lo que se guarda va al dispositivo (catálogo, ajustes y, por ruta, las tomas y puntos editados).
import { DEFAULT_FOODS, DEFAULT_PREFS, WAYPOINT_TYPES, KIND_LABEL as FOOD_KIND, cleanFood, fuelTargets, generateFuel, suggestAt,
  hourIsLow, summarize, sectors, itemsTotals, fuelAsText, cleanFoods, cleanRoute } from './fuel.js';
import { planAt, fmtDur } from './pacing.js';

const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function initFuel(env) {
  const { store, esc, num, dlg, toast, profileSvg, bindScrub, rerender, $ } = env;
  let foods = (() => {
    const ok = cleanFoods(store.get('foods', null));
    return ok.length ? ok : DEFAULT_FOODS.map((f) => ({ ...f }));
  })();
  const cleanPrefs = (p) => { const s = p && typeof p === 'object' ? p : {}, n = (x, a, b) => (Number.isFinite(Number(x)) && x !== null && x !== '' && Number(x) >= a && Number(x) <= b ? Number(x) : null);
    return { gph: n(s.gph, 20, 140), cafMax: n(s.cafMax, 0, 600), caffeine: s.caffeine !== false, salt: s.salt !== false, maxShare: DEFAULT_PREFS.maxShare }; };
  let prefs = cleanPrefs(store.get('fprefs', {}));
  let ctx = null, rd = null, targets = null, events = [], sum = null, secs = [];
  let tab = 'plan', cursor = null;
  const by = () => Object.fromEntries(foods.map((f) => [f.id, f]));
  const total = () => ctx.track.distance;

  // ---------- Cálculo ----------
  function compute(c) {
    if (c) ctx = c;
    if (!ctx) return null;
    const key = `${ctx.name}|${Math.round(ctx.track.distance)}`;
    if (!rd || rd.key !== key) { rd = cleanRoute(store.get('fuelroutes', {})?.[key], key, ctx.track.distance); cursor = null; }
    targets = fuelTargets({ objective: ctx.objective, weight: ctx.weight, tempC: ctx.tempC, prefs });
    const base = rd.custom ? rd.events : generateFuel(ctx.plan, foods, prefs, targets, rd.waypoints);
    events = base.map((e, i) => ({ ...e, id: e.id || 'm' + i })).sort((a, b) => a.d - b.d);
    sum = summarize(ctx.plan, events, foods, targets);
    secs = sectors(ctx.plan, events, foods, targets, rd.waypoints);
    return sum;
  }
  /** Se guarda por ruta (las 10 últimas): editar otra ruta no borra lo de esta. */
  const persist = () => {
    const all = store.get('fuelroutes', {}) || {};
    all[rd.key] = { ...rd, t: Date.now() };
    const keep = Object.entries(all).sort((a, b) => (b[1]?.t || 0) - (a[1]?.t || 0)).slice(0, 10);
    store.set('fuelroutes', Object.fromEntries(keep));
  };
  /** Cualquier cambio a mano pasa el plan a «personalizado» (se queda como está aunque cambie el objetivo). */
  function edit(fn) {
    if (!rd.custom) { rd.events = events.map(({ id, d, items, waypointId }) => ({ id, d, items, ...(waypointId ? { waypointId } : {}) })); rd.custom = true; }
    fn(rd); rd.events.sort((a, b) => a.d - b.d); persist(); compute(); rerender();
  }
  function editWaypoints(fn) { fn(rd.waypoints); rd.waypoints.sort((a, b) => a.d - b.d); persist(); compute(); rerender(); }
  function saveFoods() { store.set('foods', foods); compute(); rerender(); }
  const toAuto = () => { rd.custom = false; rd.events = []; persist(); compute(); rerender(); toast('Plan automático'); };

  // ---------- Piezas de pantalla ----------
  const timeAt = (d) => fmtDur(planAt(ctx.plan, d).ms);
  const where = (d) => { const s = planAt(ctx.plan, d).seg; return s.kind === 'climb' ? `${s.name} ${s.climbNo}` : s.name; };
  const itemsLabel = (items) => { const B = by(); return items.map((it) => `${it.qty > 1 ? it.qty + ' × ' : ''}${esc(B[it.foodId]?.name || '(borrado)')}`).join(' + '); };

  function hoursChart() {
    const W = 300, H = 88, top = 14, bot = 16, n = sum.perHour.length;
    const max = Math.max(targets.gph * 1.35, ...sum.perHour, 1), y = (g) => H - bot - (g / max) * (H - top - bot), bw = W / n;
    let s = `<svg viewBox="0 0 ${W} ${H}" class="hch" role="img" aria-label="Hidratos por hora">`;
    sum.perHour.forEach((g, i) => {
      const low = hourIsLow(g, targets.gph, sum.hours, i);
      s += `<rect x="${i * bw + 4}" y="${y(g)}" width="${bw - 8}" height="${Math.max(0, H - bot - y(g))}" rx="3" fill="${low ? 'var(--orange)' : 'var(--accent)'}" opacity=".85"/>
        <text x="${i * bw + bw / 2}" y="${y(g) - 3}" text-anchor="middle" fill="#e8ecf1" font-size="9" font-family="system-ui">${Math.round(g)}</text>
        <text x="${i * bw + bw / 2}" y="${H - 4}" text-anchor="middle" fill="#8b95a5" font-size="9" font-family="system-ui">${i + 1}h</text>`;
    });
    return s + `<line x1="0" x2="${W}" y1="${y(targets.gph)}" y2="${y(targets.gph)}" stroke="#34d399" stroke-dasharray="4 3" stroke-width="1"/>
      <text x="${W - 2}" y="${y(targets.gph) - 3}" text-anchor="end" fill="#34d399" font-size="9" font-family="system-ui">objetivo ${targets.gph} g/h</text></svg>`;
  }

  function totalsHtml() {
    return `<div class="totals"><div><b>${num(sum.gph, 1)} g/h</b>hidratos</div><div><b>${sum.carbs} g</b>total</div><div><b>${sum.n}</b>tomas</div><div><b>${sum.naPerHour} mg/h</b>sodio</div></div>`;
  }
  const warningsHtml = () => sum.warnings.map((w) => `<p class="warn">⚠ ${esc(w)}</p>`).join('');

  /** Contenido de «Nutrición» en la pantalla de la ruta. */
  function summaryHtml() {
    return `<p class="hint">${ctx.tempFrom ? esc(ctx.tempFrom) + '.' : `Sin fecha no hay previsión: el líquido está calculado para un día de unos ${ctx.tempC} °C.`} Objetivo ${targets.gph} g/h de hidratos, ${targets.naPerHour} mg/h de sodio y ~${targets.mlPerHour} ml/h de líquido.</p>
      ${totalsHtml()}<div class="card">${hoursChart()}${warningsHtml()}</div>
      <button class="btn primary wide" data-fuel="open">Abrir avituallamiento: ${sum.n} tomas →</button>`;
  }
  const badge = () => `${sum.n} tomas · ${num(sum.gph, 0)} g/h`;

  function pinsHtml() {
    const B = by(), t = total();
    return events.map((e) => `<button class="fpin" data-ev="${esc(e.id)}" style="left:calc(${((e.d / t) * 100).toFixed(2)}% - 10px)" aria-label="${esc(`Toma km ${(e.d / 1000).toFixed(0)}: ${B[e.items[0]?.foodId]?.name || ''}`)}">${esc(B[e.items[0]?.foodId]?.icon || '🍽️')}</button>`).join('')
      + rd.waypoints.map((w) => `<button class="fpin wp" data-wp="${esc(w.id)}" style="left:calc(${((w.d / t) * 100).toFixed(2)}% - 10px)" aria-label="${esc(`${WAYPOINT_TYPES[w.type]?.label || 'Punto'} km ${(w.d / 1000).toFixed(0)}`)}">${WAYPOINT_TYPES[w.type]?.icon || '🚩'}</button>`).join('');
  }
  function addBarHtml() {
    if (cursor == null) return '<p class="hint" style="margin:8px var(--gutter)">Toca o arrastra por el perfil para elegir un kilómetro y añadir una toma o un punto ahí.</p>';
    const at = planAt(ctx.plan, cursor);
    return `<div class="addbar"><div><b>km ${num(cursor / 1000, 1)}</b> · ${esc(fmtDur(at.ms))} · ${esc(where(cursor))} · ${num(at.grade * 100, 1)}%</div>
      <div class="row"><button class="btn primary" data-fuel="addhere">＋ Lo que toca</button><button class="btn" data-fuel="addpick">Elegir…</button><button class="btn" data-fuel="addwp">🚩 Punto</button></div></div>`;
  }

  function planTab() {
    const B = by(), groups = [];
    for (const e of events) { const h = Math.floor(planAt(ctx.plan, e.d).ms / 3600000); (groups[h] ||= []).push(e); }
    let h = '';
    groups.forEach((g, i) => {
      if (!g) return;
      const gram = g.reduce((s, e) => s + itemsTotals(e.items, B).carbs, 0);
      h += `<h3 class="hh">Hora ${i + 1}<span>${Math.round(gram)} g</span></h3>`;
      for (const e of g) {
        const t = itemsTotals(e.items, B), wp = rd.waypoints.find((w) => w.id === e.waypointId);
        h += `<button class="ev" data-ev="${esc(e.id)}"><span class="ic">${esc(B[e.items[0]?.foodId]?.icon || '🍽️')}</span>
          <span class="tx"><b>${esc(timeAt(e.d))} · km ${num(e.d / 1000, 1)}</b><span>${esc(wp ? '🚰 ' + (wp.name || 'Avituallamiento') : where(e.d))} · ${itemsLabel(e.items)}</span></span>
          <span class="am">${Math.round(t.carbs)} g<small>${Math.round(t.na)} mg Na</small></span></button>`;
      }
    });
    return (h || '<p class="hint">Todavía no hay tomas. Toca el perfil y pulsa «Lo que toca».</p>') + '<div class="row2"><button class="btn primary" data-fuel="newtake">＋ Nueva toma</button></div>';
  }
  function foodsTab() {
    let h = '<p class="hint">Valores típicos por unidad: <b>revisa el envase</b> y ajústalos a lo que llevas. Los que tienen «usar» activo entran en el plan automático.</p>';
    for (const f of foods) {
      const zero = f.carbs === 0 && f.kind !== 'salt' && f.kind !== 'water';
      h += `<div class="food${f.on ? '' : ' off'}"><button class="ev" data-food="${esc(f.id)}"><span class="ic">${esc(f.icon)}</span>
        <span class="tx"><b>${esc(f.name)}</b><span>${esc(FOOD_KIND[f.kind])} · por ${esc(f.unit)}: ${f.carbs} g CH${f.na ? ` · ${f.na} mg Na` : ''}${f.caf ? ` · ${f.caf} mg cafeína` : ''}${f.ml ? ` · ${f.ml} ml` : ''}</span>${zero ? '<span class="warn">sin gramos: no suma</span>' : ''}</span></button>
        <button class="use${f.on ? ' on' : ''}" data-fon="${esc(f.id)}" aria-pressed="${f.on}">${f.on ? 'Usar' : 'No'}</button></div>`;
    }
    return h + '<div class="row2"><button class="btn primary" data-fuel="newfood">＋ Alimento propio</button><button class="btn" data-fuel="resetfoods">Restaurar catálogo</button></div>';
  }
  function pointsTab() {
    let h = '<p class="hint">Marca dónde hay avituallamiento (🚰): el plan automático coloca ahí una toma que se pueda comer parado, y abajo ves cuánto llevar hasta el siguiente.</p>';
    for (const w of rd.waypoints) {
      h += `<button class="ev" data-wp="${esc(w.id)}"><span class="ic">${WAYPOINT_TYPES[w.type]?.icon || '🚩'}</span><span class="tx"><b>${esc(w.name || WAYPOINT_TYPES[w.type]?.label)}</b><span>km ${num(w.d / 1000, 1)} · ${esc(timeAt(w.d))}</span></span></button>`;
    }
    if (!rd.waypoints.length) h += '<p class="hint">Aún no hay puntos. Toca el perfil y pulsa «🚩 Punto».</p>';
    if (rd.waypoints.some((w) => w.type === 'refill')) {
      h += '<h3 class="hh">Entre avituallamientos</h3>';
      for (const s of secs) h += `<div class="sec2"><b>km ${num(s.from / 1000, 0)} → ${num(s.to / 1000, 0)}</b> · ${esc(fmtDur(s.ms))}<span>${s.takes} tomas · ${s.carbs} g de hidratos · lleva ~${s.mlNeeded} ml</span></div>`;
    }
    return h + '<div class="row2"><button class="btn primary" data-fuel="newwp">＋ Añadir punto</button></div>';
  }

  function view() {
    const tabs = [['plan', 'Plan'], ['foods', 'Alimentos'], ['points', 'Puntos']];
    return `<div class="bar"><button class="icon" data-act="fback" aria-label="Volver">${env.ICON.back}</button><h1>Avituallamiento</h1><button class="icon" data-fuel="menu" aria-label="Más">${env.ICON.more}</button></div>
      <div class="profile"><div id="fwrap" style="position:relative">${profileSvg('fprof', { markers: false, h: 130 })}${pinsHtml()}</div></div>
      <div id="addbar">${addBarHtml()}</div>
      <div class="card">${totalsHtml()}${hoursChart()}${warningsHtml()}${rd.custom ? '<p class="note">Plan personalizado (editado a mano). <button class="more" data-fuel="auto">Volver al automático</button></p>' : ''}</div>
      <div class="chips">${tabs.map(([k, l]) => `<button class="chip${k === tab ? ' on' : ''}" data-ftab="${k}">${l}</button>`).join('')}</div>
      <div id="ftab">${tab === 'plan' ? planTab() : tab === 'foods' ? foodsTab() : pointsTab()}</div>`;
  }
  function bind() {
    const svg = $('#fprof');
    if (!svg) return;
    const show = bindScrub(svg, null, (d) => { cursor = d; $('#addbar').innerHTML = addBarHtml(); }, { keep: true });
    if (cursor != null) show(cursor / total());
  }

  // ---------- Diálogos ----------
  function evDialog(work, isNew, why = '') {
    const B = by();
    const readKm = () => { const v = parseFloat(String($('#fx-km')?.value).replace(',', '.')); if (Number.isFinite(v)) work.d = clamp(v * 1000, 0, total()); };
    const paint = () => {
      const t = itemsTotals(work.items, B);
      const d = dlg(`<form onsubmit="return false"><h2>${isNew ? 'Nueva toma' : 'Editar toma'}</h2>${why ? `<p class="note">${esc(why)}</p>` : ''}
        <div class="two"><label>Kilómetro<input id="fx-km" type="number" step="0.1" min="0" max="${(total() / 1000).toFixed(1)}" value="${(work.d / 1000).toFixed(1)}"></label>
        <div class="note" style="align-self:end">${esc(timeAt(work.d))} desde la salida · ${esc(where(work.d))}</div></div>
        <div>${work.items.map((it, i) => { const f = B[it.foodId]; return `<div class="irow"><span class="ic">${f ? esc(f.icon) : '?'}</span>
          <span class="nm">${esc(f?.name || '(borrado)')}<small>${f ? `${f.carbs * it.qty} g · ${f.na * it.qty} mg Na${f.caf ? ` · ${f.caf * it.qty} mg cafeína` : ''}` : ''}</small></span>
          <span class="stp"><button type="button" data-fx="m" data-i="${i}">−</button><b>${it.qty}</b><button type="button" data-fx="p" data-i="${i}">+</button></span><button type="button" class="x" data-fx="x" data-i="${i}" aria-label="Quitar">✕</button></div>`; }).join('') || '<p class="note">Sin alimentos: añade alguno.</p>'}</div>
        <label>Añadir alimento<select id="fx-add"><option value="">Elegir…</option>${foods.map((f) => `<option value="${esc(f.id)}">${esc(f.icon)} ${esc(f.name)} (${f.carbs} g)</option>`).join('')}</select></label>
        <p class="note">Total: <b>${Math.round(t.carbs)} g</b> de hidratos · ${Math.round(t.na)} mg de sodio${t.caf ? ` · ${Math.round(t.caf)} mg de cafeína` : ''}</p>
        <div class="row"><button type="button" class="btn" data-fx="cancel">Cancelar</button>${isNew ? '' : '<button type="button" class="btn danger" data-fx="del">Borrar</button>'}<button type="button" class="btn primary" data-fx="save">Guardar</button></div></form>`);
      d.onchange = (e) => { if (e.target.id === 'fx-add' && e.target.value) { readKm(); work.items.push({ foodId: e.target.value, qty: 1 }); paint(); } };
      d.onclick = (e) => {
        const b = e.target.closest('[data-fx]'); if (!b) return;
        const i = +b.dataset.i, a = b.dataset.fx;
        if (a === 'cancel') return d.close();
        if (a === 'p' || a === 'm' || a === 'x') { readKm(); if (a === 'p') work.items[i].qty = Math.min(9, work.items[i].qty + 1); else if (a === 'm') work.items[i].qty = Math.max(1, work.items[i].qty - 1); else work.items.splice(i, 1); return paint(); }
        if (a === 'del') { d.close(); return edit((r) => { r.events = r.events.filter((x) => x.id !== work.id); }); }
        if (a === 'save') {
          readKm();
          if (!work.items.length) return toast('Añade al menos un alimento');
          d.close();
          edit((r) => { r.events = r.events.filter((x) => x.id !== work.id); r.events.push({ id: work.id, d: work.d, items: work.items, ...(work.waypointId ? { waypointId: work.waypointId } : {}) }); });
        }
      };
    };
    paint();
  }
  const openEv = (id) => { const e = events.find((x) => x.id === id); if (e) evDialog({ id: e.id, d: e.d, items: e.items.map((i) => ({ ...i })), waypointId: e.waypointId }, false); };
  /** Nueva toma en el kilómetro marcado en el perfil (o a mitad de ruta si no hay), con «lo que toca» ya puesto. */
  function addHere(pick) {
    const d0 = cursor ?? total() / 2;
    const s = suggestAt(ctx.plan, events, foods, prefs, targets, d0);
    evDialog({ id: uid('e'), d: d0, items: pick || !s ? [] : s.items }, true, pick ? '' : s?.why || 'No hay alimentos activos en tu catálogo.');
  }

  function foodDialog(f) {
    const isNew = !f, w = f ? { ...f } : { id: uid('c'), name: '', icon: '🍽️', kind: 'solid', unit: 'ud', carbs: 0, na: 0, caf: 0, ml: 0, salty: false, on: true };
    const d = dlg(`<form id="ff" onsubmit="return false"><h2>${isNew ? 'Alimento propio' : 'Editar alimento'}</h2>
      <div class="two"><label>Nombre<input name="name" value="${esc(w.name)}" maxlength="40" required></label><label>Icono<input name="icon" value="${esc(w.icon)}" maxlength="4"></label></div>
      <div class="two"><label>Tipo<select name="kind">${Object.entries(FOOD_KIND).map(([k, l]) => `<option value="${k}"${k === w.kind ? ' selected' : ''}>${l}</option>`).join('')}</select></label><label>Unidad<input name="unit" value="${esc(w.unit)}" maxlength="20"></label></div>
      <div class="two"><label>Hidratos por unidad (g)<input name="carbs" type="number" step="0.5" min="0" value="${w.carbs}"></label><label>Sodio (mg)<input name="na" type="number" min="0" value="${w.na}"></label></div>
      <div class="two"><label>Cafeína (mg)<input name="caf" type="number" min="0" value="${w.caf}"></label><label>Líquido (ml)<input name="ml" type="number" min="0" value="${w.ml}"></label></div>
      <label class="chk"><input name="salty" type="checkbox"${w.salty ? ' checked' : ''}> Es salado (el plan alterna dulce y salado)</label>
      <label class="chk"><input name="on" type="checkbox"${w.on ? ' checked' : ''}> Usar en el plan automático</label>
      <div class="row"><button type="button" class="btn" data-fx="cancel">Cancelar</button>${isNew ? '' : '<button type="button" class="btn danger" data-fx="del">Borrar</button>'}<button type="button" class="btn primary" data-fx="save">Guardar</button></div></form>`);
    d.onchange = null;
    d.onclick = (e) => {
      const a = e.target.closest('[data-fx]')?.dataset.fx; if (!a) return;
      if (a === 'cancel') return d.close();
      if (a === 'del') { foods = foods.filter((x) => x.id !== w.id); d.close(); return saveFoods(); }
      if (a === 'save') {
        const f2 = new FormData($('#ff', d));
        const c = cleanFood({ id: w.id, name: f2.get('name'), icon: f2.get('icon'), kind: f2.get('kind'), unit: f2.get('unit'), carbs: f2.get('carbs'), na: f2.get('na'), caf: f2.get('caf'), ml: f2.get('ml'), salty: f2.get('salty') === 'on', on: f2.get('on') === 'on' });
        if (!c) return toast('Pon un nombre');
        foods = isNew ? [...foods, c] : foods.map((x) => (x.id === c.id ? c : x));
        d.close(); saveFoods();
      }
    };
  }

  function wpDialog(w, at) {
    const isNew = !w, x = w ? { ...w } : { id: uid('w'), type: 'refill', name: '', d: at };
    const d = dlg(`<form id="wf" onsubmit="return false"><h2>${isNew ? 'Nuevo punto' : 'Editar punto'}</h2>
      <label>Tipo<select name="type">${Object.entries(WAYPOINT_TYPES).map(([k, v]) => `<option value="${k}"${k === x.type ? ' selected' : ''}>${v.icon} ${v.label}</option>`).join('')}</select></label>
      <div class="two"><label>Nombre<input name="name" value="${esc(x.name)}" maxlength="40" placeholder="Ej. Av. de Benasque"></label><label>Kilómetro<input name="km" type="number" step="0.1" min="0" max="${(total() / 1000).toFixed(1)}" value="${(x.d / 1000).toFixed(1)}"></label></div>
      <p class="note">En un avituallamiento (🚰) el plan automático coloca una toma de comida que se pueda comer parado.</p>
      <div class="row"><button type="button" class="btn" data-fx="cancel">Cancelar</button>${isNew ? '' : '<button type="button" class="btn danger" data-fx="del">Borrar</button>'}<button type="button" class="btn primary" data-fx="save">Guardar</button></div></form>`);
    d.onchange = null;
    d.onclick = (e) => {
      const a = e.target.closest('[data-fx]')?.dataset.fx; if (!a) return;
      if (a === 'cancel') return d.close();
      if (a === 'del') { d.close(); return editWaypoints((l) => { const i = l.findIndex((q) => q.id === x.id); if (i >= 0) l.splice(i, 1); }); }
      if (a === 'save') {
        const f2 = new FormData($('#wf', d)), km = parseFloat(String(f2.get('km')).replace(',', '.'));
        const out = { id: x.id, type: f2.get('type') in WAYPOINT_TYPES ? f2.get('type') : 'refill', name: String(f2.get('name') || '').trim().slice(0, 40), d: clamp((Number.isFinite(km) ? km : x.d / 1000) * 1000, 0, total()) };
        d.close(); editWaypoints((l) => { const i = l.findIndex((q) => q.id === out.id); if (i >= 0) l[i] = out; else l.push(out); });
      }
    };
  }

  function prefsDialog() {
    const d = dlg(`<form id="pf2" onsubmit="return false"><h2>Ajustes del avituallamiento</h2>
      <label>Hidratos por hora (g/h)<input name="gph" type="number" min="20" max="140" step="1" placeholder="Según el objetivo (${targets.gph})" value="${prefs.gph || ''}"></label>
      <label class="chk"><input name="caffeine" type="checkbox"${prefs.caffeine ? ' checked' : ''}> Usar cafeína en la segunda mitad</label>
      <label>Tope de cafeína (mg)<input name="cafMax" type="number" min="0" max="${Math.round(ctx.weight * 6)}" placeholder="3 mg por kg (${targets.cafMax} mg)" value="${prefs.cafMax ?? ''}"></label>
      <label class="chk"><input name="salt" type="checkbox"${prefs.salt ? ' checked' : ''}> Añadir pastillas de sales si falta sodio</label>
      <p class="note">Los hidratos por hora dependen de lo que tu estómago tolere: por encima de ~90 g/h el intestino tiene que estar entrenado; sube poco a poco en los entrenos, no el día de la prueba.</p>
      <div class="row"><button type="button" class="btn" data-fx="cancel">Cancelar</button><button type="button" class="btn primary" data-fx="save">Guardar</button></div></form>`);
    d.onchange = null;
    d.onclick = (e) => {
      const a = e.target.closest('[data-fx]')?.dataset.fx; if (!a) return;
      if (a === 'cancel') return d.close();
      if (a === 'save') {
        const f = new FormData($('#pf2', d)), num2 = (k) => { const s = String(f.get(k) ?? '').trim(); return s === '' ? null : Number(s.replace(',', '.')); };
        const gph = num2('gph'), caf = num2('cafMax'), capMg = Math.round(ctx.weight * 6);
        if (gph !== null && !(gph >= 20 && gph <= 140)) return toast('Los hidratos por hora deben estar entre 20 y 140');
        if (caf !== null && !(caf >= 0 && caf <= capMg)) return toast(`El tope de cafeína debe estar entre 0 y ${capMg} mg (6 mg por kg)`);
        prefs = { ...prefs, gph, cafMax: caf, caffeine: f.get('caffeine') === 'on', salt: f.get('salt') === 'on' };
        store.set('fprefs', prefs); d.close(); compute(); rerender();
      }
    };
  }

  function menuDialog() {
    const items = [['prefs', 'Ajustes del avituallamiento'], ['regen', 'Rehacer el plan automático'], ['copy', 'Copiar el plan de avituallamiento']];
    if (rd.custom) items.splice(1, 0, ['auto', 'Volver al plan automático']);
    const d = dlg(`<div class="menu">${items.map(([a, t]) => `<button data-fx="${a}">${t}</button>`).join('')}</div>`);
    d.onchange = null;
    d.onclick = async (e) => {
      const a = e.target.closest('[data-fx]')?.dataset.fx; if (!a) return;
      d.close();
      if (a === 'prefs') prefsDialog();
      else if (a === 'auto' || a === 'regen') toAuto();
      else if (a === 'copy') { try { await navigator.clipboard.writeText(asText()); toast('Plan copiado'); } catch { toast('No se pudo copiar'); } }
    };
  }

  // ---------- Eventos de la pantalla ----------
  function onClick(ev) {
    const t = ev.target.closest('[data-fuel],[data-ev],[data-wp],[data-ftab],[data-food],[data-fon]');
    if (!t) return false;
    const d = t.dataset;
    if (d.ev) openEv(d.ev);
    else if (d.wp) { const w = rd.waypoints.find((x) => x.id === d.wp); if (w) wpDialog(w); }
    else if (d.ftab) { tab = d.ftab; rerender(); }
    else if (d.food) foodDialog(foods.find((f) => f.id === d.food));
    else if (d.fon) { foods = foods.map((f) => (f.id === d.fon ? { ...f, on: !f.on } : f)); saveFoods(); }
    else switch (d.fuel) {
      case 'open': env.open(); break;
      case 'menu': menuDialog(); break;
      case 'addhere': case 'newtake': addHere(false); break;
      case 'addpick': addHere(true); break;
      case 'addwp': if (cursor != null) wpDialog(null, cursor); break;
      case 'auto': toAuto(); break;
      case 'newfood': foodDialog(null); break;
      case 'newwp': wpDialog(null, cursor ?? total() / 2); break;
      case 'resetfoods': foods = DEFAULT_FOODS.map((f) => ({ ...f })); saveFoods(); toast('Catálogo restaurado'); break;
      default: return false;
    }
    return true;
  }
  const asText = () => fuelAsText(ctx.plan, events, foods, rd.waypoints);

  return { compute, view, bind, onClick, summaryHtml, badge, asText, gph: () => sum?.gph ?? 0 };
}
