/* Janelas de edição do Planner. `ctx` = { state, commit, fail }: ver planner.js. */
import { MONTHS, WEEKDAYS, addDays, eventsOn, period, shortDate, shortPeriod, weekday } from "./calendar.js";
import { $, EVENT_STATUS, PLAN_COLORS, PLAN_STATUS, allPlans, esc, typeOf } from "./dom.js";
import { ApiError, request } from "./api.js";

// ------------------------------------------------------------ base
const dialog = () => {
  const old = $("#dl"); if (old) return old;
  const d = Object.assign(document.createElement("dialog"), { id: "dl", innerHTML: '<form id="f" novalidate></form>' });
  document.body.append(d);
  return d;
};
export const closeDialog = () => { if (dialog().open) dialog().close(); };
export const field = (id, label, value, max = 120) => `<label>${label}<input id="${id}" maxlength="${max}" autocomplete="off" value="${esc(value)}"></label>`;
export const options = (list, value) => list.map(([v, text]) => `<option value="${v}" ${v === value ? "selected" : ""}>${esc(text)}</option>`).join("");
const dateField = (id, label, value, attrs = "") => `<label>${label}<input id="${id}" type="date" value="${value || ""}" ${attrs}></label>`;
export const showError = (text) => { $("#er").textContent = text; };
class Invalid extends Error {}
const stop = (text) => { throw new Invalid(text); };
const text = (id, message) => $(id).value.trim() || stop(message);
/** Uma data só vale para as duas pontas; as duas vazias, só quando o prazo é opcional. */
const range = (message) => {
  // o navegador devolve "" quando a data foi digitada pela metade ou não existe
  if ([$("#fs"), $("#fe")].some((i) => i.validity.badInput)) stop("Essa data não existe.");
  const start = $("#fs").value || $("#fe").value, end = $("#fe").value || start;
  if (end < start) stop(message);
  return { start: start || null, end: end || null };
};

/** Abre a janela. `save` e `remove` gravam e devolvem { message, undo }; o erro fica escrito na janela. */
export function show(ctx, title, body, { save, remove } = {}) {
  const d = dialog(), form = $("#f");
  form.innerHTML = `<h2 id="dt">${title}</h2>${body}<p class="err" id="er" role="alert"></p><div class="row" style="margin-top:14px">${remove ? '<button type="button" class="btn" data-a="del">Excluir</button>' : ""}<span class="grow"></span><button type="button" class="btn" data-a="close">${save ? "Cancelar" : "Fechar"}</button>${save ? '<button class="btn go">Salvar</button>' : ""}</div>`;
  d.setAttribute("aria-labelledby", "dt");
  let expired = false;
  const run = async (action) => {
    if (form.dataset.busy) return;
    const buttons = [...form.querySelectorAll(".row .btn")];
    form.dataset.busy = "1"; buttons.forEach((b) => (b.disabled = true)); showError("");
    try {
      const result = await action();
      if (!result) return;
      d.close(); await ctx.commit(result);
    } catch (e) {
      if (!(e instanceof Invalid || e instanceof ApiError)) throw e;
      expired ||= e.status === 401;
      if ($("#er")) showError(e.message);
    } finally { delete form.dataset.busy; buttons.forEach((b) => (b.disabled = false)); }
  };
  form.onsubmit = (e) => { e.preventDefault(); if (save) run(save); };
  form.onclick = (e) => { if (e.target.closest("[data-a=del]")) run(remove); else if (e.target.closest("[data-a=close]")) d.close(); };
  d.onclose = () => { if (expired) ctx.fail(new ApiError(401, "")); };
  if (!d.open) d.showModal();
  $("#f input:not([type=file]):not([type=radio])")?.focus();
}

/** Grava e prepara o "Desfazer": criar desfaz excluindo; alterar, com os dados de antes; excluir, criando de novo. */
const create = async (path, body, message) => {
  const made = await request("POST", path, body), base = `/${path.split("/").pop() === "items" ? "plan-items" : path.split("/").pop() === "subitems" ? "plan-subitems" : path.slice(1)}`;
  return { message, undo: () => request("DELETE", `${base}/${made.id}`) };
};
export const change = async (path, body, before, message) => {
  await request("PUT", path, body);
  return { message, undo: () => request("PUT", path, before) };
};
const erase = async (path, parent, before, message) => {
  await request("DELETE", path);
  return { message, undo: () => request("POST", parent, before) };
};
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

