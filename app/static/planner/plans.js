/* Tela Planos: Quadro, Cronograma por semana e Checklist. */
import { MONTHS, daysBetween, iso, plural, shortDate, shortPeriod, toNumber, fromNumber } from "./calendar.js";
import { $, $$, PLAN_STATUS, carryButton, check, doneCount, esc } from "./dom.js";
import { findItem, findSubitem, moveItem, moveSubitem, options, setStatus } from "./dialogs.js";
import { cardHours, hoursHTML } from "./hours.js";
import { itemState, lateText, remainingText, spanColors, subState, weekColors, weekGrid } from "./weeks.js";

const VIEWS = ["Quadro", "Cronograma", "Checklist", "Horas"];
const rowsOf = (plans) => plans.flatMap((plan) => plan.items.map((item) => ({ plan, item })));

// ------------------------------------------------------------ quadro
/** Colunas do prazo; recebem os dias que faltam, ou null sem prazo. */
const TERMS = [["Atrasado", (d) => d !== null && d < 0], ["Próximos 7 dias", (d) => d !== null && d >= 0 && d <= 7], ["Até 30 dias", (d) => d > 7 && d <= 30], ["Depois", (d) => d > 30], ["Sem prazo", (d) => d === null]];
function board(state, rows) {
  const { data, year } = state, only = state.status, count = (status) => rows.filter((r) => r.item.status === status).length;
  const due = (item, left) => (left === null ? "Sem prazo" : left < 0 ? `<em class="lt">${lateText(data.today, item.end)} atrasado</em>` : left <= 7 ? `<em>${left ? `em ${plural(left, "dia", "dias")}` : "Hoje"}</em>` : shortDate(item.end, year));
  const card = ({ plan, item, left }) => {
    const n = item.subitems.length, ok = item.subitems.filter((s) => s.done).length, hours = cardHours(data, item.id);
    return `<article class="kk k-${item.status}"><p><span class="kt0"><i style="background:${plan.color}"></i>${esc(plan.name)}</span><span>${due(item, left)}</span></p><button data-a="item" data-v="${item.id}"><b>${esc(item.title)}</b></button>${item.note ? `<small class="nt">${esc(item.note)}</small>` : ""}${
      n ? `<u class="kr" aria-hidden="true"><i style="width:${ok / n * 100}%"></i></u>` : ""}${n || hours ? `<p><span>${n ? `${ok} de ${n}` : ""}</span>${hours}</p>` : ""}<label><i class="s-${item.status}"></i><select data-a="status" data-v="${item.id}" aria-label="Situação de ${esc(item.title)}">${options(Object.entries(PLAN_STATUS), item.status)}</select></label></article>`;
  };
  const open = rows.filter(({ item }) => item.status !== "done" && (!only || item.status === only)).map((r) => ({ ...r, left: r.item.end ? daysBetween(data.today, r.item.end) : null })).sort((a, b) => a.left - b.left);
  const done = only && only !== "done" ? [] : rows.filter(({ item }) => item.status === "done").sort((a, b) => (b.item.end || "0").localeCompare(a.item.end || "0")), shown = state.done || only === "done";
  const summary = `<div class="ks"><div aria-hidden="true">${Object.keys(PLAN_STATUS).filter(count).map((s) => `<i class="s-${s} ${only && only !== s ? "of" : ""}" style="--n:${count(s)}"></i>`).join("")}</div><nav aria-label="Situação">${Object.entries(PLAN_STATUS).map(([s, name]) => `<button data-a="status-filter" data-v="${s}" aria-pressed="${s === only}"><i class="s-${s}"></i><span>${name}</span> <b>${count(s)}</b></button>`).join("")}</nav><button class="kn" data-a="new-item" data-v="${only || "todo"}">+ Item</button></div>`;
  const columns = open.length ? `<div class="kg">${TERMS.map(([name, match], n) => {
    const list = open.filter((r) => match(r.left));
    return `<section class="kc ${list.length ? "" : "nil"}"><header><h3 class="${n ? "" : "lt"}">${name}</h3><span>${list.length}</span></header>${list.map(card).join("")}</section>`;
  }).join("")}</div>` : only === "done" && done.length ? "" : `<p class="kb-none">${only ? "Nenhum plano nesta situação." : "Nenhum plano em aberto."}</p>`;
  return `<div class="kb">${summary}${columns}${done.length ? `<section class="kb-done"><button data-a="show-done" aria-expanded="${shown}" ${only === "done" ? "disabled" : ""}><i class="s-done"></i><b>Concluído</b> ${done.length}<em>${only === "done" ? "" : shown ? "Recolher" : "Mostrar"}</em></button>${
    shown ? done.map(({ plan, item }) => `<button class="ku" data-a="item" data-v="${item.id}"><i style="background:${plan.color}" title="${esc(plan.name)}"></i><b>${esc(item.title)}</b>${cardHours(data, item.id) || "<small></small>"}<span>${item.end ? shortDate(item.end, year) : ""}</span></button>`).join("") : ""}</section>` : ""}</div>`;
}

