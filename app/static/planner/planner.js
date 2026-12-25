/* Entrada do Planner: guarda o estado, desenha a tela pedida e trata os cliques. Carregado por app.js só quando aberto. */
import { request } from "./api.js";
import { $, esc } from "./dom.js";
import { paintBackdrop, scrollToToday, yearGestures, yearHTML, yearLine } from "./year.js";

const HIDDEN_KEY = "planner:hidden";
const readHidden = () => { try { return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY)) || []); } catch { return new Set(); } };
const fresh = (owner) => ({ owner, year: null, data: null, month: null, zoom: false, screen: "ano", hidden: readHidden() });
let state = fresh(null);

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
    title.textContent = state.year;
    line.innerHTML = yearLine(state);
    line.firstElementChild.classList.toggle("solo", screen !== "ano");
    const ruler = $(".sr", root)?.scrollLeft;
    root.innerHTML = screen === "ano" ? yearHTML(state) : "";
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
  const problem = (e) => {
    if (!alive) return;
    if (e.status === 401) return app.expired();
    if (state.data) return app.toast(e.message, { error: true });
    root.innerHTML = `<section class="be" role="alert"><p>${esc(e.message)}</p><button class="btn go" data-a="retry" style="margin-top:12px">Tentar de novo</button></section>`;
  };
  const open = async () => {
    if (state.data) draw();
    try { await load(state.year ?? +(await request("GET", "/today")).today.slice(0, 4)); } catch (e) { problem(e); }
  };

  const gestures = yearGestures(root, state, { redraw: draw, onDay: () => {}, onRange: () => {} });
  const actions = {
    retry: open,
    year: async (v) => {
      const year = Math.min(2100, Math.max(1970, state.year + +v));
      if (year === state.year) return;
      try { await load(year); } catch (e) { problem(e); }
    },
    month: (v) => gestures.select(v),
    "zoom-month": (v) => { state.month = v; draw(); $('.cr [data-a="zoom-month"]', root)?.focus({ preventScroll: true }); },
    back: () => gestures.back(),
    filter: (v) => {
      state.hidden.has(+v) ? state.hidden.delete(+v) : state.hidden.add(+v);
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...state.hidden]));
      draw(); $(`.key [data-v="${v}"]`, root)?.focus({ preventScroll: true });
    },
    plans: () => { location.hash = "#/planos"; },
  };
  addEventListener("click", (e) => {
    const button = e.target.closest?.("[data-a]");
    if (button && actions[button.dataset.a]) actions[button.dataset.a](button.dataset.v);
  }, { signal: ctrl.signal });

  await open();
  return () => { alive = false; ctrl.abort(); gestures.stop(); };
}
