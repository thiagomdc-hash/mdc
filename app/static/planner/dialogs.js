/* Janelas de edição do Planner. `ctx` = { state, commit, fail }: ver planner.js. */
import { MONTHS, WEEKDAYS, addDays, eventsOn, inYear, period, plural, shortDate, shortPeriod, weekday } from "./calendar.js";
import { $, EVENT_STATUS, PLAN_COLORS, PLAN_STATUS, allPlans, check, esc, typeOf } from "./dom.js";
import { hm, targetIn } from "./hours.js";
import { remainingText, subState } from "./weeks.js";
import { ApiError, forgetUnanswered, request } from "./api.js";

// ------------------------------------------------------------ base
const dialog = () => {
  const old = $("#dl"); if (old) return old;
  const d = Object.assign(document.createElement("dialog"), { id: "dl", innerHTML: '<form id="f" novalidate></form>' });
  document.body.append(d);
  return d;
};
const mic = globalThis.mic || ((html) => html); // dictate.js; sem ele, só falta o microfone
export const closeDialog = () => { if (dialog().open) dialog().close(); };
export const field = (id, label, value, max = 120) => `<label>${label}${mic(`<input id="${id}" maxlength="${max}" autocomplete="off" aria-label="${label}" value="${esc(value)}">`)}</label>`;
export const options = (list, value) => list.map(([v, text]) => `<option value="${v}" ${v === value ? "selected" : ""}>${esc(text)}</option>`).join("");
export const dateField = (id, label, value, attrs = "") => `<label>${label}<input id="${id}" type="date" value="${value || ""}" ${attrs}></label>`;
export const showError = (text) => { $("#er").textContent = text; };
class Invalid extends Error {}
export const stop = (text) => { throw new Invalid(text); };
export const text = (id, message) => $(id).value.trim() || stop(message);
/** Uma data só vale para as duas pontas; as duas vazias, só quando o prazo é opcional. */
const range = (message) => {
  // o navegador devolve "" quando a data foi digitada pela metade ou não existe
  if ([$("#fs"), $("#fe")].some((i) => i.validity.badInput)) stop("Essa data não existe.");
  const start = $("#fs").value || $("#fe").value, end = $("#fe").value || start;
  if (end < start) stop(message);
  return { start: start || null, end: end || null };
};

/** Abre a janela. `head` troca o título, `left` ocupa o lugar do Excluir, `kind` é a classe da janela e `onclose` recebe se algo foi salvo.
    `save` e `remove` gravam e devolvem { message, undo }; o erro fica escrito na janela. */
export function show(ctx, title, body, { save, remove, head, left = "", kind = "", onclose } = {}) {
  const d = dialog(), form = $("#f");
  forgetUnanswered(); // janela nova, pedido novo: incluir algo igual de propósito tem de gravar
  d.className = kind; form.oninput = form.onchange = form.onkeydown = null;
  form.innerHTML = `${head || `<h2 id="dt">${title}</h2>`}${body}<p class="err" id="er" role="alert"></p><div class="row" style="margin-top:14px">${remove ? '<button type="button" class="btn" data-a="del">Excluir</button>' : left}<span class="grow"></span><button type="button" class="btn" data-a="close">${save ? "Cancelar" : "Fechar"}</button>${save ? '<button class="btn go">Salvar</button>' : ""}</div>`;
  d.setAttribute("aria-labelledby", "dt");
  let expired = false, saved = false;
  const run = async (action) => {
    if (form.dataset.busy) return;
    const buttons = [...form.querySelectorAll(".row .btn")];
    form.dataset.busy = "1"; buttons.forEach((b) => (b.disabled = true)); showError("");
    try {
      const result = await action();
      if (!result) return;
      saved = true; d.close(); await ctx.commit(result);
    } catch (e) {
      if (!(e instanceof Invalid || e instanceof ApiError)) throw e;
      expired ||= e.status === 401;
      if ($("#er")) showError(e.message);
    } finally { delete form.dataset.busy; buttons.forEach((b) => (b.disabled = false)); }
  };
  form.onsubmit = (e) => { e.preventDefault(); if (save) run(save); };
  form.onclick = (e) => { if (e.target.closest("[data-a=del]")) run(remove); else if (e.target.closest("[data-a=close]")) d.close(); };
  d.onclose = () => { onclose?.(saved); if (expired) ctx.fail(new ApiError(401, "")); };
  if (!d.open) d.showModal();
  $("#f input:not([type=file]):not([type=radio]):not(.nf)")?.focus();
}