// ------------------------------------------------------------ datas
const EVENT = ["title", "note", "type_id", "start", "end", "status"];
export function openEvent(ctx, { event, start, end = start }) {
  const { data, hidden } = ctx.state, named = (name) => data.types.find((t) => t.name === name && !t.kind);
  const e = event || { title: "", note: "", start, end, status: "tbd", type_id: ((start !== end && named("Férias")) || named("Passeio") || data.types.find((t) => !t.kind) || data.types[0])?.id ?? null };
  const types = data.types.map((t) => [t.id, t.name]);
  if (e.type_id === null) types.push(["", "Sem tipo"]);
  const read = () => {
    const title = text("#ft", "Dê um título."), dates = range("A data final não pode ser antes da inicial.");
    if (!dates.start) stop("Escolha a data.");
    const type_id = +$("#fk").value || null;
    return { title, note: $("#fn").value.trim(), ...dates, type_id, status: $("#fz").value };
  };
  // uma data gravada num tipo escondido pela legenda não apareceria
  const done = (result, body) => { if (hidden.has(body.type_id)) ctx.state.unhide(body.type_id); return result; };
  show(ctx, event ? "Editar data" : "Incluir data", `${field("ft", "Título", e.title)}${field("fn", "Detalhe", e.note, 300)}<div class="two2">${dateField("fs", "De", e.start)}${dateField("fe", "Até", e.end)}<label>Tipo<select id="fk">${options(types, e.type_id ?? "")}</select></label><label>Situação<select id="fz">${options(Object.entries(EVENT_STATUS).map(([k, v]) => [k, v[0]]), e.status)}</select></label></div>`, {
    save: async () => { const body = read(); return done(event ? await change(`/events/${e.id}`, body, pick(e, EVENT), "Data alterada.") : await create("/events", body, "Data incluída."), body); },
    remove: event && (() => erase(`/events/${e.id}`, "/events", pick(e, EVENT), "Data excluída.")),
  });
}

export function openDay(ctx, date) {
  const { state } = ctx, events = eventsOn(state.events, date), holiday = state.holidays.find((h) => h.date === date);
  if (!events.length && !holiday) return openEvent(ctx, { start: date });
  const row = (e) => `<button type="button" class="nx" style="--c:${typeOf(state.data, e.type_id).color}" data-a="event" data-v="${e.id}"><i class="dot"></i><span><b>${esc(e.title)}</b><small>${esc([period(e), e.note].filter(Boolean).join(", "))}</small></span></button>`;
  show(ctx, `${+date.slice(8)} de ${MONTHS[+date.slice(5, 7) - 1]}`, `<p class="mut">${WEEKDAYS[weekday(date)]}${holiday ? `, ${esc(holiday.name)}` : ""}</p>${events.map(row).join("")}<button type="button" class="lk" data-a="new" data-v="${date}">+ Incluir neste dia</button>`);
}

// ------------------------------------------------------------ períodos de trabalho e tipos
export function openWorkPeriod(ctx, period) {
  const { year } = ctx.state, p = period || { name: "Trabalho", start: `${year}-01-01`, end: `${year}-12-31` };
  const read = () => {
    const name = text("#ft", "Preencha o nome.");
    if (!$("#fs").value || !$("#fe").value) stop("Confira as datas do período.");
    return { name, ...range("Confira as datas do período.") };
  };
  show(ctx, period ? "Editar período de trabalho" : "Novo período de trabalho", `${field("ft", "Nome", p.name, 60)}<div class="two2">${dateField("fs", "De", p.start)}${dateField("fe", "Até", p.end)}</div><p class="mut" style="margin-top:10px">Os dias do período ganham um traço preto no calendário. Os dias úteis descontam fins de semana e feriados.</p>`, {
    save: () => (period ? change(`/work-periods/${p.id}`, read(), pick(p, ["name", "start", "end"]), "Período alterado.") : create("/work-periods", read(), "Período incluído.")),
    remove: period && (() => erase(`/work-periods/${p.id}`, "/work-periods", pick(p, ["name", "start", "end"]), "Período excluído.")),
  });
}

