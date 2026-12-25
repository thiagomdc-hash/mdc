/* Peças comuns às telas do Planner. Todo texto digitado passa por esc(). */
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

/** Situação do plano: nome e ordem no segmento da categoria. */
export const PLAN_STATUS = { todo: "A fazer", doing: "Andamento", partial: "Parcial", stopped: "Parado", done: "Feito" };
export const SEGMENT_ORDER = ["done", "doing", "partial", "stopped", "todo"];
/** Situação da data: nome e classe de cor. */
export const EVENT_STATUS = { tbd: ["A definir", "no"], ok: ["Certo", "ok"], cancelled: ["Não rolou", "stop"], unsure: ["Em dúvida", "run"] };
/** Cores de categoria, na ordem em que são oferecidas. */
export const PLAN_COLORS = [["#7a5577", "Ameixa"], ["#2f7480", "Petróleo"], ["#73753a", "Oliva"], ["#a3557a", "Rosa"],
  ["#6a63a0", "Violeta"], ["#7d5f48", "Café"], ["#4a4a46", "Grafite"]];
const NO_TYPE = { id: null, name: "Sem tipo", color: "#8b8b85" };

export const typeOf = (data, id) => data.types.find((t) => t.id === id) || NO_TYPE;
export const kindType = (data, kind) => data.types.find((t) => t.kind === kind) || NO_TYPE;
export const visibleEvents = ({ data, hidden }) => data.events.filter((e) => !hidden.has(e.type_id));
export const visibleHolidays = ({ data, hidden }) => data.holidays.filter((h) => !hidden.has(kindType(data, h.kind).id));
export const doneCount = (plan) => plan.items.filter((i) => i.status === "done").length;
/** Planos do ano e os de outros anos com prazo dentro deste. */
export const allPlans = (data) => [...data.plans, ...data.other_plans];
export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const check = (action, id, on, label) => `<button type="button" class="ckb" role="checkbox" aria-checked="${!!on}" data-a="${action}" data-v="${id}" aria-label="${esc(label)}"><svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 6.4 4.8 9 10 3.2"/></svg></button>`;
export const carryButton = ({ data, year }) => (data.can_carry ? `<button class="btn go" data-a="carry" style="margin-top:12px">Trazer o que não terminou em ${year - 1}</button>` : "");