/** Grava e prepara o "Desfazer": criar desfaz excluindo; alterar, com os dados de antes; excluir, criando de novo. */
export const create = async (path, body, message) => {
  const made = await request("POST", path, body), base = `/${path.split("/").pop() === "items" ? "plan-items" : path.split("/").pop() === "subitems" ? "plan-subitems" : path.slice(1)}`;
  return { message, undo: () => request("DELETE", `${base}/${made.id}`) };
};
export const change = async (path, body, before, message) => {
  await request("PUT", path, body);
  return { message, undo: () => request("PUT", path, before) };
};
export const erase = async (path, parent, before, message) => {
  await request("DELETE", path);
  return { message, undo: () => request("POST", parent, before) };
};
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

// ------------------------------------------------------------ datas
const EVENT = ["title", "note", "type_id", "start", "end", "status", "no_target", "yearly"];
export function openEvent(ctx, { event, start, end = start, title = "" }) {
  const { data, hidden } = ctx.state, named = (name) => data.types.find((t) => t.name === name && !t.kind);
  const e = event || { title, note: "", start, end, status: "tbd", no_target: null, yearly: false, type_id: ((start !== end && named("Férias")) || named("Passeio") || data.types.find((t) => !t.kind) || data.types[0])?.id ?? null };
  const types = data.types.map((t) => [t.id, t.name]);
  if (e.type_id === null) types.push(["", "Sem tipo"]);
  // a data anual aparece com o ano da tela, mas guarda o da primeira vez
  const firstTime = (d) => {
    if (d.start === e.start && d.end === e.end) return e.first;
    const back = +e.start.slice(0, 4) - +e.first.start.slice(0, 4);
    return { start: inYear(d.start, +d.start.slice(0, 4) - back), end: inYear(d.end, +d.end.slice(0, 4) - back) };
  };
  const before = { ...pick(e, EVENT), ...e.first };
  const read = () => {
    const title = text("#ft", "Dê um título."), dates = range("A data final não pode ser antes da inicial.");
    if (!dates.start) stop("Escolha a data.");
    const type_id = +$("#fk").value || null, yearly = $("#fy").checked;
    return { title, note: $("#fn").value.trim(), ...(yearly && e.first ? firstTime(dates) : dates), type_id, status: $("#fz").value, no_target: $("#fo").checked, yearly };
  };
  // uma data gravada num tipo escondido pela legenda não apareceria
  const done = (result, body) => { if (hidden.has(body.type_id)) ctx.state.unhide(body.type_id); return result; };
  show(ctx, event ? "Editar data" : "Incluir data", `${field("ft", "Título", e.title)}${field("fn", "Detalhe", e.note, 300)}<div class="two2">${dateField("fs", "De", e.start)}${dateField("fe", "Até", e.end)}<label>Tipo<select id="fk">${options(types, e.type_id ?? "")}</select></label><label>Situação<select id="fz">${options(Object.entries(EVENT_STATUS).map(([k, v]) => [k, v[0]]), e.status)}</select></label></div><label class="p-cc fo"><input type="checkbox" id="fy"><span>Repete todo ano<small id="fy-n"></small></span></label><label class="p-cc fo"><input type="checkbox" id="fo"><span>Sem meta no Ponto nestes dias<small id="fo-n"></small></span></label>`, {
    save: async () => { const body = read(); return done(event ? await change(`/events/${e.id}`, body, before, "Data alterada.") : await create("/events", body, "Data incluída."), body); },
    remove: event && (() => erase(`/events/${e.id}`, "/events", before, "Data excluída.")),
  });
  // numa data nova, férias e folga já vêm marcadas; depois do primeiro toque vale a escolha da pessoa
  const off = $("#fo"), restful = () => /^(férias|folga)/i.test($("#fk").selectedOptions[0]?.text || "");
  const year = $("#fy"), birthday = () => /^aniversário/i.test($("#fk").selectedOptions[0]?.text || "");
  let chosen = !!event, chosenYear = !!event, chosenStatus = !!event;
  const paint = () => {
    if (!chosen) off.checked = restful();
    if (!chosenYear) year.checked = birthday();
    if (!chosenStatus) $("#fz").value = birthday() ? "ok" : e.status;
    $("#fy-n").textContent = year.checked ? "No mesmo dia e mês, daqui para a frente" : "";
    const from = $("#fs").value, { days, minutes } = from ? targetIn(data, from, $("#fe").value || from) : { days: 0, minutes: 0 };
    $("#fo-n").textContent = !off.checked ? "" : days ? `${plural(days, "dia", "dias")} com meta, menos ${hm(minutes * 60)}` : "Nenhum desses dias tem meta";
  };
  off.checked = !!e.no_target; year.checked = !!e.yearly;
  $("#f").onchange = (x) => {
    if (x.target === off) chosen = true;
    if (x.target === year) chosenYear = true;
    if (x.target.id === "fz") chosenStatus = true;
    paint();
  };
  paint();
}