export function openType(ctx, type) {
  const read = () => ({ name: text("#ft", "Preencha o nome."), color: $("#fc").value });
  const before = type && pick(type, ["name", "color"]);
  show(ctx, type ? "Editar tipo" : "Novo tipo", `${field("ft", "Nome", type?.name || "", 60)}<label>Cor<input type="color" id="fc" value="${type?.color || "#6a63a0"}"></label>${type && !type.kind ? '<p class="mut" style="margin-top:10px">Ao excluir, as datas deste tipo continuam, em cinza.</p>' : ""}`, {
    save: () => (type ? change(`/types/${type.id}`, read(), before, "Tipo alterado.") : create("/types", read(), "Tipo criado.")),
    remove: type && !type.kind && (async () => {
      const { event_ids } = await request("DELETE", `/types/${type.id}`);
      return { message: "Tipo excluído.", undo: () => request("POST", "/types", { ...before, event_ids }) };
    }),
  });
}

// ------------------------------------------------------------ planos
const colorField = (value) => `<fieldset class="cf"><legend>Marcador</legend>${PLAN_COLORS.map(([c, name]) => `<label title="${name}"><input type="radio" name="co" value="${c}" aria-label="${name}" ${c === value ? "checked" : ""}><i style="--c:${c}"></i></label>`).join("")}</fieldset>`;
const SUB = ["title", "start", "end", "done"];
const itemFields = (i) => pick(i, ["title", "note", "status", "start", "end"]);
export const findItem = (data, id) => { for (const plan of allPlans(data)) for (const item of plan.items) if (item.id === +id) return { plan, item, partial: !data.plans.includes(plan) }; return {}; };
export const findSubitem = (data, id) => { for (const plan of allPlans(data)) for (const item of plan.items) for (const sub of item.subitems) if (sub.id === +id) return { plan, item, sub }; return {}; };

export function openPlan(ctx, plan) {
  const { data, year } = ctx.state, used = data.plans.map((p) => p.color);
  const free = PLAN_COLORS.map((c) => c[0]).find((c) => !used.includes(c)) || PLAN_COLORS[used.length % PLAN_COLORS.length][0];
  const read = () => ({ name: text("#ft", "Preencha o nome."), color: $(".cf input:checked").value });
  let confirmed = !plan?.items.length;
  show(ctx, plan ? "Editar categoria" : "Nova categoria", field("ft", "Nome", plan?.name || "", 60) + colorField(plan?.color || free), {
    save: () => (plan ? change(`/plans/${plan.id}`, read(), pick(plan, ["name", "color"]), "Categoria alterada.") : create("/plans", { ...read(), year }, "Categoria criada.")),
    remove: plan && (async () => {
      const n = plan.items.length;
      if (!confirmed) {
        confirmed = true;
        showError(`Excluir também remove ${n === 1 ? "o item dela" : `os ${n} itens dela`}. Clique de novo para confirmar.`);
        $("#f [data-a=del]").textContent = "Excluir tudo";
        return null;
      }
      const items = plan.items.map((i) => ({ ...itemFields(i), subitems: i.subitems.map((s) => pick(s, SUB)) }));
      return erase(`/plans/${plan.id}`, "/plans", { year, name: plan.name, color: plan.color, position: data.plans.indexOf(plan), items }, "Categoria excluída.");
    }),
  });
}

