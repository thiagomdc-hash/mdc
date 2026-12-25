/* Entrada do Planner: guarda o estado, desenha a tela pedida e trata os cliques. Carregado por app.js só quando aberto. */
import { ApiError, request } from "./api.js";
import { closeDialog, findItem, findSubitem, openDay, openEvent, openItem, openPlan, openSubitem, openType, openWorkPeriod, toggleItem, toggleSubitem } from "./dialogs.js";
import { $, $$, esc } from "./dom.js";
import { planGestures, plansHTML } from "./plans.js";
import { openSettings } from "./settings.js";
import { paintBackdrop, paintRange, scrollToToday, yearGestures, yearHTML, yearLine } from "./year.js";

const HIDDEN_KEY = "planner:hidden";
const readHidden = () => { try { return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY)) || []); } catch { return new Set(); } };
const toggle = (set, v) => { if (!set.delete(v)) set.add(v); };
const fresh = (owner) => ({
  owner, year: null, data: null, screen: "ano", month: null, zoom: false, hidden: readHidden(), // tela Ano
  filter: 0, view: 0, open: new Set(), previous: new Map(), // tela Planos: categoria, forma de ver, itens abertos, situação antes de "Feito"
  toggleType(id) { toggle(this.hidden, id); localStorage.setItem(HIDDEN_KEY, JSON.stringify([...this.hidden])); },
  unhide(id) { if (this.hidden.has(id)) this.toggleType(id); },
});
let state = fresh(null);
let reload = null; // recarrega a tela que estiver aberta: "Desfazer" vale mesmo depois de trocar de aba

/** Desenha dentro de `root` e devolve a função que desliga tudo.
    `app` traz o que é do Ponto: toast(texto, {error, undo}) e expired(), que mostra o login. */
export async function mount(root, { screen, me, app }) {
  const owner = me?.email || me?.via || "";
  if (state.owner !== owner) state = fresh(owner);
  state.screen = screen;
  const ctrl = new AbortController(), title = $("#yl"), line = $("#hd");
  let alive = true, drawnMonth = null;

  const draw = () => {
    if (!alive) return;
    // o foco volta para o mesmo botão depois de redesenhar
    const { a, v } = root.contains(document.activeElement) ? document.activeElement.dataset : {};
    title.textContent = state.year;
    line.innerHTML = yearLine(state);
    line.firstElementChild.classList.toggle("solo", screen !== "ano");
    const ruler = $(".sr", root)?.scrollLeft;
    root.innerHTML = screen === "ano" ? yearHTML(state) : plansHTML(state);
    if (a) $$(`[data-a="${a}"]`, root).find((b) => b.dataset.v === v)?.focus({ preventScroll: true });
    if (screen !== "ano") return;
    if (ruler != null && drawnMonth === state.month) $(".sr", root).scrollLeft = ruler; else scrollToToday(root);
    drawnMonth = state.month;
    paintBackdrop(root);
  };
  const load = async (year = state.year) => {
    const data = await request("GET", `/year/${year}`);
    Object.assign(state, { year, data });
    draw();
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
  /** Depois de gravar: recarrega o ano e avisa, com "Desfazer" quando houver como. */
  const commit = async ({ message, undo } = {}) => {
    await attempt(async () => {
      await load();
      if (message && alive) app.toast(message, { undo: undo && revert(undo) });
    });
  };
  const ctx = { get state() { return state; }, commit, fail };
  const open = () => { if (state.data) draw(); return attempt(async () => load(state.year ?? +(await request("GET", "/today")).today.slice(0, 4))); };

  const gestures = yearGestures(root, state, { redraw: draw, onDay: (d) => openDay(ctx, d), onRange: (start, end) => openEvent(ctx, { start, end }) });
  const dragging = planGestures(root, { state, commit, fail, redraw: draw });
  const byId = (list, v) => list.find((x) => x.id === +v);
  const inYear = () => { const { today, start, end } = state.data; return today >= start && today <= end ? today : `${state.month || start.slice(0, 7)}-01`; };
  const showPlans = (filter) => { state.filter = filter; location.hash = "#/planos"; };
  const actions = {
    retry: open,
    year: (v) => { const year = Math.min(2100, Math.max(1970, state.year + +v)); if (year !== state.year) attempt(() => load(year)); },
    settings: () => openSettings(ctx),
    // ano
    month: (v) => gestures.select(v),
    "zoom-month": (v) => { state.month = v; draw(); $('.cr [data-a="zoom-month"]', root)?.focus({ preventScroll: true }); },
    back: () => gestures.back(),
    filter: (v) => { state.toggleType(+v); draw(); },
    plans: (v) => showPlans(+v),
    new: (v) => { const start = v || inYear(); openEvent(ctx, { start }); },
    event: (v) => openEvent(ctx, { event: byId(state.data.events, v) }),
    work: (v) => openWorkPeriod(ctx, byId(state.data.work_periods, v)),
    "new-work": () => openWorkPeriod(ctx),
    type: (v) => openType(ctx, byId(state.data.types, v)),
    "new-type": () => openType(ctx),
    // planos
    view: (v) => { state.view = +v; draw(); },
    "plan-filter": (v) => { state.filter = +v; draw(); },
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
    if (action && (state.data || action === open)) action(button.dataset.v);
  }, { signal: ctrl.signal });
  // a faixa do período só some quando a janela fecha
  document.addEventListener("close", () => paintRange(root), { capture: true, signal: ctrl.signal });

  reload = load;
  await open();
  return () => { alive = false; if (reload === load) reload = null; ctrl.abort(); gestures.stop(); dragging.stop(); closeDialog(); };
}
