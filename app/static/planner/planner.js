/* Entrada do Planner: guarda o estado, desenha a tela pedida e trata os cliques. Carregado por app.js só quando aberto. */
import { HOUR, agendaHTML, mondayOf, openAppointment, openCalendar, openMeeting, routinesOf, weekTitle } from "./agenda.js";
import { ApiError, bestCopy, copyOf, request, saveCopy, saveWeek, weekCopy } from "./api.js";
import { closeDialog, findItem, findSubitem, openDay, openEvent, openItem, openPlan, openSubitem, openType, openWorkPeriod, toggleItem, toggleSubitem } from "./dialogs.js";
import { addDays, iso, eventOf } from "./calendar.js";
import { $, $$, esc } from "./dom.js";
import { planGestures, plansHTML } from "./plans.js";
import { answer, openMark, openRoutine, openSuggestion } from "./routines.js";
import { openSettings } from "./settings.js";
import { paintBackdrop, paintRange, scrollToToday, yearGestures, yearHTML, yearLine } from "./year.js";

const HIDDEN_KEY = "planner:hidden";
const readHidden = () => { try { return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY)) || []); } catch { return new Set(); } };
const toggle = (set, v) => { if (!set.delete(v)) set.add(v); };
const fresh = (owner) => ({
  owner, year: null, data: null, offline: null, // offline: quando a cópia em uso foi guardada
  screen: "ano", month: null, zoom: false, hidden: readHidden(), item: null, // tela Ano; `item`: plano aberto na régua do mês
  filter: 0, view: 0, status: "", done: false, span: "month", open: new Set(), previous: new Map(), // tela Planos: categoria, forma de ver, situação escolhida no Quadro e concluídos à vista, período das horas, itens abertos, situação antes de "Concluído"
  date: null, week: null, weekSaved: null, // tela Agenda: dia escolhido, reuniões da semana e, se for cópia, de quando é
  toggleType(id) { toggle(this.hidden, id); localStorage.setItem(HIDDEN_KEY, JSON.stringify([...this.hidden])); },
  unhide(id) { if (this.hidden.has(id)) this.toggleType(id); },
});
const deviceToday = () => { const d = new Date(); return iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); };
const deviceNow = () => { const d = new Date(); return { date: deviceToday(), min: d.getHours() * 60 + d.getMinutes() }; };
const offlineNotice = (saved) => {
  const d = new Date(saved), day = iso(d.getFullYear(), d.getMonth() + 1, d.getDate()), time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `<div class="pt-al a-wait pl-off" role="status"><span><b>Sem internet.</b> Esta é a cópia de ${day === deviceToday() ? "hoje" : day.split("-").reverse().join("/")}, ${time}. Dá para consultar, mas não para alterar.</span><button class="lk" data-a="refresh">Tentar de novo</button></div>`;
};
let state = fresh(null);
let reload = null; // recarrega a tela que estiver aberta: "Desfazer" vale mesmo depois de trocar de aba

/** Alguém mudou os dados fora do Planner (uma sugestão aprovada): a tela aberta se atualiza. */
export const refreshOpen = async ({ sync = false } = {}) => { try { await reload?.(undefined, { sync }); } catch (e) { if (!(e instanceof ApiError)) throw e; } };

/** Desenha dentro de `root` e devolve a função que desliga tudo.
    `app` traz o que é do Ponto: toast(texto, {error, undo}) e expired(), que mostra o login. */