// ------------------------------------------------------------ checklist
/** Entram os subitens e os itens que não têm subitens. */
export function checklistRows(rows, today) {
  return rows.flatMap(({ plan, item }) => (item.subitems.length
    ? item.subitems.map((sub) => ({ plan, item, sub, title: sub.title, group: item.title, state: subState(item, sub, today), start: sub.start || item.start, end: sub.end || item.end }))
    : [{ plan, item, title: item.title, group: plan.name, state: itemState(item, today), start: item.start, end: item.end }]));
}
function checklist(state, rows) {
  const { data: { today }, year } = state, all = checklistRows(rows, today);
  const deadline = ({ state: s, start, end }) => {
    if (!end) return s === "done" ? "" : "Sem prazo";
    if (s === "late") return `<em>${lateText(today, end)}</em>${shortDate(end, year)}`;
    if (s === "done") return shortDate(end, year);
    if (start > today) return `Começa ${shortDate(start, year)}`;
    const left = daysBetween(today, end);
    return `<em>${left ? `em ${plural(left, "dia", "dias")}` : "Hoje"}</em>${shortDate(end, year)}`;
  };
  return `<div class="ck">${[["late", "Atrasado", "Nada atrasado."], ["open", "Em aberto", "Nada em aberto."], ["done", "Concluído", "Nada concluído ainda."]].map(([key, name, empty]) => {
    // o mais urgente primeiro; no concluído, o mais recente; sem prazo, por último
    const last = key === "done" ? "0" : "9", sign = key === "done" ? -1 : 1;
    const list = all.filter((r) => r.state === key).sort((a, b) => sign * (a.end || last).localeCompare(b.end || last));
    return `<section class="k-${key}"><header><i></i><h3>${name}</h3><span>${list.length}</span></header>${list.map((r) => `<div class="ckr">${check(r.sub ? "check-sub" : "check-item", (r.sub || r.item).id, key === "done", r.title)}<button data-a="${r.sub ? "sub" : "item"}" data-v="${(r.sub || r.item).id}"><b>${esc(r.title)}</b><span><i style="background:${r.plan.color}"></i>${esc(r.group)}</span></button><small>${deadline(r)}</small></div>`).join("") || `<p>${empty}</p>`}</section>`;
  }).join("")}</div>`;
}