export function openItem(ctx, { plan, item, partial, status }) {
  const { state } = ctx, plans = partial ? [plan] : state.data.plans, at = item ? plan.items.indexOf(item) : 0;
  const position = item && !partial && plan.items.length > 1 ? `<label>Posição<select id="fp">${options(plan.items.map((_, n) => [n, String(n + 1)]), at)}</select></label>` : "";
  show(ctx, item ? "Editar item" : "Novo item", `${field("ft", "Item", item?.title || "")}${field("fn", "Detalhe", item?.note || "", 300)}<div class="two2"><label>Categoria<select id="fc">${options(plans.map((p) => [p.id, p.name]), plan.id)}</select></label><label>Situação<select id="fz">${options(Object.entries(PLAN_STATUS), item?.status || status || "todo")}</select></label>${dateField("fs", "Início", item?.start)}${dateField("fe", "Fim", item?.end)}</div>${position}`, {
    save: async () => {
      const body = { title: text("#ft", "Preencha o nome."), note: $("#fn").value.trim(), status: $("#fz").value, ...range("O fim precisa ser depois do início.") }, target = +$("#fc").value;
      if (state.filter && state.filter !== target) state.filter = 0;
      if (!item) return create(`/plans/${target}/items`, body, "Item incluído.");
      const moved = target !== plan.id;
      return change(`/plan-items/${item.id}`, { ...body, plan_id: target, ...(!moved && $("#fp") ? { position: +$("#fp").value } : {}) }, { ...itemFields(item), plan_id: plan.id, ...(partial ? {} : { position: at }) }, "Item alterado.");
    },
    remove: item && (() => erase(`/plan-items/${item.id}`, `/plans/${plan.id}/items`, { ...itemFields(item), ...(partial ? {} : { position: at }), subitems: item.subitems.map((s) => pick(s, SUB)) }, "Item excluído.")),
  });
}

export function openSubitem(ctx, { item, sub }) {
  const { data: { today }, year } = ctx.state;
  // sugere uma semana a partir de hoje, dentro do prazo do item
  const start = sub ? sub.start : item.start && (item.start > today || item.end < today ? item.start : today), week = start && addDays(start, 6);
  const end = sub ? sub.end : start && (week < item.end ? week : item.end), limits = `min="${item.start || ""}" max="${item.end || ""}"`;
  const read = () => {
    const title = text("#ft", "Preencha o nome."), dates = range("O fim precisa ser depois do início.");
    if (dates.start && !item.start) stop("Defina antes o prazo do plano.");
    if (dates.start && (dates.start < item.start || dates.end > item.end)) stop(`O prazo precisa ficar entre ${shortDate(item.start, year)} e ${shortDate(item.end, year)}, que é o do plano.`);
    return { title, ...dates, done: !!$("#fk")?.checked };
  };
  show(ctx, sub ? "Editar subitem" : "Novo subitem", `${field("ft", "Subitem", sub?.title || "")}<div class="two2">${dateField("fs", "Início", start, limits)}${dateField("fe", "Fim", end, limits)}</div><p class="p-hp">${item.start ? `Dentro do prazo de ${esc(item.title)}: ${shortPeriod(item, year)}` : `${esc(item.title)} ainda não tem prazo.`}</p>${sub ? `<label class="p-cc"><input type="checkbox" id="fk" ${sub.done ? "checked" : ""}> Concluído</label>` : ""}`, {
    save: () => (sub ? change(`/plan-subitems/${sub.id}`, read(), pick(sub, SUB), "Subitem alterado.") : create(`/plan-items/${item.id}/subitems`, read(), "Subitem incluído.")),
    remove: sub && (() => erase(`/plan-subitems/${sub.id}`, `/plan-items/${item.id}/subitems`, { ...pick(sub, SUB), position: item.subitems.indexOf(sub) }, "Subitem excluído.")),
  });
}

/** Marca ou desmarca; reabrir um item devolve a situação que ele tinha. */
export const toggleSubitem = (sub) => change(`/plan-subitems/${sub.id}`, { ...pick(sub, SUB), done: !sub.done }, pick(sub, SUB), sub.done ? "Subitem reaberto." : "Subitem concluído.");
export function setStatus(state, item, status) {
  if (status === "done" && item.status !== "done") state.previous.set(item.id, item.status);
  return change(`/plan-items/${item.id}`, { ...itemFields(item), status }, itemFields(item), status === "done" ? "Plano feito." : item.status === "done" ? "Plano reaberto." : "Situação alterada.");
}
export const toggleItem = (state, item) => setStatus(state, item, item.status === "done" ? state.previous.get(item.id) || "doing" : "done");
export const moveItem = (item, start, end, shift) => change(`/plan-items/${item.id}`, { ...itemFields(item), start, end, shift_subitems: shift }, { ...itemFields(item), shift_subitems: shift }, "Prazo alterado.");
export const moveSubitem = (sub, start, end) => change(`/plan-subitems/${sub.id}`, { ...pick(sub, SUB), start, end }, pick(sub, SUB), "Prazo alterado.");
