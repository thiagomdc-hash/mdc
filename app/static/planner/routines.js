/* Janelas das rotinas: criar e mudar, corrigir o horário de um treino e responder ao convite. Usadas pelo Planner e pela tela Hoje. */
import { MONTHS, WEEKDAYS, weekday } from "./calendar.js";
import { bindColor, change, colorField, create, field, options, show, showError } from "./dialogs.js";
import { $, PLAN_COLORS, esc } from "./dom.js";
import { request } from "./api.js";

const { hours } = globalThis.ROUTINES;
const LENGTHS = [10, 15, 20, 30, 40, 45, 50, 60, 75, 90, 120, 150, 180, 240];
const length = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60}` : ""}`);
const lengths = (value) => options([...new Set([...LENGTHS, value])].sort((a, b) => a - b).map((n) => [n, length(n)]), value);
const longDay = (date) => `${WEEKDAYS[weekday(date)]}, ${+date.slice(8)} de ${MONTHS[+date.slice(5, 7) - 1]}`;
const FIELDS = ["name", "color", "goal", "minutes", "prefer", "paused"];
const pick = (r) => Object.fromEntries(FIELDS.map((k) => [k, r[k]]));

export function openRoutine(ctx, routine, others = []) {
  const used = others.map((r) => r.color), free = PLAN_COLORS.map((c) => c[0]).find((c) => !used.includes(c)) || PLAN_COLORS[0][0];
  const r = routine || { name: "", color: free, goal: 3, minutes: 60, prefer: "any", paused: false };
  const read = () => ({ name: $("#ft").value.trim(), color: $(".cf input:checked").value, goal: +$("#rg").value, minutes: +$("#rm").value, prefer: $("#rp").value, paused: !!$("#rz")?.checked });
  let confirmed = false;
  show(ctx, routine ? "Editar rotina" : "Nova rotina", `${field("ft", "Nome", r.name, 60)}<div class="two2"><label>Meta por semana<select id="rg">${options([1, 2, 3, 4, 5, 6].map((n) => [n, n === 1 ? "1 vez" : `${n} vezes`]).concat([[7, "Todos os dias"]]), r.goal)}</select></label><label>Duração<select id="rm">${lengths(r.minutes)}</select></label></div><label>Horário que prefere<select id="rp">${options([["any", "Tanto faz"], ["morning", "Manhã, 6h às 8h"], ["lunch", "Almoço, 12h às 14h"], ["evening", "Fim do dia, até 21h"]], r.prefer)}</select></label>${colorField(r.color)}${routine ? `<label class="p-cc fo"><input type="checkbox" id="rz" ${r.paused ? "checked" : ""}><span>Em pausa<small>Some das telas e guarda o histórico</small></span></label>` : ""}`, {
    save: async () => {
      const body = read();
      if (!body.name) { showError("Dê um nome à rotina."); $("#ft").focus(); return null; }
      return routine ? change(`/routines/${r.id}`, body, pick(r), "Rotina alterada.") : create("/routines", body, "Rotina criada.");
    },
    remove: routine && (async () => {
      if (!confirmed) { confirmed = true; showError("Isso apaga também tudo o que já foi marcado, sem volta. Para só esconder, use Em pausa. Toque de novo para confirmar."); $("#f [data-a=del]").textContent = "Excluir tudo"; return null; }
      await request("DELETE", `/routines/${r.id}`);
      return { message: "Rotina excluída." };
    }),
  });
  bindColor();
}

/** Um treino feito: corrigir o horário ou desmarcar. `edit` abre a rotina. */
export function openMark(ctx, r, date, edit) {
  const mark = r.marks.find((m) => m.date === date), path = `/routines/${r.id}/marks/${date}`;
  const before = { start: mark.start, minutes: mark.minutes };
  // o que está na tela já chegou ao servidor: a marcação na fila deixa de valer
  const settle = (value) => { globalThis.ROUTINES.put(r.id, date, value); return globalThis.ROUTINES.flush([r.id]); };
  show(ctx, esc(r.name), `<p class="re-i">${longDay(date)}</p><div class="two2"><label>Começou às<input type="time" id="rs" value="${mark.start || ""}"></label><label>Duração<select id="rm">${lengths(mark.minutes)}</select></label></div><button type="button" class="lk" id="re-r">Editar a rotina</button>`, {
    save: async () => {
      if ($("#rs").validity.badInput) { showError("Esse horário não existe."); return null; }
      const body = { start: $("#rs").value || null, minutes: +$("#rm").value };
      await request("PUT", path, body); await settle({ date, ...body });
      return { message: "Horário corrigido.", undo: () => settle({ date, ...before }) };
    },
    remove: async () => { await request("DELETE", path); await settle(null); return { message: "Desmarcado.", undo: () => settle({ date, ...before }) }; },
  });
  $("#f [data-a=del]").textContent = "Desmarcar";
  $("#re-r").onclick = edit;
}

/** Uma sugestão tocada na Agenda. `mark` marca como feito hoje. */
export function openSuggestion(ctx, r, date, slot, { today, mark }) {
  show(ctx, esc(r.name), `<p class="re-i">${longDay(date)}<br>Sugestão: ${hours(slot)}</p><p class="mut" style="margin-top:8px">O horário está livre na sua agenda. Se ela mudar, a sugestão muda junto.</p>`, date === today ? { save: async () => { mark(); return {}; } } : {});
  if (date === today) $("#f .go").textContent = "Já fiz";
}

/** Convite para repor: aceitar soma 1 à meta só desta semana. */
export async function answer(ctx, id, week, accept) {
  const path = `/routines/${id}/makeup`;
  await request("PUT", path, { week, accept });
  await ctx.commit({ message: accept ? "Meta desta semana com mais 1." : "Tudo bem, a semana segue com a meta de sempre.", undo: () => request("PUT", path, { week, accept: null }) });
}