// ------------------------------------------------------------ cronograma
function schedule(state, rows) {
  const { data: { today, settings }, year } = state, grid = weekGrid(year, settings.week_start), now = grid.of(today);
  const inYear = now >= 0 && today.slice(0, 4) === String(year), last = `${year}-12-31`;
  const dated = rows.filter(({ item }) => item.start && item.start <= last && item.end >= `${year}-01-01`)
    .sort((a, b) => (a.item.status === "done") - (b.item.status === "done") || a.item.start.localeCompare(b.item.start));
  const free = rows.filter(({ item }) => !item.start);
  const track = (colors, start, end, attrs) => {
    const from = Math.max(0, grid.of(start)), to = Math.min(grid.count - 1, grid.of(end));
    return `<div class="w-tk">${colors.map((c, w) => `<i class="${c ? `w-${c}` : ""}${inYear && w === now ? " w-h" : ""}"></i>`).join("")}<button class="w-b" ${attrs} style="--x:${from};--z:${to - from + 1}"><u></u><u></u></button></div>`;
  };
  const subRow = (item, s) => {
    const kind = subState(item, s, today);
    return `<div class="w-sr k-${kind}"><div class="w-l">${check("check-sub", s.id, s.done, s.title)}<button data-a="sub" data-v="${s.id}" title="${esc(s.title)}">${esc(s.title)}</button><small>${s.end ? shortDate(s.end, year) : "Sem prazo"}</small></div>${
      s.start ? track(spanColors(s.start, s.end, kind, grid, today), s.start, s.end, `data-s="${s.id}" data-a="sub" data-v="${s.id}" title="${esc(s.title)}: ${shortPeriod(s, year)}, ${remainingText(kind, s.start, s.end, today, year).toLowerCase()}" aria-label="Editar ${esc(s.title)}: ${shortPeriod(s, year)}"`) : ""}</div>`;
  };
  const row = ({ plan, item }) => {
    const { subitems } = item, finished = subitems.filter((s) => s.done).length, late = subitems.filter((s) => subState(item, s, today) === "late").length;
    const kind = itemState(item, today), open = state.open.has(item.id), left = remainingText(kind, item.start, item.end, today, year);
    const summary = subitems.length ? `${finished} de ${subitems.length}${late ? `, ${plural(late, "atrasado", "atrasados")}` : kind === "late" ? `, ${left}` : ""}`
      : kind === "done" || item.status === "doing" ? left : `${PLAN_STATUS[item.status]}, ${left.toLowerCase()}`;
    const about = `${esc(item.title)}: ${shortPeriod(item, year)}, ${PLAN_STATUS[item.status]}`;
    return `<section class="w-r ${open ? "op" : ""}"><div class="w-l"><button class="w-n" data-a="expand" data-v="${item.id}" aria-expanded="${open}" title="${open ? "Recolher" : "Abrir"} subitens"><svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M3 1.5 7 5 3 8.5"/></svg><span><b>${esc(item.title)}</b><small class="${late || kind === "late" ? "at" : ""}"><i style="background:${plan.color}" title="${esc(plan.name)}"></i>${summary}</small></span></button></div>${
      track(weekColors(item, grid, today), item.start, item.end, `data-i="${item.id}" data-a="item" data-v="${item.id}" title="${about}" aria-label="Editar ${about}"`)}${
      open ? `<div class="w-s">${[...subitems].sort((a, b) => (a.start || "9").localeCompare(b.start || "9")).map((s) => subRow(item, s)).join("")}<p class="w-f"><button data-a="new-sub" data-v="${item.id}">+ Subitem</button><button data-a="item" data-v="${item.id}">Editar plano</button>${subitems.length && finished === subitems.length && item.status !== "done" ? `<button class="go" data-a="check-item" data-v="${item.id}">Marcar plano como concluído</button>` : ""}</p></div>` : ""}</section>`;
  };
  const legend = [["done", "Concluído"], ["late", "Atrasado"], ["doing", "Em andamento"], ["next", "Ainda vem"], ...(inYear ? [["doing w-h", "Esta semana"]] : [])];
  return `<div class="w-c" style="--W:${grid.count}"><div class="w-m"><span></span><div>${MONTHS.map((m, i) => `<span class="${inYear && +today.slice(5, 7) === i + 1 ? "on" : ""}" style="--x:${grid.of(iso(year, i + 1, 1))}">${m.slice(0, 3)}</span>`).join("")}</div></div>${dated.map(row).join("") || '<p class="w-0">Nenhum item com prazo neste ano.</p>'}
    <section class="p-cs"><header><h3>Sem prazo</h3><small>${free.length ? "Arraste para uma semana" : ""}</small></header><div>${free.map(({ plan, item }) => `<button class="p-gc" data-i="${item.id}" data-a="item" data-v="${item.id}" style="--c:${plan.color}"><i title="${esc(plan.name)}"></i>${esc(item.title)}</button>`).join("") || "<p>Todos os itens têm prazo.</p>"}<button class="kn" data-a="new-item" data-v="todo">+ Item</button></div></section>
    <p class="w-g">${legend.map(([key, name]) => `<span><i class="w-${key}"></i>${name}</span>`).join("")}</p></div>`;
}