export function openDay(ctx, date) {
  const { state } = ctx, events = eventsOn(state.events, date), holiday = state.holidays.find((h) => h.date === date);
  if (!events.length && !holiday) return openEvent(ctx, { start: date });
  const row = (e) => `<button type="button" class="nx" style="--c:${typeOf(state.data, e.type_id).color}" data-a="event" data-v="${e.id}"><i class="dot"></i><span><b>${esc(e.title)}</b><small>${esc([period(e), e.yearly ? "todo ano" : "", e.note].filter(Boolean).join(", "))}</small></span></button>`;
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
  const read = () => ({ name: text("#ft", "Preencha o nome."), color: $("#fc").value, pause_routines: $("#fr").checked });
  const before = type && pick(type, ["name", "color", "pause_routines"]);
  show(ctx, type ? "Editar tipo" : "Novo tipo", `${field("ft", "Nome", type?.name || "", 60)}<label>Cor<input type="color" id="fc" value="${type?.color || "#6a63a0"}"></label><label class="p-cc fo"><input type="checkbox" id="fr" ${type?.pause_routines ? "checked" : ""}><span>Pausar rotinas nestes dias<small>A meta da semana diminui na proporção</small></span></label>${type && !type.kind ? '<p class="mut" style="margin-top:10px">Ao excluir, as datas deste tipo continuam, em cinza.</p>' : ""}`, {
    save: () => (type ? change(`/types/${type.id}`, read(), before, "Tipo alterado.") : create("/types", read(), "Tipo criado.")),
    remove: type && !type.kind && (async () => {
      const { event_ids } = await request("DELETE", `/types/${type.id}`);
      return { message: "Tipo excluído.", undo: () => request("POST", "/types", { ...before, event_ids }) };
    }),
  });
}

// ------------------------------------------------------------ planos
/** Última bolinha: abre o seletor de cor do aparelho. Já escolhida, mostra a cor; senão, um +. */
const otherColor = (value) => {
  const own = !PLAN_COLORS.some(([c]) => c === value);
  return `<label title="Outra cor" class="oc ${own ? "" : "em"}"><input type="radio" name="co" value="${own ? value : ""}" tabindex="-1" aria-hidden="true" ${own ? "checked" : ""}><i style="--c:${own ? value : "transparent"}"></i><input type="color" id="co" value="${own ? value : "#4b678c"}" aria-label="Outra cor"></label>`;
};
export const colorField = (value) => `<fieldset class="cf"><legend>Cor</legend>${PLAN_COLORS.map(([c, name]) => `<label title="${name}"><input type="radio" name="co" value="${c}" aria-label="${name}" ${c === value ? "checked" : ""}><i style="--c:${c}"></i></label>`).join("")}${otherColor(value)}</fieldset>`;
/** Escolher outra cor marca a última bolinha com ela. */
export const bindColor = () => {
  $("#co").oninput = $("#co").onclick = ({ target }) => {
    const box = target.closest("label"), radio = box.querySelector("[type=radio]");
    box.classList.remove("em"); radio.checked = true; radio.value = target.value;
    box.querySelector("i").style.setProperty("--c", target.value);
  };
};
const SUB = ["title", "start", "end", "done"], SUB_ALL = [...SUB, "note", "checks"];  // sem os dois últimos, o servidor mantém os gravados
const itemFields = (i) => pick(i, ["title", "note", "status", "personal", "start", "end"]);
export const findItem = (data, id) => { for (const plan of allPlans(data)) for (const item of plan.items) if (item.id === +id) return { plan, item, partial: !data.plans.includes(plan) }; return {}; };
export const findSubitem = (data, id) => { for (const plan of allPlans(data)) for (const item of plan.items) for (const sub of item.subitems) if (sub.id === +id) return { plan, item, sub }; return {}; };