export async function mount(root, { screen, me, app }) {
  const owner = me?.email || me?.via || "";
  if (state.owner !== owner) state = fresh(owner);
  state.screen = screen;
  // no celular, doze rodas pedem muita rolagem: Ano abre sempre na roda do mês de hoje
  if (screen === "ano" && matchMedia("(max-width:799px)").matches) Object.assign(state, { zoom: true, month: null });
  const agenda = screen === "agenda";
  if (agenda) {
    Object.assign(state, { date: deviceToday() }); // abre sempre em hoje
    if (state.week?.start !== mondayOf(state.date)) state.week = null;
    if (state.year !== +state.date.slice(0, 4)) Object.assign(state, { year: null, data: null });
  }
  const ctrl = new AbortController(), title = $("#yl"), line = $("#hd");
  let alive = true, drawnMonth = null, drawn = "";

  const draw = () => {
    if (!alive) return;
    // o foco volta para o mesmo botão depois de redesenhar
    const { a, v } = root.contains(document.activeElement) ? document.activeElement.dataset : {};
    title.textContent = agenda ? weekTitle(state, deviceNow()) : state.year;
    const saved = state.offline || (agenda && state.weekSaved);
    line.innerHTML = (saved ? offlineNotice(saved) : "") + yearLine(state);
    line.lastElementChild.classList.toggle("solo", screen !== "ano");
    const ruler = $(".sr", root)?.scrollLeft;
    root.innerHTML = drawn = agenda ? agendaHTML(state, deviceNow()) : screen === "ano" ? yearHTML(state) : plansHTML(state);
    if (a) $$(`[data-a="${a}"]:not(div)`, root).find((b) => b.dataset.v === v)?.focus({ preventScroll: true });
    if (screen !== "ano") return;
    if (ruler != null && drawnMonth === state.month) $(".sr", root).scrollLeft = ruler; else scrollToToday(root);
    drawnMonth = state.month;
    paintBackdrop(root);
  };
  let turn = 0;
  const useCopy = ({ year, saved, data }, offline) => { Object.assign(state, { year, data: { ...data, today: deviceToday() }, offline: offline ? saved : null }); draw(); };
  /** Abre um ano. Sem conexão usa a cópia; a resposta que chega depois de outro pedido é ignorada. */
  const load = async (year = state.year, { copy = true } = {}) => {
    const mine = ++turn, saved = copyOf(owner, year);
    try {
      const data = await request("GET", `/year/${year}`, undefined, saved ? 5000 : 12000);
      saveCopy(owner, year, data);
      if (mine !== turn) return;
      Object.assign(state, { year, data, offline: null });
      draw();
    } catch (e) {
      if (mine !== turn) return;
      if (e.status !== 0 || !copy) throw e;
      if (saved) return useCopy(saved, true);
      throw new ApiError(0, `Sem conexão, e ${year} não está guardado neste aparelho.`);
    }
  };
  /** Semana da data escolhida. Só a de hoje fica guardada para abrir sem conexão. */
  let weekTurn = 0;
  const loadWeek = async () => {
    const mine = ++weekTurn, start = mondayOf(state.date), copy = start === mondayOf(deviceToday()) && weekCopy(owner, start);
    const use = (week, saved) => { Object.assign(state, { week, weekSaved: saved }); if (state.data) draw(); };
    if (copy && !state.week) use(copy.data, null);
    sendMarks();
    try {
      const at = Date.now(), week = { ...await request("GET", `/agenda?start=${start}`, undefined, copy ? 5000 : 12000), at };
      if (start === mondayOf(deviceToday())) saveWeek(owner, start, week);
      if (mine === weekTurn && alive) use(week, null);
    } catch (e) {
      if (mine !== weekTurn || !alive) return;
      if (e.status !== 0 || !copy) throw e;
      use(copy.data, copy.saved);
    }
  };
  /** Envia os treinos marcados neste aparelho; sem conexão, ficam para depois. */
  const sendMarks = async () => {
    const ids = state.week?.routines?.items.map((r) => r.id); if (!ids?.length) return;
    const { error } = await globalThis.ROUTINES.flush(ids);
    if (error && alive) { draw(); app.toast(error, { error: true }); }
  };
  const routineAt = (v) => { const [id, date] = v.split("|"), { w, sug } = routinesOf(state.week, deviceNow()); return { id: +id, date, w, r: w.items.find((r) => r.id === +id), sug: sug[id] }; };
  const markRoutine = (v) => { const { id, date, w } = routineAt(v); globalThis.ROUTINES.toggle(w, id, date, deviceNow()); navigator.vibrate?.(12); draw(); sendMarks(); };
  const editRoutine = (r) => openRoutine(ctx, r, state.data.routines || state.week?.routines?.items);
  /** Troca o dia; se mudar a semana, busca as reuniões dela, e se mudar o ano, a linha do ano. */
  const pickDay = (date) => {
    const year = +date.slice(0, 4), before = { date: state.date, week: state.week }; if (year < 1970 || year > 2100) return;
    state.date = date;
    if (mondayOf(date) === state.week?.start) return draw();
    state.week = null; draw();
    attempt(async () => {
      try { await Promise.all([loadWeek(), year !== state.year && load(year)]); } catch (e) {
        if (state.date === date && !state.week) { Object.assign(state, before); draw(); } // sem conexão: volta para a semana que estava aberta
        throw e;
      }
    });
  };
  const fail = (e) => {
    if (!(e instanceof ApiError)) throw e;
    if (!alive) return;
    if (e.status === 401) return app.expired();
    if (state.data) return app.toast(e.message, { error: true });
    root.innerHTML = `<section class="be" role="alert"><p>${esc(e.message)}</p><button class="btn go" data-a="retry" style="margin-top:12px">Tentar de novo</button></section>`;
  };
  const attempt = async (fn) => { try { await fn(); } catch (e) { fail(e); } };
  const revert = (undo) => async () => {
    try { await undo(); await reload?.(); } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 401) app.expired(); else app.toast(e.message, { error: true });
    }
  };
  /** Tudo o que a tela mostra. `sync` manda o servidor ler o calendário agora, sem esperar os 15 minutos. */
  const loadAll = async (year, { sync = false } = {}) => {
    if (agenda && sync && state.week?.calendar) await request("POST", "/calendar/sync", undefined, 40000).catch((e) => { if (e.status === 401) throw e; });
    await Promise.all([load(year), agenda && loadWeek()]);
  };
  /** Atualização sem ninguém pedir: com uma janela aberta, um erro não pode apagar o que está sendo digitado. */
  const refresh = () => attempt(() => loadAll().catch((e) => { if (!$("dialog[open]")) throw e; }));
  /** Depois de gravar: recarrega o ano e avisa, com "Desfazer" quando houver como. */
  const commit = async ({ message, undo } = {}) => {
    await attempt(async () => {
      // já gravou: uma cópia de antes da gravação confundiria
      try { await Promise.all([load(undefined, { copy: false }), agenda && loadWeek()]); } catch (e) {
        if (e.status !== 0) throw e;
        if (alive) app.toast(`${message || "Gravado."} A tela se atualiza quando a internet voltar.`);
        return;
      }
      if (message && alive) app.toast(message, { undo: undo && revert(undo) });
    });
  };
  const ctx = { get state() { return state; }, commit, fail };
  const open = () => {
    const now = +deviceToday().slice(0, 4), copy = !state.data && bestCopy(owner, now), before = turn;
    let year = state.year;
    // com cópia, abre na hora com ela e atualiza em seguida
    if (state.data) draw(); else if (copy) useCopy(copy, false);
    return attempt(async () => {
      if (!year) {
        try { year = +(await request("GET", "/today", undefined, copy ? 5000 : 12000)).today.slice(0, 4); } catch (e) {
          if (e.status !== 0 || !copy) throw e;
          if (alive && before === turn) useCopy(copy, true);
          return;
        }
      }
      if (alive && before === turn) await load(year);
    });
  };

  const gestures = yearGestures(root, state, { redraw: draw, onDay: (d) => openDay(ctx, d), onRange: (start, end) => openEvent(ctx, { start, end }) });
  const dragging = planGestures(root, { state, commit, fail, redraw: draw });
  const byId = (list, v) => list.find((x) => x.id === +v);
  const inYear = () => { const { today, start, end } = state.data; return today >= start && today <= end ? today : `${state.month || start.slice(0, 7)}-01`; };
  const showPlans = (filter) => { state.filter = filter; location.hash = "#/planos"; };
  const actions = {
    retry: open,
    refresh: () => attempt(() => loadAll()),
    // agenda
    day: (v) => pickDay(v),
    today: () => pickDay(deviceToday()),
    calendar: () => openCalendar(ctx),
    meeting: (v) => { const m = state.week.meetings[+v]; if (m.id) openAppointment(ctx, { appointment: m }); else openMeeting(ctx, m); },
    "new-appt": () => openAppointment(ctx, { date: state.date, now: deviceNow() }),
    // clique num espaço livre da semana: começa na meia hora tocada
    slot: (v, e) => { const [date, from] = v.split("|"), box = e.target.closest("[data-a=slot]").getBoundingClientRect(); openAppointment(ctx, { date, start: Math.min(1410, +from + Math.floor((e.clientY - box.top) / HOUR * 2) * 30) }); },
    "all-day": () => openEvent(ctx, { start: $("#fs").value || state.date, title: $("#ft").value.trim() }),
    date: (v) => { const [id, start] = v.split("|"); openEvent(ctx, { event: state.week.dates.find((d) => d.id === +id && d.start === start) }); },
    year: (v) => { if (agenda) return pickDay(addDays(state.date, 7 * +v)); const year = Math.min(2100, Math.max(1970, state.year + +v)); if (year !== state.year) attempt(() => load(year)); },
    settings: () => openSettings(ctx),
    // rotinas
    "rt-new": () => editRoutine(),
    "rt-edit": (v) => editRoutine(byId(state.data.routines, v)),
    "rt-mark": (v) => markRoutine(v),
    "rt-open": (v) => { const { r, date } = routineAt(v); if (r.marks.some((m) => m.date === date)) openMark(ctx, r, date, () => editRoutine(r)); else editRoutine(r); },
    "rt-slot": (v) => { const { r, date, sug } = routineAt(v); if (sug.days[date]) openSuggestion(ctx, r, date, sug.days[date], { today: deviceToday(), mark: () => markRoutine(v) }); },
    "rt-yes": (v) => attempt(() => answer(ctx, v, state.week.start, true)),
    "rt-no": (v) => attempt(() => answer(ctx, v, state.week.start, false)),
    // ano
    "open-item": (v) => { state.item = state.item === +v ? null : +v; draw(); },
    month: (v) => gestures.select(v),
    "zoom-month": (v) => { state.month = v; draw(); $('.cr [data-a="zoom-month"]', root)?.focus({ preventScroll: true }); },
    back: () => gestures.back(),
    filter: (v) => { state.toggleType(+v); draw(); },
    plans: (v) => showPlans(+v),
    new: (v) => { const start = v || (agenda ? state.date : inYear()); openEvent(ctx, { start }); },
    event: (v) => openEvent(ctx, { event: eventOf(state.data.events, v, state.month) }),
    work: (v) => openWorkPeriod(ctx, byId(state.data.work_periods, v)),
    "new-work": () => openWorkPeriod(ctx),
    type: (v) => openType(ctx, byId(state.data.types, v)),
    "new-type": () => openType(ctx),
    // planos
    view: (v) => { state.view = +v; draw(); },
    span: (v) => { state.span = v; draw(); },
    "plan-filter": (v) => { state.filter = +v; draw(); },
    "status-filter": (v) => { state.status = state.status === v ? "" : v; draw(); },
    "show-done": () => { state.done = !state.done; draw(); },
    plan: (v) => openPlan(ctx, byId(state.data.plans, v)),
    "new-plan": () => openPlan(ctx),
    item: (v) => openItem(ctx, findItem(state.data, v)),
    "new-item": (status) => openItem(ctx, { plan: byId(state.data.plans, state.filter) || state.data.plans[0], status }),
    sub: (v) => openSubitem(ctx, findSubitem(state.data, v)),
    "new-sub": (v) => openSubitem(ctx, findItem(state.data, v)),
    expand: (v) => { toggle(state.open, +v); draw(); },
    "check-sub": (v) => attempt(async () => commit(await toggleSubitem(findSubitem(state.data, v).sub))),
    "check-item": (v) => attempt(async () => commit(await toggleItem(state, findItem(state.data, v).item))),
    carry: () => attempt(async () => {
      const made = await request("POST", "/plans/carry", { year: state.year });
      await commit({ message: "Pendências trazidas.", undo: () => Promise.all(made.map((p) => request("DELETE", `/plans/${p.id}`))) });
    }),
  };
  addEventListener("click", (e) => {
    const button = e.target.closest?.("[data-a]"), action = button && actions[button.dataset.a];
    if (action && (state.data || action === open)) action(button.dataset.v, e);
  }, { signal: ctrl.signal });
  addEventListener("online", () => { if (state.data) refresh(); }, { signal: ctrl.signal });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && state.offline) refresh(); }, { signal: ctrl.signal });
  // a faixa do período só some quando a janela fecha
  document.addEventListener("close", () => paintRange(root), { capture: true, signal: ctrl.signal });

  // o relógio anda sozinho; a cada 5 minutos, as reuniões também
  const mine = agenda ? loadAll : load;
  let beats = 0;
  const beat = agenda && setInterval(() => {
    if (document.hidden || !state.data || !state.week) return;
    if (++beats % 20 === 0) attempt(() => loadWeek().catch((e) => { if (e.status === 401) throw e; }));
    else if (agendaHTML(state, deviceNow()) !== drawn) draw();
  }, 15000);
  if (agenda) document.addEventListener("visibilitychange", () => { if (!document.hidden && state.data) attempt(() => loadWeek().catch((e) => { if (e.status === 401) throw e; })); }, { signal: ctrl.signal });

  reload = mine;
  await Promise.all([open(), agenda && attempt(loadWeek)]);
  return () => { alive = false; clearInterval(beat); if (reload === mine) reload = null; ctrl.abort(); gestures.stop(); dragging.stop(); closeDialog(); };
}