// ------------------------------------------------------------ tela
export function plansHTML(state) {
  const { plans } = state.data, chosen = plans.find((p) => p.id === state.filter);
  if (!chosen) state.filter = 0;
  const shown = chosen ? [chosen] : plans, rows = rowsOf(shown), view = VIEWS[state.view] ? state.view : 0;
  const filter = plans.length ? `<nav class="kf kp" aria-label="Categoria">${[{ id: 0, name: "Todas" }, ...plans].map((p) => `<button data-a="plan-filter" data-v="${p.id}" aria-pressed="${p.id === state.filter}">${p.color ? `<i style="--c:${p.color}"></i>` : ""}<span>${esc(p.name)}</span></button>`).join("")}${chosen ? `<button class="ke" data-a="plan" data-v="${chosen.id}">Editar<span> categoria</span></button>` : ""}</nav>` : "";
  const body = plans.length || VIEWS[view] === "Horas" ? [() => board(state, rows), () => schedule(state, rows), () => checklist(state, rows), () => hoursHTML(state, chosen)][view]() : `<div class="be"><p class="mut">Nenhum plano em ${state.year}.</p>${carryButton(state)}</div>`;
  return `<section class="bx kx"><header class="bh"><h2>Planos</h2><nav class="kt" aria-label="Forma de ver">${VIEWS.map((name, n) => `<button data-a="view" data-v="${n}" aria-pressed="${n === view}">${name}</button>`).join("")}</nav><span>${rows.length ? `${shown.reduce((n, p) => n + doneCount(p), 0)} de ${rows.length} concluídos` : ""}</span>${filter}</header>${body}</section><div class="kz" aria-hidden="true"></div>`;
}