const ownerField = (personal) => `<fieldset class="se"><legend>Este item é</legend><div>${[["0", "Trabalho"], ["1", "Pessoal"]].map(([v, name]) => `<label><input type="radio" name="pe" value="${v}" ${(v === "1") === personal ? "checked" : ""}><span>${name}</span></label>`).join("")}</div><small>No Ponto, as horas não contam para a empresa</small></fieldset>`;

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
      const items = plan.items.map((i) => ({ ...itemFields(i), subitems: i.subitems.map((s) => pick(s, SUB_ALL)) }));
      return erase(`/plans/${plan.id}`, "/plans", { year, name: plan.name, color: plan.color, position: data.plans.indexOf(plan), items }, "Categoria excluída.");
    }),
  });
  bindColor();
}

export function openItem(ctx, { plan, item, partial, status }) {
  const { state } = ctx, plans = partial ? [plan] : state.data.plans, at = item ? plan.items.indexOf(item) : 0;
  const position = item && !partial && plan.items.length > 1 ? `<label>Posição<select id="fp">${options(plan.items.map((_, n) => [n, String(n + 1)]), at)}</select></label>` : "";
  // item novo começa igual ao último da categoria escolhida, até a pessoa marcar
  const usual = (p) => !!p.items.at(-1)?.personal;
  show(ctx, item ? "Editar item" : "Novo item", `${field("ft", "Item", item?.title || "")}${field("fn", "Detalhe", item?.note || "", 300)}<div class="two2"><label>Categoria<select id="fc">${options(plans.map((p) => [p.id, p.name]), plan.id)}</select></label><label>Situação<select id="fz">${options(Object.entries(PLAN_STATUS), item?.status || status || "todo")}</select></label>${ownerField(item ? item.personal : usual(plan))}${dateField("fs", "Início", item?.start)}${dateField("fe", "Fim", item?.end)}</div>${position}`, {
    save: async () => {
      const body = { title: text("#ft", "Preencha o nome."), note: $("#fn").value.trim(), status: $("#fz").value, personal: $("[name=pe]:checked").value === "1", ...range("O fim precisa ser depois do início.") }, target = +$("#fc").value;
      if (state.filter && state.filter !== target) state.filter = 0;
      if (!item) return create(`/plans/${target}/items`, body, "Item incluído.");
      const moved = target !== plan.id;
      return change(`/plan-items/${item.id}`, { ...body, plan_id: target, ...(!moved && $("#fp") ? { position: +$("#fp").value } : {}) }, { ...itemFields(item), plan_id: plan.id, ...(partial ? {} : { position: at }) }, "Item alterado.");
    },
    remove: item && (() => erase(`/plan-items/${item.id}`, `/plans/${plan.id}/items`, { ...itemFields(item), ...(partial ? {} : { position: at }), subitems: item.subitems.map((s) => pick(s, SUB_ALL)) }, "Item excluído.")),
  });
  let touched = false;
  $(".se").onchange = () => { touched = true; };
  if (!item) $("#fc").onchange = ({ target }) => { if (!touched) $(`[name=pe][value="${+usual(plans.find((p) => p.id === +target.value))}"]`).checked = true; };
}

const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 19.5l.9-4L16.2 4.7a1.8 1.8 0 0 1 2.6 0l.5.5a1.8 1.8 0 0 1 0 2.6L8.5 18.6zM14.2 6.7l3.1 3.1"/></svg>';
const pencil = (edit) => `<button type="button" class="pn ${edit ? "on" : ""}" data-a="${edit ? "lock" : "unlock"}" aria-label="${edit ? "Parar de editar" : "Editar"}" title="${edit ? "Parar de editar" : "Editar"}">${PENCIL}</button>`;
/** Linha do checklist: texto fixo ou, na edição, campo com botão de tirar. */
const task = (c, edit) => `<div class="ci">${check("tick", "", c.done, c.text)}${edit ? `${mic(`<input maxlength="200" autocomplete="off" aria-label="Tarefa" value="${esc(c.text)}">`, true)}<button type="button" class="x" data-a="drop" aria-label="Tirar ${esc(c.text)}">×</button>` : `<span>${esc(c.text)}</span>`}</div>`;
const isOn = (row) => row.querySelector(".ckb").getAttribute("aria-checked") === "true";

