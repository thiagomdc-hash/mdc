/* Ajustes do Planner: início do ano e da semana, períodos de trabalho, tipos de data, exportar e importar. */
import { ApiError, request } from "./api.js";
import { MONTHS, daysBetween, monthName, plural, shortPeriod } from "./calendar.js";
import { $, esc } from "./dom.js";
import { closeDialog, options, show, showError } from "./dialogs.js";

export function openSettings(ctx) {
  const { data, year } = ctx.state, { settings } = data;
  const period = (w) => `<button type="button" class="nx" data-a="work" data-v="${w.id}"><span><b>${esc(w.name)}</b><small>${shortPeriod(w, year)}: ${plural(daysBetween(w.start, w.end) + 1, "dia", "dias")}, ${plural(w.business_days, "útil", "úteis")}</small></span></button>`;
  const type = (t) => `<button type="button" class="nx" style="--c:${t.color}" data-a="type" data-v="${t.id}"><i class="dot"></i><span><b>${esc(t.name)}</b></span></button>`;
  const plan = (p) => `<button type="button" class="nx" style="--c:${p.color}" data-a="plan" data-v="${p.id}"><i class="dot"></i><span><b>${esc(p.name)}</b></span></button>`;
  const routine = (r) => `<button type="button" class="nx" style="--c:${r.color}" data-a="rt-edit" data-v="${r.id}"><i class="dot"></i><span><b>${esc(r.name)}</b><small>${r.paused ? "em pausa" : `${r.goal} por semana`}</small></span></button>`;
  show(ctx, "Ajustes do Planner", `<div class="two2"><label>Primeiro mês<select id="sm">${options(MONTHS.map((m, i) => [i + 1, monthName(i + 1)]), settings.first_month)}</select></label><label>Semana começa<select id="sw">${options([[0, "Domingo"], [1, "Segunda"]], settings.week_start)}</select></label></div>
    <h3>Períodos de trabalho</h3>${data.work_periods.map(period).join("") || '<p class="mut">Nenhum neste ano.</p>'}<div class="row"><button type="button" class="btn" data-a="new-work">+ Período</button></div>
    <h3>Tipos de data</h3><div class="two2">${data.types.map(type).join("")}</div><div class="row"><button type="button" class="btn" data-a="new-type">+ Tipo de data</button></div>
    <h3>Categorias dos planos de ${year}</h3>${data.plans.length ? `<div class="two2">${data.plans.map(plan).join("")}</div>` : '<p class="mut">Nenhuma neste ano.</p>'}<div class="row"><button type="button" class="btn" data-a="new-plan">+ Categoria</button></div>
    <h3>Rotinas</h3>${data.routines?.length ? `<div class="two2">${data.routines.map(routine).join("")}</div>` : '<p class="mut">Academia, corrida, leitura: o que você quer manter toda semana.</p>'}<div class="row"><button type="button" class="btn" data-a="rt-new">+ Rotina</button></div>
    <h3>Agenda de reuniões</h3><p class="mut">${data.calendar ? `Ligada a ${esc(data.calendar.host)}` : "Mostra as reuniões do Outlook no Ponto e na tela Agenda."}</p><div class="row"><button type="button" class="btn" data-a="calendar">${data.calendar ? "Trocar ou desligar" : "Ligar"}</button></div>
    <h3>Seus dados do Planner</h3><div class="row"><button type="button" class="btn" id="exp">Exportar</button><button type="button" class="btn" id="impb">Importar</button><input type="file" id="imp" accept=".json,application/json" hidden></div>
    <p class="mut" style="margin-top:10px">Feriados, conta, convites e backup ficam nos <a href="#/settings">Ajustes do Ponto</a>.</p>`);

  const guard = (fn) => async () => {
    showError("");
    try { await fn(); } catch (e) { if (!(e instanceof ApiError)) throw e; if (e.status === 401) { closeDialog(); ctx.fail(e); } else if ($("#er")) showError(e.message); }
  };
  $("#sm").onchange = $("#sw").onchange = guard(async () => {
    await request("PUT", "/settings", { first_month: +$("#sm").value, week_start: +$("#sw").value });
    await ctx.commit({});
  });
  $("#exp").onclick = guard(async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await request("GET", "/export"), null, 1)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: `planner-${data.today}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });
  $("#impb").onclick = () => $("#imp").click();
  $("#imp").onchange = guard(async () => {
    const [file] = $("#imp").files; if (!file) return;
    let body = null;
    try { body = JSON.parse(await file.text()); } catch { /* tratado abaixo */ }
    $("#imp").value = "";
    if (body?.version !== 1) throw new ApiError(422, "Esse não é um arquivo do Planner.");
    const n = await request("POST", "/import", body);
    closeDialog();
    await ctx.commit({ message: `Importado: ${plural(n.events, "data", "datas")} e ${plural(n.items, "item de plano", "itens de planos")}.` });
  });
}