// ------------------------------------------------------------ gestos
/** Quadro: troca a situação. Cronograma: move, puxa a ponta ou dá prazo, de semana em semana. */
export function planGestures(root, { state, commit, fail, redraw }) {
  const ctrl = new AbortController(), on = (name, fn, options) => addEventListener(name, fn, { signal: ctrl.signal, ...options });
  const save = async (action) => { try { await commit(await action()); } catch (e) { redraw(); fail(e); } };
  const active = (e) => state.screen === "planos" && root.contains(e.target);

  // quadro: a situação muda no próprio cartão
  on("change", (e) => {
    const box = active(e) && e.target.closest?.("select[data-a=status]"); if (!box) return;
    const { item } = findItem(state.data, box.dataset.v);
    if (item && item.status !== box.value) save(() => setStatus(state, item, box.value));
  });

  // cronograma
  let drag = null, moved = false;
  const finish = () => { drag?.tip?.remove(); drag = null; document.body.classList.remove("p-gz"); };
  on("pointerdown", (e) => {
    moved = false;
    if (e.pointerType === "touch" || e.button || !active(e)) return;
    const b = e.target.closest(".w-b, .p-gc"); if (!b) return;
    const { item, sub } = b.dataset.s ? findSubitem(state.data, b.dataset.s) : findItem(state.data, b.dataset.i); if (!item) return;
    const mode = b.matches(".p-gc") ? "new" : e.target.tagName !== "U" ? "move" : e.target === b.firstElementChild ? "start" : "end";
    drag = { b, item, sub, mode, grid: weekGrid(state.year, state.data.settings.week_start), track: $(".w-m div", root).getBoundingClientRect(), x: e.clientX, y: e.clientY };
  });
  on("pointermove", (e) => {
    if (!drag) return;
    const { b, item, sub, mode, grid, track } = drag, dx = e.clientX - drag.x;
    if (!moved && Math.hypot(dx, e.clientY - drag.y) < 5) return;
    e.preventDefault();
    if (!moved) {
      moved = true;
      drag.tip = Object.assign(document.createElement("div"), { className: "p-gg" });
      document.body.append(drag.tip); document.body.classList.add("p-gz"); b.classList.add("mv");
    }
    const target = sub || item;
    let start = null, end = null, limited = false;
    if (mode === "new") {
      const w = Math.floor((e.clientX - track.left) / track.width * grid.count), top = $(".w-c", root).getBoundingClientRect().top;
      if (w >= 0 && w < grid.count && e.clientY > top && e.clientY < $(".p-cs", root).getBoundingClientRect().top) { start = Math.max(grid.start, grid.base + w * 7); end = start + 29; }
    } else {
      const days = Math.round(dx / track.width * grid.count) * 7, s0 = toNumber(target.start), e0 = toNumber(target.end);
      start = mode === "end" ? s0 : s0 + days; end = mode === "start" ? e0 : e0 + days;
      if (mode === "start") start = Math.min(start, end);
      if (mode === "end") end = Math.max(start, end);
      const asked = [start, end];
      if (sub) {
        const low = toNumber(item.start), high = toNumber(item.end), length = end - start;
        if (mode === "move") { start = Math.max(low, Math.min(start, high - length)); end = start + length; } else { start = Math.max(low, start); end = Math.min(high, end); }
      } else if (mode !== "move") {
        const dated = item.subitems.filter((s) => s.start);
        if (dated.length && mode === "start") start = Math.min(start, ...dated.map((s) => toNumber(s.start)));
        if (dated.length && mode === "end") end = Math.max(end, ...dated.map((s) => toNumber(s.end)));
      }
      limited = start !== asked[0] || end !== asked[1];
      const clamp = (w) => Math.min(grid.count - 1, Math.max(0, w)), from = clamp(grid.index(start)), to = Math.max(from, clamp(grid.index(end)));
      b.style.setProperty("--x", from); b.style.setProperty("--z", to - from + 1);
    }
    Object.assign(drag, { start: start && fromNumber(start), end: end && fromNumber(end) });
    drag.tip.textContent = target.title + (start ? `, ${shortPeriod(drag, state.year)}` : "") + (limited ? (sub ? ". Limite do plano" : ". Limite dos subitens") : "");
    drag.tip.style.cssText = `left:${Math.min(e.clientX + 14, innerWidth - drag.tip.offsetWidth - 12)}px;top:${e.clientY + 16}px`;
  });
  on("pointerup", () => {
    const g = drag; if (!g) return;
    finish(); if (!moved) return;
    setTimeout(() => (moved = false));
    const target = g.sub || g.item;
    if (!g.start || (g.start === target.start && g.end === target.end)) return redraw();
    save(() => (g.sub ? moveSubitem(g.sub, g.start, g.end) : moveItem(g.item, g.start, g.end, g.mode === "move")));
  });
  on("pointercancel", () => { if (drag) { finish(); moved = false; redraw(); } });
  // o clique que o navegador manda depois de arrastar não abre a edição
  on("click", (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); } }, { capture: true });
  return { stop: () => { finish(); ctrl.abort(); } };
}