/** Subitem que já existe abre bloqueado: marcar e concluir gravam na hora; escrever qualquer coisa, só depois do lápis.
    `dirty`: já gravou algo na hora e, ao fechar, a tela de trás precisa ser atualizada. */
export function openSubitem(ctx, { item, sub }, edit = !sub, dirty = false) {
  const { data: { today }, year } = ctx.state;
  // sugere uma semana a partir de hoje, dentro do prazo do item
  const start = sub ? sub.start : item.start && (item.start > today || item.end < today ? item.start : today), week = start && addDays(start, 6);
  const end = sub ? sub.end : start && (week < item.end ? week : item.end), limits = `min="${item.start || ""}" max="${item.end || ""}"`;
  const due = () => { const kind = subState(item, sub, today); return `<b class="${kind === "late" ? "at" : ""}">${remainingText(kind, sub.start, sub.end, today, year)}</b>`; };
  const typed = () => $("#fa").value.trim(), rows = () => [...document.querySelectorAll("#f .ci")];
  const read = () => {
    const title = text("#ft", "Preencha o nome."), dates = range("O fim precisa ser depois do início.");
    if (dates.start && !item.start) stop("Defina antes o prazo do plano.");
    if (dates.start && (dates.start < item.start || dates.end > item.end)) stop(`O prazo precisa ficar entre ${shortDate(item.start, year)} e ${shortDate(item.end, year)}, que é o do plano.`);
    const checks = [...rows().map((r) => ({ text: r.querySelector("input").value.trim(), done: isOn(r) })), { text: typed(), done: false }].filter((c) => c.text);
    if (checks.length > 100) stop("O checklist vai até 100 tarefas.");
    return { title, ...dates, done: !!sub?.done, note: $("#fn").value.trim(), checks };
  };

  let sent = Promise.resolve(), closed = false;
  const reload = () => { if (dirty) { dirty = false; ctx.commit(); } };
  /** Grava na hora, um pedido de cada vez, sem fechar a caixa. Se falhar, `back` devolve a tela ao que era. */
  const quick = (body, back) => {
    sent = sent.then(async () => {
      try {
        Object.assign(sub, await request("PUT", `/plan-subitems/${sub.id}`, { ...pick(sub, SUB), ...body() }));
        dirty = true;
        if (!closed) { showError(""); if (sub.start) $("#f .sb b").outerHTML = due(); }
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        if (closed) ctx.fail(e); else if (e.status === 401) { closeDialog(); ctx.fail(e); } else { back(); paint(); showError(e.message); }
      }
    });
  };
  const paint = () => {
    const all = rows(), done = all.filter(isOn).length, left = all.length - done;
    all.forEach((r) => r.classList.toggle("ok", isOn(r)));
    const bar = all.length > 20 ? `<i style="flex:${done}"></i><u style="flex:${left}"></u>` : "<i></i>".repeat(done) + "<u></u>".repeat(left);  // muitas tarefas: barra contínua
    $("#f .pg").innerHTML = all.length ? `<div class="pb" aria-hidden="true">${bar}</div><span>${left ? plural(left, "pendente", "pendentes") : "Tudo feito"}</span>` : "";
  };
  const append = () => {
    const c = { text: typed(), done: false }; if (!c.text) return;
    if (rows().length >= 100) { showError("O checklist vai até 100 tarefas."); return; }
    $("#f .cl").insertAdjacentHTML("beforeend", task(c, true)); $("#fa").value = ""; paint();
  };
  const tick = (box) => {
    const on = box.getAttribute("aria-checked") !== "true", at = rows().indexOf(box.closest(".ci"));
    box.setAttribute("aria-checked", on); paint();
    if (!edit) quick(() => ({ checks: sub.checks.map((c, n) => (n === at ? { ...c, done: on } : c)) }), () => box.setAttribute("aria-checked", !on));
  };
  const turn = async (editing) => { await sent; if (!closed) openSubitem(ctx, { item, sub }, editing, dirty); };

  show(ctx, sub ? "Editar subitem" : "Novo subitem", `${edit
    ? `<div class="two2">${dateField("fs", "Início", start, limits)}${dateField("fe", "Fim", end, limits)}</div><p class="p-hp">${item.start ? `Dentro do prazo de ${esc(item.title)}: ${shortPeriod(item, year)}` : `${esc(item.title)} ainda não tem prazo.`}</p>`
    : `<p class="sb">${sub.start ? `<span>${shortPeriod(sub, year)}</span>${due()}` : "Sem prazo"}</p>`}
    <h3>Checklist</h3><div class="pg" role="status"></div><div class="cl">${(sub?.checks || []).map((c) => task(c, edit)).join("")}</div>
    ${edit ? `<div class="cn"><i aria-hidden="true">+</i>${mic('<input id="fa" class="nf" maxlength="200" autocomplete="off" enterkeyhint="done" aria-label="Adicionar ao checklist" placeholder="Adicionar">')}</div>` : sub.checks.length ? "" : '<p class="nt no">Nenhuma tarefa</p>'}
    <h3>Observações</h3>${!edit ? (sub.note ? `<p class="nt">${esc(sub.note)}</p>` : '<p class="nt no">Nenhuma observação</p>') : mic(`<textarea id="fn" rows="3" maxlength="2000" aria-label="Observações" placeholder="Escreva um comentário">${esc(sub?.note || "")}</textarea>`)}`, {
    kind: "sbd",
    head: `<div class="hd">${edit ? `<h2 id="dt" class="vh">${sub ? "Editar subitem" : "Novo subitem"}</h2>${mic(`<input id="ft" class="big" maxlength="120" autocomplete="off" aria-label="Subitem" placeholder="Nome do subitem" value="${esc(sub?.title || "")}">`, true)}` : `<h2 id="dt">${esc(sub.title)}</h2>`}${sub ? pencil(edit) : ""}</div>`,
    left: edit ? "" : `<label class="p-cc"><input type="checkbox" id="fk" class="nf" ${sub.done ? "checked" : ""}> Concluído</label>`,
    save: !edit ? undefined : () => (sub ? change(`/plan-subitems/${sub.id}`, read(), pick(sub, SUB_ALL), "Subitem alterado.") : create(`/plan-items/${item.id}/subitems`, read(), "Subitem incluído.")),
    remove: sub && edit && (() => erase(`/plan-subitems/${sub.id}`, `/plan-items/${item.id}/subitems`, { ...pick(sub, SUB_ALL), position: item.subitems.findIndex((s) => s.id === sub.id) }, "Subitem excluído.")),
    onclose: (done) => { closed = true; if (!done) sent.then(reload); },
  });
  paint();
  const form = $("#f"), base = form.onclick;
  if (sub && edit) { const b = $("#f .row [data-a=close]"); b.dataset.a = "lock"; } else if (sub) $("#f .pn").focus({ preventScroll: true });
  form.onclick = (e) => {
    const b = e.target.closest("[data-a]"), a = b?.dataset.a;
    if (a === "tick") tick(b); else if (a === "drop") { b.closest(".ci").remove(); paint(); $("#fa").focus(); } else if (a === "unlock") turn(true); else if (a === "lock") turn(false); else base(e);
  };
  form.onchange = (e) => { if (e.target.id === "fk") { const box = e.target, on = box.checked; quick(() => ({ done: on }), () => { box.checked = !on; }); } };
  form.onkeydown = (e) => {
    if (e.key !== "Enter" || e.isComposing || !e.target.matches(".cn input, .ci input")) return;
    e.preventDefault();
    if (e.target.id === "fa") append(); else $("#fa").focus();
  };
}

/** Marca ou desmarca; reabrir um item devolve a situação que ele tinha. */
export const toggleSubitem = (sub) => change(`/plan-subitems/${sub.id}`, { ...pick(sub, SUB), done: !sub.done }, pick(sub, SUB), sub.done ? "Subitem reaberto." : "Subitem concluído.");
export function setStatus(state, item, status) {
  if (status === "done" && item.status !== "done") state.previous.set(item.id, item.status);
  return change(`/plan-items/${item.id}`, { ...itemFields(item), status }, itemFields(item), status === "done" ? "Plano concluído." : item.status === "done" ? "Plano reaberto." : "Situação alterada.");
}
export const toggleItem = (state, item) => setStatus(state, item, item.status === "done" ? state.previous.get(item.id) || "doing" : "done");
export const moveItem = (item, start, end, shift) => change(`/plan-items/${item.id}`, { ...itemFields(item), start, end, shift_subitems: shift }, { ...itemFields(item), shift_subitems: shift }, "Prazo alterado.");
export const moveSubitem = (sub, start, end) => change(`/plan-subitems/${sub.id}`, { ...pick(sub, SUB), start, end }, pick(sub, SUB), "Prazo alterado.");
